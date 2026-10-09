#!/usr/bin/env node
/**
 * JAI-work 中台 · 浏览器冒烟巡检（真实浏览器，抓白屏 / 运行时异常 / HTTP 错误）
 *
 * 为什么需要它：单测与构建都过不代表页面能用 —— 09-30「任务总览打不开」根因是
 * 组件内 `map((t) => ...)` 遮蔽了 i18n 的 t 函数，只在**渲染到第一行数据时**才抛错，
 * vite build / 接口 curl 全都查不出来。这类 bug 只有真跑浏览器才看得见。
 *
 * 前置：三端已在跑（server 3101 / app 5175 / console 5180）；本机需 Edge。
 * 用法：
 *   node QA/jai-work-v1.0/tests/console-smoke.cjs                # 巡检全部菜单
 *   node QA/jai-work-v1.0/tests/console-smoke.cjs --shots        # 顺带截图（存 QA/jai-work-v1.0/tests/artifacts/）
 *   CLICK_TEXT="任务总览" node .../console-smoke.cjs             # 只点某一项
 *
 * 退出码：0 = 全部页面无异常；1 = 有页面异常（打印错误码与堆栈摘要）
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CONSOLE_URL = process.env.CONSOLE_URL || 'http://localhost:5180/';
const PORT = Number(process.env.CDP_PORT || 9223);
const SHOTS = process.argv.includes('--shots');
const ONLY = process.env.CLICK_TEXT || '';
const TEXT_CHARS = Number(process.env.TEXT_CHARS || 120); // 报告里保留的主区文本长度（排查时可调大）
const ARTIFACTS = path.join(__dirname, 'artifacts');

// 中台菜单（必须与 console/src/menus.js 的 MENUS 顺序/名称保持一致）；页面 key 用于报告定位
// ⚠️ 改菜单定义（menus.js / menu_settings）后，务必同步此处的名称与顺序，否则按名点击会找不到元素
// 注：2026-10-02 移除「模板库」（脚手架机制已移除，菜单项同步删除）
const MENUS = ['工作台', '任务总览', '用户管理', '工单管理', '公告管理', '邀请码', '模型管理', '敏感词库', '工作流', '工作流指令化', 'Skill 仓库', '知识库', '中台账号管理', '邮件服务', '品牌管理'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch { /* 还没起来 */ }
    await sleep(300);
  }
  throw new Error('CDP 端点不可达：' + url);
}

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });

  // 1) 用 server 自己的 auth 模块签发 token（保证签名一致，不用走登录 + 验证码）
  const auth = require('../../../jai-work-v1.0/server/auth.cjs');
  const db = require('../../../jai-work-v1.0/server/db.cjs');
  const u = db.listUsers().find((x) => x.role === 'admin') || db.listUsers()[0];
  if (!u) throw new Error('库里没有用户，无法登录中台');
  const token = auth.createToken(u);
  const userJson = JSON.stringify({ id: u.id, username: u.username, nickname: u.nickname, role: u.role, menuPermissions: null });

  // 2) Edge headless
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-profile')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1680,1000', 'about:blank',
  ], { stdio: 'ignore' });
  await sleep(1500);

  const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
  const target = list.find((t) => t.type === 'page');

  // 3) CDP 会话
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  let sink = []; // 当前页面的错误收集槽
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
      sink.push({ kind: 'exception', text: (d.exception?.description || d.text || '').split('\n').slice(0, 3).join('\n') });
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      const txt = m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ');
      if (/渲染异常|The above error occurred|not a function|is not defined/.test(txt)) {
        sink.push({ kind: 'react', text: txt.split('\n')[0] });
      }
    }
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) {
      sink.push({ kind: 'http', text: `${m.params.response.status} ${m.params.response.url}` });
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Runtime.enable');
  await send('Network.enable');
  await send('Page.enable');

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result?.value;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(ARTIFACTS, name), Buffer.from(r.data, 'base64'));
  };

  // 4) 打开 → 注入登录态 → 重载
  await send('Page.navigate', { url: CONSOLE_URL });
  await sleep(2500);
  await evaluate(`localStorage.setItem('jai_console_token', ${JSON.stringify(token)});
                  localStorage.setItem('jai_console_user', ${JSON.stringify(userJson)}); 'ok'`);
  sink = [];
  await send('Page.reload');
  await sleep(5000);

  const bootOk = await evaluate('document.getElementById("root").children.length > 0 && !document.getElementById("jai-boot")');
  if (!bootOk) {
    await shot('boot-failed.png');
    console.error('✗ 中台未能挂载（疑似白屏 / 启动兜底页 ERR-BOOT）——截图：artifacts/boot-failed.png');
    ws.close(); edge.kill();
    process.exit(1);
  }

  // 5) 逐页巡检
  const targets = ONLY ? [ONLY] : MENUS;
  const results = [];
  let failed = false;

  for (const name of targets) {
    sink = [];
    const clicked = await evaluate(`(() => {
      const el = [...document.querySelectorAll('.MuiListItemButton-root')].find(e => e.textContent.includes(${JSON.stringify(name)}));
      if (!el) return 'NOT_FOUND';
      el.click(); return 'ok';
    })()`);
    await sleep(2600);

    const probe = JSON.parse(await evaluate(`(() => {
      const main = document.querySelector('main');
      const root = document.getElementById('root');
      return JSON.stringify({
        title: document.querySelector('main h5')?.textContent || '',
        mainLen: main ? main.innerHTML.length : -1,
        mainText: main ? main.innerText.slice(0, ${TEXT_CHARS}) : '',
        errPage: !!document.querySelector('main [data-jai-errorpage]'),
      });
    })()`) || '{}');

    // 判定：菜单没点到 / 主区空白 / 主区渲染成错误页 / 有异常
    const hard = [];
    if (clicked !== 'ok') hard.push('菜单项未找到');
    if (probe.mainLen <= 0) hard.push('主区空白');
    if (probe.errPage) hard.push('渲染错误页（ERR-RENDER/ERR-ROUTE）');
    const errs = sink.filter((s) => s.kind !== 'http' || !/401/.test(s.text));
    if (errs.length) hard.push(`${errs.length} 条运行时错误`);
    if (hard.length) failed = true;

    results.push({ name, clicked, ...probe, hard, errors: errs.slice(0, 4) });
    if (SHOTS || hard.length) await shot(`${hard.length ? 'FAIL' : 'ok'}-${name.replace(/[\\/:*?"<>|\s]/g, '_')}.png`);
  }

  await evaluate(`(function(){
    var b = document.getElementById('jai-smoke-out'); if (!b) { b = document.createElement('pre'); b.id = 'jai-smoke-out'; b.style.display='none'; document.body.appendChild(b); }
    b.textContent = ${JSON.stringify(JSON.stringify(results))};
    return 'ok';
  })()`);

  // 6) 报告
  console.log('\n=== 中台浏览器冒烟巡检 ===');
  for (const r of results) {
    const tag = r.hard.length ? '✗' : '✓';
    console.log(`${tag} ${r.name.padEnd(10, '　')} | 标题="${r.title}" | 主区 ${r.mainLen} 字符 | ${r.hard.join('；') || '正常'}`);
    r.errors.forEach((e) => console.log(`     ${e.kind}: ${e.text.replace(/\n/g, ' ').slice(0, 220)}`));
  }
  console.log(failed ? '\n结果：存在异常页面（退出码 1）' : '\n结果：全部页面正常');
  fs.writeFileSync(path.join(ARTIFACTS, 'smoke-report.json'), JSON.stringify(results, null, 2));

  ws.close();
  edge.kill();
  await sleep(400);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('巡检失败：', e); process.exit(2); });
