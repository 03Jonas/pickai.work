#!/usr/bin/env node
/**
 * 回归验证：开工页返回按钮跳去了「上一个浏览过的旧项目」（B-126）。
 *
 * 用户诉求：先去「我的项目」看过某个项目，再走「新工作」流程到开工页，
 *          点返回应回首页工作台，而不是跳回那个旧项目的详情页。
 * 根因：BuildPage 的 onBack 判断依据是 `projectRow` 是否有值，
 *       但 projectRow 只在 openProject（进项目详情）时被写入，离开项目详情页/开始新一轮时都不清 →
 *       「浏览过项目」这个历史状态被误当成「本次开工来自项目详情」。
 * 修复：① startChat 里非 iterate 流程清空 projectRow（迭代需保留，以便完成后回原项目）；
 *       ② 项目详情页 onBack 一并清空。
 *
 * 手法：Edge headless + CDP。用户端无 URL 路由，用 React fiber 注入 (projectRow, phase) 铺场景，
 *       再走真实函数调用与真实 DOM 点击验证行为。
 * 前置：用户端 dev server(5175) + 后端(3101) 在跑。
 * 收尾：只读 DB 取一个任务 id 做展示，不改动任何数据。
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
const CDP_PORT = Number(process.env.CDP_PORT || 9234);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// App 的 hooks 实测索引：2=phase 10=prdData 11=confirmInfo 12=buildTaskId 13=projectRow
// ⚠️ App.jsx 增删 useState 后此索引会整体后移，需用 tests/_probe-hooks 手法重新探测并同步。
const H = { phase: 2, buildTaskId: 12, projectRow: 13 };
const OLD_PROJECT = { taskId: 't_old_browsed', projectName: '上一个浏览过的项目', projectName_zh: '上一个浏览过的项目' };

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }

  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));

  const row = db.db.prepare('SELECT id FROM tasks ORDER BY rowid DESC LIMIT 1').get();
  const taskId = row ? row.id : null;
  console.log(`测试任务：${taskId}`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-back-project')}`,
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

  // 注入一个 hook 的值（idx 见 H）
  const setHook = (idx, val) => js(`(() => {
    const hs = window.__jaiAppHooks(); if (!hs) return 'NO_HOOKS';
    hs[${idx}].queue.dispatch(${JSON.stringify(val)});
    return 'ok';
  })()`);
  const getHook = (idx) => js(`(() => { const hs = window.__jaiAppHooks(); return hs ? hs[${idx}].memoizedState : 'NO_HOOKS'; })()`);
  // 调 WizardPage 的 onStart（= App.startChat）
  const callOnStart = (w) => js(`(() => {
    const root = document.getElementById('root');
    const el = root && root.firstElementChild;
    const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    let app = fk ? el[fk] : null;
    while (app && !(app.type && app.type.name === 'App')) app = app.return;
    if (!app) return 'NO_APP_FIBER';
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
    onStart(${JSON.stringify(w)});
    return 'ok';
  })()`);

  try {
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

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
      return 'ok';
    })()`);
    check('已登录并落在向导首页', (await js(`document.body.innerText.includes('今天想做点什么')`)) === true);

    // ---- A. 新工作流程：浏览过旧项目后，projectRow 必须被清空 ----
    console.log('— A. 新工作流程 —');
    const seeded = await setHook(H.projectRow, OLD_PROJECT);
    check('已铺场景：projectRow = 上一个浏览过的项目', seeded === 'ok', String(seeded));
    await sleep(400);

    sink.length = 0;
    const startedA = await callOnStart({ type: 'site', typeName: '官网', project_name: '本次新建项目' });
    check('已开始新工作流程（startChat, type=site）', startedA === 'ok', String(startedA));
    await sleep(1200);

    const rowA = await getHook(H.projectRow);
    check('新工作流程已清空 projectRow（不再指向旧项目）', rowA === null, JSON.stringify(rowA));

    // 进开工页 → 点返回 → 应回向导首页，而不是旧项目详情页
    await setHook(H.buildTaskId, taskId);
    await setHook(H.phase, 'build');
    await sleep(1200);
    check('已渲染「让 AI 开工」页', (await js(`document.body.innerText.includes('实时日志')`)) === true);

    const clicked = await js(`(() => {
      const icon = document.querySelector('[data-testid="ArrowBackIosNewRoundedIcon"]');
      if (!icon) return 'NO_ICON';
      const btn = icon.closest('button');
      if (!btn) return 'NO_BUTTON';
      btn.click();
      return 'ok';
    })()`);
    check('开工页返回按钮可点击', clicked === 'ok', String(clicked));
    await sleep(1500);

    const afterA = await js(`(() => {
      const txt = document.body.innerText;
      return {
        onWizard: txt.includes('今天想做点什么'),
        onProjectDetail: txt.includes('版本历史') || txt.includes('继续迭代'),
        oldProjName: txt.includes('上一个浏览过的项目'),
      };
    })()`);
    check('返回后回到工作台首页', afterA.onWizard === true, JSON.stringify(afterA));
    check('返回后没有跳进旧项目的详情页', afterA.onProjectDetail === false, JSON.stringify(afterA));
    check('返回后页面上没有旧项目名', afterA.oldProjName === false, JSON.stringify(afterA));
    check('本段无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('build-back-project-1-home.png');

    // ---- B. 继续迭代：projectRow 必须保留（回归保护，别改坏原行为）----
    console.log('\n— B. 继续迭代（反向保护）—');
    await setHook(H.phase, 'wizard');
    await sleep(800);
    await setHook(H.projectRow, OLD_PROJECT);
    await sleep(400);

    const startedB = await callOnStart({ type: 'iterate', typeName: '继续迭代', project_name: '上一个浏览过的项目', iterateOf: taskId });
    check('已开始迭代流程（startChat, type=iterate）', startedB === 'ok', String(startedB));
    await sleep(1200);

    const rowB = await getHook(H.projectRow);
    check('迭代流程保留 projectRow（完成后仍能回原项目）', rowB !== null && rowB.projectName === OLD_PROJECT.projectName, JSON.stringify(rowB));
    await shot('build-back-project-2-iterate.png');

    finish(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    finish(1);
  }
})();
