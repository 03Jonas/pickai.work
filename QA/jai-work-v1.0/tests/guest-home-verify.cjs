#!/usr/bin/env node
/**
 * 一次性 UI 验证：用户端「游客模式」首页渲染 + 登录页注册按钮配色（Edge + CDP，零依赖）。
 * 覆盖两个回归点：
 *   1) 游客进入首页不再触发 ERR-RENDER —— 根因是 HomePage 把 Error 对象塞进 state，
 *      React 渲染对象抛 "Objects are not valid as a React child"（渲染期才崩，build 查不出）。
 *   2) 登录页「注册并登录」按钮 = 青绿 #33CCCC（浅色主题，与登录按钮同色）。
 * 前置：用户端 dev server 在跑（默认 http://localhost:5175/）。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const EDGE = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const PORT = Number(process.env.CDP_PORT || 9226);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { failed += 1; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-guesthome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1440,960', 'about:blank',
  ], { stdio: 'ignore' });
  await sleep(1800);

  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  const sink = [];   // 未捕获运行时异常
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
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
  await send('Runtime.enable');
  await send('Page.enable');
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

  const done = (code) => { try { edge.kill(); } catch { /* ignore */ } process.exit(code); };

  console.log('\n— 1. 未登录 → 登录页 —');
  await send('Page.navigate', { url: APP_URL });
  await sleep(2500);
  await js(`(() => { localStorage.clear(); return 'ok'; })()`);
  await send('Page.reload');
  await sleep(3500);

  const guestBtn = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('游客模式进入'));
    return b ? b.textContent.trim() : 'NO_BTN';
  })()`);
  check('未登录展示登录页（含「游客模式进入」入口）', guestBtn !== 'NO_BTN', String(guestBtn));

  console.log('\n— 2. 游客模式进入首页（崩溃回归点）—');
  sink.length = 0;
  const clickOk = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('游客模式进入'));
    if (!b) return 'NO_BTN'; b.click(); return 'ok';
  })()`);
  check('点击「游客模式进入」', clickOk === 'ok', String(clickOk));
  await sleep(3000);

  const errPage = await js(`(() => { const el = document.querySelector('[data-jai-errorpage]'); return el ? el.getAttribute('data-jai-errorpage') : null; })()`);
  check('游客首页无 500 兜底页（ERR-RENDER）', errPage === null, `兜底页 code=${errPage}`);
  const errText = await js(`document.body.innerText.includes('页面渲染出错')`);
  check('页面无「页面渲染出错」文案', errText === false);
  const objError = await js(`document.body.innerText.includes('[object Error]')`);
  check('页面无「[object Error]」残留文本', objError === false);

  const titleOk = await js(`document.body.innerText.includes('我的项目')`);
  check('首页标题「我的项目」正常渲染', titleOk === true);
  const createOk = await js(`document.body.innerText.includes('创建项目')`);
  check('首张卡片「创建项目」正常渲染', createOk === true);
  check('游客首页无未捕获运行时异常', sink.length === 0, sink.join(' | '));
  const bodyLen = await js(`document.body.innerText.length`);
  check('页面文本量正常（非空白页）', bodyLen > 40, `innerText 长度 ${bodyLen}`);

  console.log('\n— 2b. 游客点「创建项目」→ 进向导（先看到有什么功能，不拦）—');
  const createClick = await js(`(() => {
    const el = [...document.querySelectorAll('h6')].find((x) => x.textContent.trim() === '创建项目');
    if (!el) return 'NO_CARD'; el.click(); return 'ok';
  })()`);
  check('找到「创建项目」卡片并可点击', createClick === 'ok', String(createClick));
  await sleep(2500);
  const wizardOn = await js(`document.body.innerText.includes('今天想做点什么')`);
  check('游客进入向导页第 1 步（看到「今天想做点什么？」）', wizardOn === true);
  const typeCards = await js(`(() => {
    const h5 = [...document.querySelectorAll('h5')].find((x) => x.textContent.includes('今天想做点什么'));
    if (!h5) return -1;
    const grid = h5.parentElement.nextElementSibling;
    return grid ? grid.children.length : -2;
  })()`);
  check('向导页展示应用类型卡片（≥3 张，游客可见）', Number(typeCards) >= 3, `卡片数 ${typeCards}`);
  const dialogBefore = await js(`document.querySelectorAll('.MuiDialog-root').length`);
  check('此时未弹登录框（只是浏览，不打断）', Number(dialogBefore) === 0, `弹窗数 ${dialogBefore}`);

  console.log('\n— 2c. 游客在向导里点功能卡 → 才提醒登录 —');
  sink.length = 0;
  const pickClick = await js(`(() => {
    const h5 = [...document.querySelectorAll('h5')].find((x) => x.textContent.includes('今天想做点什么'));
    if (!h5) return 'NO_TITLE';
    const grid = h5.parentElement.nextElementSibling;
    const card = grid && grid.firstElementChild;
    if (!card) return 'NO_CARD'; card.click(); return 'ok';
  })()`);
  check('点击第一张应用类型卡片', pickClick === 'ok', String(pickClick));
  await sleep(1200);
  const dlgText = await js(`(() => {
    const d = document.querySelector('.MuiDialog-root');
    return d ? d.innerText : 'NO_DIALOG';
  })()`);
  check('弹出登录框提醒', dlgText !== 'NO_DIALOG');
  check('登录框含引导文案「登录或注册后即可开始创建你的应用」', String(dlgText).includes('登录或注册后即可开始创建你的应用'), String(dlgText).slice(0, 80));
  check('向导页无未捕获运行时异常', sink.length === 0, sink.join(' | '));

  console.log('\n— 3. 登录页「注册并登录」按钮配色 —');
  await js(`(() => { localStorage.clear(); return 'ok'; })()`);
  await send('Page.reload');
  await sleep(3000);
  const tabOk = await js(`(() => {
    const tab = [...document.querySelectorAll('.MuiTab-root')].find((x) => x.textContent.includes('注册'));
    if (!tab) return 'NO_TAB'; tab.click(); return 'ok';
  })()`);
  check('切到「注册」标签', tabOk === 'ok', String(tabOk));
  await sleep(1000);
  // 注册按钮未勾选协议时是禁用态（灰底），先勾选协议再看真实配色
  await js(`(() => {
    const inp = document.querySelector('.MuiCheckbox-root input[type="checkbox"]');
    if (!inp) return 'NO_CB'; inp.click(); return 'ok';
  })()`);
  await sleep(600);
  const regBtn = await js(`(() => {
    const btn = [...document.querySelectorAll('button[type="submit"]')].pop();
    if (!btn) return 'NO_BTN';
    const cs = getComputedStyle(btn);
    return cs.backgroundColor + ' | disabled=' + btn.disabled + ' | ' + btn.textContent.trim();
  })()`);
  const regBg = String(regBtn).split(' | ')[0];
  check('注册按钮底色 = 青绿 rgb(51, 204, 204)', regBg === 'rgb(51, 204, 204)', `实际 ${regBtn}`);

  // 对照：登录 tab 的按钮应为同一青绿（两状态同色）
  const tabLoginOk = await js(`(() => {
    const tab = [...document.querySelectorAll('.MuiTab-root')].find((x) => x.textContent.trim() === '登录');
    if (!tab) return 'NO_TAB'; tab.click(); return 'ok';
  })()`);
  await sleep(900);
  const loginBg = await js(`(() => {
    const btn = [...document.querySelectorAll('button[type="submit"]')].pop();
    if (!btn) return 'NO_BTN';
    return getComputedStyle(btn).backgroundColor + ' | ' + btn.textContent.trim();
  })()`);
  check('登录按钮与注册按钮同色（青绿）', String(loginBg).startsWith('rgb(51, 204, 204)'), `实际 ${loginBg}（tab切换=${tabLoginOk}）`);

  console.log(`\n结果：${passed} 通过 / ${failed} 失败\n`);
  done(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e.message); process.exit(2); });
