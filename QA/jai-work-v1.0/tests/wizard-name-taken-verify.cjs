#!/usr/bin/env node
/**
 * 向导页「项目重名」实时提示验证（2026-10-06）
 *
 * 配套 project-name-unique-verify.cjs（后端契约）。本脚本验前端体验：
 * 向导第 3 步输入一个已存在的项目名 → 就地提示 + 禁用「开始」；改成新名字 → 提示消失、按钮恢复。
 *
 * 前置：用户端 5175 + 后端 3101 在跑。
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
const CDP_PORT = Number(process.env.CDP_PORT || 9244);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const T_TAKEN = '已有同名项目，请换一个名字';
const T_START = '准备好了，开聊！';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge'); process.exit(2); }
  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));

  const mine = db.loadTasks().filter((t) => (t.userId ? String(t.userId) === String(jonas.id) : String(t.sessionUsername || '') === jonas.username));
  const existingName = (mine.find((t) => t.projectName) || {}).projectName;
  if (!existingName) { console.error('该用户名下没有可用项目名做样本'); process.exit(2); }
  const freshName = `新项目-${Date.now().toString(36)}`;
  console.log(`样本：已有名「${existingName}」/ 新名「${freshName}」`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-wiz-name')}`,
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
    if (r.exceptionDetails) console.log('  [js error]', (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n').slice(0, 2).join(' | '));
    return r.result?.value;
  };
  const txt = () => js('document.body.innerText');
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };
  // 往 MUI 受控 input 写值（必须走原生 setter，否则 React 收不到 onChange）
  const typeName = (val) => js(`(() => {
    const ctrl = [...document.querySelectorAll('.MuiFormControl-root')].find((f) => f.textContent.includes('名字'));
    const input = ctrl && ctrl.querySelector('input');
    if (!input) return 'NO_INPUT';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(val)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  const startDisabled = () => js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(T_START)}));
    return b ? b.disabled : 'NO_BTN';
  })()`);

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
    sink.length = 0;

    check('已进入向导首屏', (await txt()).includes('今天想做点什么'));

    // 第 1 步 → 点第一张应用类型卡片（第 2 步模板已废弃会自动跳过 → 直达第 3 步）
    // 应用类型卡片在 WizardPage 的 grid 容器里（display:grid），取第一张 = 第一个应用类型
    const picked = await js(`(() => {
      const grid = [...document.querySelectorAll('.MuiBox-root')]
        .find((b) => getComputedStyle(b).display === 'grid' && b.children.length >= 2);
      const card = grid && grid.children[0];
      if (!card) return 'NO_CARD';
      card.click(); return 'ok';
    })()`);
    check('已选择应用类型', picked === 'ok', String(picked));
    await sleep(1500);

    // 当前工作区可用的应用类型都是「上传素材」型（input.kind=material）→ 必须走上传步才能到起名步。
    // 用 CDP 直接给 file input 塞一个临时 md（parse-doc 由 3101 处理）。
    // 在页面内用 DataTransfer 造一个 File 塞进 file input 并派发 change（React 只认原生 change 事件）
    // 直接调 React 挂在 input 上的 onChange（__reactProps$*）：合成的 change 事件不被 React 接住
    const uploaded = await js(`(() => {
      const input = document.getElementById('wizard-doc-input') || document.querySelector('input[type=file]');
      if (!input) return 'NO_FILE_INPUT';
      const pk = Object.keys(input).find((k) => k.startsWith('__reactProps$'));
      const props = pk ? input[pk] : null;
      if (!props || typeof props.onChange !== 'function') return 'NO_REACT_ONCHANGE';
      const dt = new DataTransfer();
      dt.items.add(new File(['# 重名校验测试素材\\n\\n用于验证向导起名步骤的临时文档。\\n'], 'verify-material.md', { type: 'text/markdown' }));
      props.onChange({ target: { files: dt.files, value: '' } });
      return 'ok';
    })()`);
    check('已上传测试素材（进入解析）', uploaded === 'ok', String(uploaded));
    await sleep(3500); // 等解析完成

    // 2026-10-06 起「上传」与「起名」已合并为同一步（第 2 步）——上传完不必再点下一步，起名区就在同页
    const t0 = await txt();
    check('上传与起名合并为同一步（同页出现起名区，无需再点下一步）',
      t0.includes('起个名字'), t0.slice(0, 160).replace(/\n/g, ' '));
    check('素材解析结果同页可见', t0.includes('verify-material'), t0.slice(0, 220).replace(/\n/g, ' '));

    // 输入「已存在的项目名」
    const typed1 = await typeName(existingName);
    check('可输入项目名', typed1 === 'ok', String(typed1));
    await sleep(1600); // 防抖 400ms + 请求往返
    let t = await txt();
    check('重名时就地提示', t.includes(T_TAKEN), t.slice(0, 160).replace(/\n/g, ' '));
    const d1 = await startDisabled();
    check('重名时「开始」按钮被禁用', d1 === true, String(d1));
    await shot('wizard-name-taken.png');

    // 改成全新名字
    const typed2 = await typeName(freshName);
    check('可改为新名字', typed2 === 'ok', String(typed2));
    await sleep(1600);
    t = await txt();
    check('改名后重名提示消失', !t.includes(T_TAKEN), t.slice(0, 160).replace(/\n/g, ' '));
    const d2 = await startDisabled();
    check('改名后「开始」按钮恢复可用', d2 === false, String(d2));
    await shot('wizard-name-ok.png');

    // ---- 返回行为（本次 bug 的核心）：第 2 步「上一步」必须回第 1 步，而不是跳进上传页 ----
    const backClicked = await js(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '上一步');
      if (!b) return 'NO_BACK';
      b.click(); return 'ok';
    })()`);
    check('第 2 步提供「上一步」', backClicked === 'ok', String(backClicked));
    await sleep(1200);
    const tBack = await txt();
    check('返回后回到第 1 步「告诉我你想做什么」（不再跳进上传页）',
      tBack.includes('今天想做点什么'), tBack.slice(0, 150).replace(/\n/g, ' '));

    // ---- 上传区是「按工作流配置」出现的，不是必定出现 ----
    // 用工作区里**真实的问答型**工作流验证：它 kind='material' 但 flow='answer'，
    // 按原逻辑「问答型优先于素材型」→ 流程里没有上传这一步，起名步就不该出现上传区。
    await send('Page.reload');
    await sleep(4500);

    const picked2 = await js(`(() => {
      const grid = [...document.querySelectorAll('.MuiBox-root')]
        .find((b) => getComputedStyle(b).display === 'grid' && b.children.length >= 2);
      if (!grid) return 'NO_GRID';
      const cards = [...grid.children];
      const qa = cards.find((c) => /问答/.test(c.textContent));
      if (!qa) return 'NO_QA_CARD:' + cards.map((c) => c.textContent.slice(0, 12)).join('|');
      qa.click(); return 'ok';
    })()`);
    check('（问答型）可选应用类型', picked2 === 'ok', String(picked2));
    await sleep(1500);
    const tQa = await txt();
    check('问答型工作流：不显示上传区（flow=answer 优先于 material）',
      !tQa.includes('选个文件'), tQa.slice(0, 180).replace(/\n/g, ' '));
    check('问答型工作流：直接到起名步', tQa.includes('起个名字'), tQa.slice(0, 180).replace(/\n/g, ' '));
    await shot('wizard-qa-no-upload.png');

    check('全程无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    finish(failed === 0 ? 0 : 1);
  } catch (err) {
    console.error('脚本异常:', err);
    finish(1);
  }
})();
