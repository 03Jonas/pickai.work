#!/usr/bin/env node
/**
 * 回归验证：第 4 步「查看需求书并确认」串上一轮锁定信息（B-125）。
 *
 * 用户诉求：走到第 4 步，看到的却是「需求已锁定」页，且文案是「新项目名 + 上一轮版本号」。
 * 根因：confirmInfo 是 App 的前端 state，只在 restart() 里清空；
 *       从「继续迭代」轮次切到「新工作」轮次时（startChat / onSummaryNext）没清 →
 *       PrdPage 一见 confirmInfo 非空就渲染「已锁定」视图，把本轮需求书整个盖住。
 *       证据：截图中「shishi 的需求书已锁定（版本 v1.0.mur9xh0u）」——
 *       项目名取自本轮 PRD，版本号来自上一轮迭代会话的 confirmInfo。
 *
 * 手法：Edge headless + CDP（零依赖）。用户端无 URL 路由，用 React fiber 注入
 *       (prdData, confirmInfo, phase) 复现残留态，再走真实 UI（向导页点「创建项目」）验证清理。
 * 前置：用户端 dev server(5175) + 后端(3101) 在跑。
 * 收尾：只读 DB 取真实 PRD 做样本，不改动任何数据。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const EDGE = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean).find((p) => fs.existsSync(p));
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const CDP_PORT = Number(process.env.CDP_PORT || 9233);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');
const STALE_VERSION = 'v1.0.staletest';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// App 的 hooks 索引（实测）：首行 useT() 占前 2 个
// 2=phase 7=summaryView 8=summaryError 9=lastEditsRef(useRef) 10=prdData 11=confirmInfo 12=buildTaskId
// ⚠️ App.jsx 增删 useState 后此索引会整体后移，需用 tests/_probe-hooks 手法重新探测并同步。
const H = { phase: 2, prdData: 10, confirmInfo: 11 };

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }

  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));

  // 样本 PRD：优先用真实会话（更贴近实际），取不到就退回自包含样本
  // —— 不硬编码会话 id：测试数据随时可能被 clear-test-data 清掉
  const pickSample = () => {
    const ids = db.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 30').all().map((r) => r.id);
    for (const id of ids) {
      const s = db.loadSession(id);
      if (s && s.prdResult && s.prdResult.ok && s.prdResult.prd && s.prdResult.prd.project?.name) {
        return { prdData: s.prdResult, from: id };
      }
    }
    return {
      prdData: {
        ok: true,
        step: 'PRD_READY',
        prd: {
          schemaVersion: '0.1',
          project: { name: 'verify-project', type: 'site', complexity: 'L1', estMinutes: 5 },
          features: [], pages: [], meta: {},
        },
        userFacingText: '## 项目概述\n- 自包含验证样本（库里没有可用会话）',
        missing: [],
      },
      from: '(built-in sample)',
    };
  };
  const sample = pickSample();
  const prdData = sample.prdData;
  const projName = prdData.prd?.project?.name || '?';
  console.log(`样本 PRD：${projName}（来源 ${sample.from}）`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-prd-stale')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  await sleep(1800);

  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const sink = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      sink.push((d.exception?.description || d.text || '').split('\n')[0]);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable'); await send('Page.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) console.log('  [js error]', (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n').slice(0, 3).join(' | '));
    return r.result?.value;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };

  const finish = (code) => {
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

    // 装一个取 App hooks 的辅助函数（每次 evaluate 独立作用域，故挂在 window 上）
    await js(`(() => {
      window.__jaiAppHooks = () => {
        const root = document.getElementById('root');
        const el = root && root.firstElementChild;
        const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? el[fk] : null;
        while (f && !(f.type && f.type.name === 'App')) f = f.return;
        if (!f) return null;
        const hooks = []; let h = f.memoizedState;
        while (h) { hooks.push(h); h = h.next; }
        return hooks;
      };
      return typeof window.__jaiAppHooks === 'function' ? 'ok' : 'NO';
    })()`);
    check('已登录并落在向导首页', (await js(`document.body.innerText.includes('今天想做点什么')`)) === true);

    // ---- 1. 复现：注入「上一轮残留的 confirmInfo」+ 本轮 prdData，进第 4 步 ----
    const injected = await js(`(() => {
      const hs = window.__jaiAppHooks();
      if (!hs) return 'NO_HOOKS';
      const phaseHook = hs[${H.phase}], prdHook = hs[${H.prdData}], ciHook = hs[${H.confirmInfo}];
      if (!phaseHook || !prdHook || !ciHook) return 'MISSING_HOOK';
      if (phaseHook.memoizedState !== 'wizard') return 'PHASE_DRIFT:' + phaseHook.memoizedState;
      if (ciHook.memoizedState !== null) return 'CONFIRM_DRIFT';
      prdHook.queue.dispatch(${JSON.stringify(prdData)});
      ciHook.queue.dispatch(${JSON.stringify({ ok: true, version: STALE_VERSION, prdStatus: 'PRD_CONFIRMED' })});
      phaseHook.queue.dispatch('prd');
      return 'ok';
    })()`);
    check('已注入第 4 步残留态', injected === 'ok', String(injected));
    await sleep(1200);

    const stale = await js(`(() => {
      const txt = document.body.innerText;
      return {
        locked: txt.includes('需求已锁定'),
        staleVer: txt.includes(${JSON.stringify(STALE_VERSION)}),
        proj: txt.includes(${JSON.stringify(projName)}),
        hasPrdBody: txt.includes('需求书正文') || txt.includes('一、'),
      };
    })()`);
    check('复现：页面显示「需求已锁定」', stale.locked === true, JSON.stringify(stale));
    check('复现：显示的是上一轮的旧版本号', stale.staleVer === true, JSON.stringify(stale));
    check('复现：项目名取自本轮 PRD（新名 + 旧版本号 = 串档）', stale.proj === true, JSON.stringify(stale));
    check('复现：本轮需求书被「已锁定」页盖住', stale.hasPrdBody === false, JSON.stringify(stale));
    await shot('prd-stale-1-repro.png');

    // ---- 2. 回向导 → 开始新一轮（真实点击「创建项目」卡片）----
    await js(`(() => { const hs = window.__jaiAppHooks(); hs[${H.phase}].queue.dispatch('wizard'); return 'ok'; })()`);
    await sleep(1200);

    sink.length = 0;
    // 调 WizardPage 的 onStart（= App.startChat，用户点向导「开始」时执行的同一函数）
    const started = await js(`(() => {
      const root = document.getElementById('root');
      const el = root && root.firstElementChild;
      const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      let app = fk ? el[fk] : null;
      while (app && !(app.type && app.type.name === 'App')) app = app.return;
      if (!app) return 'NO_APP_FIBER';
      // WizardPage 在 App 子树里，需要向下 DFS（向上只能到 App）
      const find = (f, name) => {
        if (!f) return null;
        if (f.type && f.type.name === name) return f;
        let c = f.child;
        while (c) { const r = find(c, name); if (r) return r; c = c.sibling; }
        return null;
      };
      const wp = find(app, 'WizardPage');
      if (!wp) return 'NO_WIZARD_FIBER';
      const onStart = wp.memoizedProps && wp.memoizedProps.onStart;
      if (typeof onStart !== 'function') return 'NO_ONSTART';
      onStart({ type: 'site', typeName: '官网', project_name: 'verify-stale' });
      return 'ok';
    })()`);
    check('已触发新一轮（startChat）', started === 'ok', String(started));
    await sleep(1800);

    const after = await js(`(() => {
      const hs = window.__jaiAppHooks();
      if (!hs) return { err: 'NO_HOOKS' };
      return { phase: hs[${H.phase}].memoizedState, confirmInfo: hs[${H.confirmInfo}].memoizedState, buildTaskId: hs[10].memoizedState };
    })()`);
    check('新一轮已清空 confirmInfo（不再串上一轮锁定态）', after.confirmInfo === null, JSON.stringify(after));
    check('新一轮已清空 buildTaskId', after.buildTaskId === null, JSON.stringify(after));
    check('已进入对话页（第 2 步）', after.phase === 'chat', JSON.stringify(after));
    check('全程无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('prd-stale-2-cleared.png');

    finish(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    finish(1);
  }
})();
