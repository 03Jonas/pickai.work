#!/usr/bin/env node
/**
 * 一次性 UI 验证：中台「工作流」页的新建 / 排序 / 删除 三个真实交互（Edge + CDP，零依赖）。
 * 跑完可删；验证「新建弹窗能提交、列表能上移、自定义行能删除、全程无运行时异常」。
 */
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL0 = process.env.CONSOLE_URL || 'http://localhost:5180/';
const PORT = Number(process.env.CDP_PORT || 9224);
const KEY = 'demo-clinic';
const NAME = '口腔诊所站';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { failed += 1; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
  const auth = require(path.join(SERVER, 'auth.cjs'));
  const db = require(path.join(SERVER, 'db.cjs'));
  db.deleteWorkflow(KEY); // 清掉上次残留

  const u = db.listUsers().find((x) => x.role === 'admin') || db.listUsers()[0];
  const token = auth.createToken(u);
  const userJson = JSON.stringify({ id: u.id, username: u.username, nickname: u.nickname, role: u.role, menuPermissions: null });

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-modeui')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1680,1000', 'about:blank',
  ], { stdio: 'ignore' });
  await sleep(1600);

  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  let sink = [];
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

  await send('Page.navigate', { url: URL0 });
  await sleep(2500);
  await js(`localStorage.setItem('jai_console_token', ${JSON.stringify(token)});
            localStorage.setItem('jai_console_user', ${JSON.stringify(userJson)}); 'ok'`);
  await send('Page.reload');
  await sleep(5000);

  // 进「工作流」页
  await js(`(() => { const el = [...document.querySelectorAll('.MuiListItemButton-root')].find(e => e.textContent.includes('工作流')); if (el) el.click(); return 'ok'; })()`);
  await sleep(3000);
  sink = [];

  const rowsBefore = await js(`document.querySelectorAll('tbody tr').length`);
  console.log(`\n— 工作流入库前 ${rowsBefore} 行 —`);

  // 1) 操作列图标齐全（进编辑器/改文案/上移/下移/删除）
  const opIcons = await js(`(() => {
    const tr = document.querySelector('tbody tr'); if (!tr) return -1;
    return tr.querySelectorAll('td:first-child button').length;
  })()`);
  check('操作列图标数量 = 5（编辑器/文案/上移/下移/删除）', opIcons === 5, `实际 ${opIcons}`);

  // 2) 打开新建弹窗
  const openOk = await js(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('新建工作流'));
    if (!b) return 'NO_BTN'; b.click(); return 'ok';
  })()`);
  await sleep(900);
  check('点「新建工作流」能打开弹窗', openOk === 'ok', String(openOk));
  const dlgFields = await js(`(() => {
    const d = [...document.querySelectorAll('.MuiDialog-root')].pop(); if (!d) return -1;
    return d.querySelectorAll('input').length;
  })()`);
  check('弹窗含 2 个输入框（模式标识 + 模式名称）', dlgFields >= 2, `实际 ${dlgFields}`);

  // 3) 填表并保存
  await js(`(() => {
    const d = [...document.querySelectorAll('.MuiDialog-root')].pop();
    const ins = d.querySelectorAll('input');
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    set.call(ins[0], ${JSON.stringify(KEY)}); ins[0].dispatchEvent(new Event('input', { bubbles: true }));
    set.call(ins[1], ${JSON.stringify(NAME)}); ins[1].dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  await sleep(400);
  await js(`(() => {
    const d = [...document.querySelectorAll('.MuiDialog-root')].pop();
    const b = [...d.querySelectorAll('button')].find(x => x.textContent.trim() === '保存');
    if (!b) return 'NO_SAVE'; b.click(); return 'ok';
  })()`);
  await sleep(2500);
  check('新建后库里出现该模式', !!db.loadWorkflow(KEY));
  const textHasNew = await js(`document.querySelector('main').innerText.includes(${JSON.stringify(NAME)})`);
  check('列表中渲染出新模式行', !!textHasNew);
  const rowsAfterCreate = await js(`document.querySelectorAll('tbody tr').length`);
  check('列表行数 +1', rowsAfterCreate === rowsBefore + 1, `${rowsBefore} → ${rowsAfterCreate}`);

  // 4) 上移（新模式默认末位，上移后序号应减 1）
  const moveUpOk = await js(`(() => {
    const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(${JSON.stringify(KEY)}));
    if (!tr) return 'NO_ROW';
    const btns = tr.querySelectorAll('td:first-child button');
    btns[3].click(); return 'ok';
  })()`);
  await sleep(2200);
  check('点「上移」按钮触发成功', moveUpOk === 'ok', String(moveUpOk));
  const order = require(path.join(SERVER, 'admin-api.cjs')).appTypesWithOverrides().map((x) => x.key);
  check('新模式已上移一位（不再排末位）', order.indexOf(KEY) === order.length - 2, `实际位置 ${order.indexOf(KEY)}/${order.length - 1}`);

  // 5) 删除（自定义行可删）
  const delOpen = await js(`(() => {
    const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(${JSON.stringify(KEY)}));
    if (!tr) return 'NO_ROW';
    const btns = tr.querySelectorAll('td:first-child button');
    btns[btns.length - 1].click(); return 'ok';
  })()`);
  await sleep(900);
  check('点删除图标打开确认弹窗', delOpen === 'ok', String(delOpen));
  const confirmOk = await js(`(() => {
    const d = [...document.querySelectorAll('.MuiDialog-root')].pop();
    const b = [...d.querySelectorAll('button')].find(x => x.textContent.trim() === '删除');
    if (!b) return 'NO_CONFIRM'; b.click(); return 'ok';
  })()`);
  await sleep(2200);
  check('确认删除后库里已移除', !db.loadWorkflow(KEY));
  const rowsAfterDel = await js(`document.querySelectorAll('tbody tr').length`);
  check('列表行数回到原值', rowsAfterDel === rowsBefore, `${rowsAfterCreate} → ${rowsAfterDel}`);

  // 6) 内置行的删除按钮应禁用
  const builtinDelDisabled = await js(`(() => {
    const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('site'));
    if (!tr) return 'NO_ROW';
    const btns = tr.querySelectorAll('td:first-child button');
    return btns[btns.length - 1].disabled;
  })()`);
  check('内置模式行的删除按钮为禁用态', builtinDelDisabled === true, String(builtinDelDisabled));

  check('全程无运行时异常', sink.length === 0, sink.slice(0, 2).join(' | '));

  ws.close();
  edge.kill();
  await sleep(300);
  console.log(`\n结果：${failed ? `${failed} 项失败` : '全部通过'}（${passed} 项）`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('验证失败：', e); process.exit(2); });
