#!/usr/bin/env node
/**
 * 回归验证：用户端「游客模式」工作台渲染 + 登录页注册按钮配色（Edge + CDP，零依赖）。
 *
 * 覆盖四个回归点：
 *   1) 游客进入工作台不再触发 ERR-RENDER —— 根因是旧 HomePage 把 Error 对象塞进 state，
 *      React 渲染对象抛 "Objects are not valid as a React child"（渲染期才崩，build 查不出）。
 *   2) 工作台双标签「新工作 / 我的项目」正常切换（T16 改版新增；替代旧首页「创建项目」卡入口）。
 *   3) 游客在向导点应用类型卡 → 弹登录框（浏览不打断、开始才提醒登录）。
 *   4) 登录页「注册并登录」按钮 = 青绿 #33CCCC（浅色主题，与登录按钮同色）。
 *
 * 2026-10-03 同步：工作台改版（T16）后首页「创建项目」卡已移除，入口改为顶部双标签；
 *   游客进入后直接落在向导第 1 步（标题「今天想做点什么？」）。旧断言（找 h6「创建项目」卡）作废，据此重写。
 *
 * 前置：用户端 dev server(5175) + 后端(3101) 在跑。
 * 数据：游客可见卡片依赖「存在 public+active 的工作流」。脚本优先复用真实公开工作流；
 *       若一个都没有（如全新/已清库），按硬规范「取不到真实样本用自包含样本兜底」临时播种一个，
 *       结束后按快照还原（helpers/db-snapshot.cjs），不碰任何他人配置。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const EDGE = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const PORT = Number(process.env.CDP_PORT || 9226);

const ITERATE_MODE = 'iterate';       // build-orchestrator.ITERATE_MODE（服务端 /api/meta 会剔除）
const TEMP_MODE = 'qa-guest-probe';   // 自包含样本：仅当库中无任何公开工作流时临时播种

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { failed += 1; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 复刻服务端 /api/meta 的可见性口径（admin-api.workflowVisible）：active + audience.public/role，剔除 iterate */
function publicWorkflowCount() {
  return db.listWorkflows().filter((w) => {
    if (w.type === ITERATE_MODE) return false;
    const c = w.config || {};
    if (c.status !== 'active') return false;
    const scope = (c.audience && c.audience.scope) || 'public';
    return scope === 'public' || scope === 'role';
  }).length;
}

// 播种（若需要）——快照必须在写库之前
let wfSnap = null;
{
  const n = publicWorkflowCount();
  if (n === 0) {
    wfSnap = snap.snapshot(db.db, 'workflows');
    db.saveWorkflow(TEMP_MODE, {
      baseMode: 'site',
      status: 'active',
      audience: { scope: 'public', groupIds: [], userIds: [] },
      outputs: ['html'],
      input: { kind: 'ai' },
      meta: { name: 'QA 临时工作流', type_name: 'qa-temp', desc: '游客可见性验证用（脚本结束自动还原）' },
      sortOrder: 9999,
    });
    console.log(`ℹ️  库中无公开工作流 → 临时播种「${TEMP_MODE}」（结束后还原 workflows 表）`);
  } else {
    console.log(`ℹ️  复用库中已有的公开工作流（${n} 个）`);
  }
}

const cleanup = () => {
  if (!wfSnap) return;
  try { snap.restore(db.db, 'workflows', wfSnap); console.log('ℹ️  已还原 workflows 表'); }
  catch (e) { console.error('⚠️  还原 workflows 失败：', e.message); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); cleanup(); process.exit(2); }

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

  const done = (code) => { try { edge.kill(); } catch { /* ignore */ } cleanup(); process.exit(code); };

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

  console.log('\n— 2. 游客模式进入工作台（崩溃回归点）—');
  sink.length = 0;
  const clickOk = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('游客模式进入'));
    if (!b) return 'NO_BTN'; b.click(); return 'ok';
  })()`);
  check('点击「游客模式进入」', clickOk === 'ok', String(clickOk));
  await sleep(3000);

  const errPage = await js(`(() => { const el = document.querySelector('[data-jai-errorpage]'); return el ? el.getAttribute('data-jai-errorpage') : null; })()`);
  check('游客工作台无 500 兜底页（ERR-RENDER）', errPage === null, `兜底页 code=${errPage}`);
  const errText = await js(`document.body.innerText.includes('页面渲染出错')`);
  check('页面无「页面渲染出错」文案', errText === false);
  const objError = await js(`document.body.innerText.includes('[object Error]')`);
  check('页面无「[object Error]」残留文本', objError === false);

  const tabsOk = await js(`(() => {
    const txt = document.body.innerText;
    return txt.includes('新工作') && txt.includes('我的项目');
  })()`);
  check('工作台双标签「新工作 / 我的项目」正常渲染', tabsOk === true);
  const titleOk = await js(`document.body.innerText.includes('今天想做点什么')`);
  check('向导第 1 步标题「今天想做点什么？」正常渲染', titleOk === true);
  check('游客工作台无未捕获运行时异常', sink.length === 0, sink.join(' | '));
  const bodyLen = await js(`document.body.innerText.length`);
  check('页面文本量正常（非空白页）', bodyLen > 40, `innerText 长度 ${bodyLen}`);

  console.log('\n— 2b. 工作台双标签切换（替代旧首页「创建项目」卡入口）—');
  sink.length = 0;
  const toProjects = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '我的项目');
    if (!b) return 'NO_TAB'; b.click(); return 'ok';
  })()`);
  check('切到「我的项目」标签', toProjects === 'ok', String(toProjects));
  await sleep(1500);
  const listTitle = await js(`document.body.innerText.includes('继续优化你的项目')`);
  check('「我的项目」标签展示项目列表标题', listTitle === true);
  const s1Gone = await js(`document.body.innerText.includes('今天想做点什么')`);
  check('「我的项目」标签下向导第 1 步标题已隐藏', s1Gone === false);

  const toNew = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '新工作');
    if (!b) return 'NO_TAB'; b.click(); return 'ok';
  })()`);
  check('切回「新工作」标签', toNew === 'ok', String(toNew));
  await sleep(1500);
  const s1Back = await js(`document.body.innerText.includes('今天想做点什么')`);
  check('切回后向导第 1 步标题恢复显示', s1Back === true);
  check('标签切换过程无未捕获运行时异常', sink.length === 0, sink.join(' | '));

  console.log('\n— 2c. 游客点应用类型卡 → 弹登录框 —');
  sink.length = 0;
  const cardCount = await js(`document.querySelectorAll('.folder-big').length`);
  check('向导第 1 步展示应用类型卡片（游客可见，≥1 张）', Number(cardCount) >= 1, `卡片数 ${cardCount}`);
  const pickClick = await js(`(() => {
    const svg = document.querySelector('.folder-big');
    if (!svg) return 'NO_CARD';
    (svg.parentElement || svg).click(); return 'ok';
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
})().catch((e) => { console.error('脚本异常：', e.message); cleanup(); process.exit(2); });
