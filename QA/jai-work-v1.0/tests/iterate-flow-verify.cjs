#!/usr/bin/env node
/**
 * 「继续迭代」真浏览器验证：
 *   A) 用户端：项目详情 → 继续迭代弹窗（撰写）→ 开始迭代 → 对话页第一题是「这一轮想动哪些地方」
 *   B) 中台：工作流列表出现「继续迭代」，且用户端向导首屏不出现它
 * 收尾：删除本次新建的会话，不污染数据。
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
const APP_URL = 'http://localhost:5175/';
const CONSOLE_URL = 'http://localhost:5180/';
const CDP_PORT = Number(process.env.CDP_PORT || 9230);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');
const REQUEST = '把首页那张大图换成我们门店的照片；联系方式里加上微信二维码。其他都不要动。';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
const sessionIds = () => new Set(db.db.prepare('SELECT id FROM sessions').all().map((r) => r.id));

(async () => {
  if (!EDGE) { console.error('未找到 Edge'); process.exit(2); }
  const jonas = db.findUserByUsername('Jonas');
  const admin = db.findUserByUsername('admin');
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));
  const consoleToken = auth.createToken(admin);
  const consoleUser = JSON.stringify(db.publicUser(admin));
  const before = sessionIds();

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-iterate-ui')}`,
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
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };

  const cleanup = async (code) => {
    let removed = 0;
    for (const id of sessionIds()) {
      if (before.has(id)) continue;
      const s = db.loadSession(id);
      if (s && s.meta && s.meta.username === 'Jonas') { db.db.prepare('DELETE FROM sessions WHERE id = ?').run(id); removed += 1; }
    }
    console.log(`\n已清理本次新建会话 ${removed} 条`);
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    // ---- A. 用户端 ----
    console.log('— A. 用户端：项目详情 → 继续迭代（撰写）—');
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

    await js(`(() => {
      const cap = [...document.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent.trim() === '点击进入 · 可继续迭代');
      if (cap) cap.parentElement.click(); return 'ok';
    })()`);
    await sleep(1500);
    check('已进入项目详情页', (await js(`document.body.innerText.includes('继续迭代')`)) === true);
    check('详情页出现「版本历史」区块', (await js(`document.body.innerText.includes('版本历史')`)) === true);

    sink.length = 0;
    const opened = await js(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '继续迭代');
      if (!b) return 'NO_BTN';
      b.click(); return 'ok';
    })()`);
    check('「继续迭代」可点击并弹出需求输入框', opened === 'ok', String(opened));
    await sleep(1200);

    const dlg = await js(`(() => {
      const txt = document.body.innerText;
      const ta = document.querySelector('textarea');
      return {
        title: txt.includes('这一轮想改什么'),
        hasTextarea: !!ta,
        hasUpload: txt.includes('上传修改说明'),
        hasStart: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '开始迭代'),
        startDisabled: (() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '开始迭代'); return b ? b.disabled : null; })(),
      };
    })()`);
    check('弹窗标题正确', dlg.title === true, JSON.stringify(dlg));
    check('提供「撰写」文本框', dlg.hasTextarea === true);
    check('提供「上传修改说明」入口', dlg.hasUpload === true);
    check('未填内容时「开始迭代」禁用', dlg.startDisabled === true, String(dlg.startDisabled));
    await shot('iterate-1-dialog.png');

    // 撰写需求 → 开始迭代
    await js(`document.querySelector('textarea').focus()`);
    await send('Input.insertText', { text: REQUEST });
    await sleep(600);
    const typed = await js(`document.querySelector('textarea').value.length`);
    check('需求文本已输入', typed > 10, `len=${typed}`);

    const started = await js(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '开始迭代');
      if (!b || b.disabled) return 'DISABLED';
      b.click(); return 'ok';
    })()`);
    check('「开始迭代」可点击', started === 'ok', String(started));
    await sleep(5000);

    const chat = await js(`(() => {
      const txt = document.body.innerText;
      return {
        onChat: /已问\\s*\\d+\\s*\\/\\s*\\d+/.test(txt),
        iterFirstQ: txt.includes('这一轮想动哪些地方'),
        notFromScratch: !txt.includes('主要帮谁、解决什么问题'),
      };
    })()`);
    check('已进入迭代对话页', chat.onChat === true, JSON.stringify(chat));
    check('第一题是「这一轮想动哪些地方」（不是从零立项）', chat.iterFirstQ === true, JSON.stringify(chat));
    check('没有问「主要帮谁、解决什么问题」', chat.notFromScratch === true);
    check('用户端无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('iterate-2-chat.png');

    // ---- B. 中台 ----
    console.log('\n— B. 中台：工作流列表 —');
    sink.length = 0;
    await send('Page.navigate', { url: CONSOLE_URL });
    await sleep(2200);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_console_token', ${JSON.stringify(consoleToken)});
      localStorage.setItem('jai_console_user', ${JSON.stringify(consoleUser)});
      localStorage.setItem('jai_console_lang', 'zh');
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);
    await js(`(() => { const items = [...document.querySelectorAll('.MuiListItemButton-root')]; if (items[6]) items[6].click(); return 'ok'; })()`);
    await sleep(2500);
    const wf = await js(`(() => {
      const txt = document.body.innerText;
      return { hasIterate: txt.includes('继续迭代'), hasBuiltin: txt.includes('官网 / 落地页') || txt.includes('官网/落地页') };
    })()`);
    check('中台工作流列表出现「继续迭代」', wf.hasIterate === true, JSON.stringify(wf));
    check('中台无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('iterate-3-console-workflow.png');

    // ---- C. 用户端向导首屏不应出现「继续迭代」----
    console.log('\n— C. 用户端向导首屏（反向约束）—');
    await send('Page.navigate', { url: APP_URL });
    await sleep(3000);
    // 首页第一张卡是「创建项目」（Box 不是 button），点它的标题元素再冒泡到卡片
    await js(`(() => {
      const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === '创建项目');
      if (el) el.parentElement.click();
      return 'ok';
    })()`);
    await sleep(3500);
    const wizard = await js(`(() => {
      const txt = document.body.innerText;
      return { onWizard: txt.includes('应用类型') || txt.includes('想做点什么'), hasIterate: txt.includes('继续迭代') };
    })()`);
    check('已进入创建向导', wizard.onWizard === true, JSON.stringify(wizard));
    check('向导首屏不出现「继续迭代」（反向约束）', wizard.hasIterate === false, JSON.stringify(wizard));
    await shot('iterate-4-wizard.png');

    await cleanup(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    await cleanup(1);
  }
})();
