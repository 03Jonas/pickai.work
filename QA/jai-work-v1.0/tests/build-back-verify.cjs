#!/usr/bin/env node
/**
 * 回归验证：「让 AI 开工」页（BuildPage）返回按钮的去向（B-124）。
 *
 * 用户诉求：从「新工作」流程走到开工页，点返回应回首页工作台，而不是报「任务不存在」。
 * 根因：App.jsx 的 restart() 只清空了 buildTaskId / wizard 等状态，却漏了 setPhase('wizard')，
 *       phase 仍停在 'build' → BuildPage 拿 taskId=null 去轮询 /api/build/:id → 服务端回「任务不存在」。
 *
 * 手法：Edge headless + CDP（零依赖）。
 *   由于用户端是 state 驱动、无 URL 路由，无法直接用 URL 进入开工页；
 *   这里通过 React fiber 把 App 的 (phase, buildTaskId) 直接推进到开工态，
 *   再用真实 DOM 点击头部返回按钮，断言回到向导首页且「任务不存在」消失。
 * 前置：用户端 dev server(5175) + 后端(3101) 在跑。
 * 收尾：不改动任何数据（只读 DB 取一个任务 id 做展示）。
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
const CDP_PORT = Number(process.env.CDP_PORT || 9231);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }

  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));

  const row = db.db.prepare('SELECT id, data FROM tasks ORDER BY rowid DESC LIMIT 1').get();
  const taskId = row ? row.id : null;
  const taskName = row ? (JSON.parse(row.data || '{}').projectName || '未命名') : '';
  console.log(`测试任务：${taskId}（${taskName}）`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-build-back')}`,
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
    if (r.exceptionDetails) {
      console.log('  [js error]', (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n').slice(0, 3).join(' | '));
    }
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
    // ---- 1. 注入登录态 ----
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

    const loggedIn = await js(`(() => {
      const txt = document.body.innerText;
      return { notLogin: !txt.includes('注册并登录'), onWizard: txt.includes('创建项目') || txt.includes('应用类型') };
    })()`);
    check('已登录并落在工作台首屏', loggedIn.notLogin === true, JSON.stringify(loggedIn));

    // ---- 2. 用 React fiber 把 App 推进到开工态（复现「新工作 → 让 AI 开工」）----
    // App 的 hooks 索引（实测）：首行 useT() 占掉前 2 个 hook，
    // 故 phase=2（'wizard'）、buildTaskId=12（null）——注入前做值自检，索引漂移即报错。
    // ⚠️ App.jsx 增删 useState 后此索引会整体后移，需用 tests/_probe-hooks 手法重新探测并同步。
    const injected = await js(`(() => {
      const root = document.getElementById('root');
      if (!root) return 'NO_ROOT';
      const el = root.firstElementChild;
      if (!el) return 'NO_CHILD';
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (!fk) return 'NO_FIBER_KEY';
      let f = el[fk];
      while (f && !(f.type && f.type.name === 'App')) f = f.return;
      if (!f) return 'NO_APP_FIBER';
      const hooks = [];
      let h = f.memoizedState;
      while (h) { hooks.push(h); h = h.next; }
      const phaseHook = hooks[2], taskHook = hooks[12];
      if (!phaseHook || !phaseHook.queue || typeof phaseHook.queue.dispatch !== 'function') return 'NO_PHASE_HOOK';
      if (!taskHook || !taskHook.queue || typeof taskHook.queue.dispatch !== 'function') return 'NO_TASK_HOOK';
      if (phaseHook.memoizedState !== 'wizard') return 'PHASE_DRIFT:' + phaseHook.memoizedState;
      if (taskHook.memoizedState !== null) return 'TASK_DRIFT:' + taskHook.memoizedState;
      taskHook.queue.dispatch(${JSON.stringify(taskId)});
      phaseHook.queue.dispatch('build');
      return 'ok';
    })()`);
    check('已注入开工页状态（fiber 推进成功）', injected === 'ok', String(injected));
    await sleep(1200);

    const onBuild = await js(`(() => {
      const txt = document.body.innerText;
      return {
        hasLogs: txt.includes('实时日志'),
        hasBackIcon: !!document.querySelector('[data-testid="ArrowBackIosNewRoundedIcon"]'),
        hasAccept: txt.includes('验收交付') || txt.includes('停止'),
      };
    })()`);
    check('已渲染「让 AI 开工」页', onBuild.hasLogs === true, JSON.stringify(onBuild));
    check('开工页存在返回按钮', onBuild.hasBackIcon === true);
    await shot('build-back-1-buildpage.png');

    // ---- 3. 点返回按钮，断言回到向导首页 ----
    sink.length = 0;
    const clicked = await js(`(() => {
      const icon = document.querySelector('[data-testid="ArrowBackIosNewRoundedIcon"]');
      if (!icon) return 'NO_ICON';
      const btn = icon.closest('button');
      if (!btn) return 'NO_BUTTON';
      btn.click();
      return 'ok';
    })()`);
    check('返回按钮可点击', clicked === 'ok', String(clicked));
    await sleep(1500);

    const after = await js(`(() => {
      const txt = document.body.innerText;
      return {
        onWizard: txt.includes('今天想做点什么') || txt.includes('应用类型') || txt.includes('创建项目'),
        stillBuild: txt.includes('实时日志'),
        notfound: txt.includes('任务不存在'),
      };
    })()`);
    check('返回后回到工作台/向导首页', after.onWizard === true, JSON.stringify(after));
    check('返回后不再停留在开工页', after.stillBuild === false, JSON.stringify(after));
    check('返回后不再出现「任务不存在」', after.notfound === false, JSON.stringify(after));
    check('全程无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('build-back-2-home.png');

    finish(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    finish(1);
  }
})();
