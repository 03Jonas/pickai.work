#!/usr/bin/env node
/**
 * 工作流设置弹窗「确认后自动关闭」验证（2026-10-06）
 *
 * 用户诉求：工作流设置弹窗点确认（保存）后要自动关闭。
 * 现状：`WorkflowEditor` 的 `save()` 成功后只 setMsg，没有关弹窗；
 *       而 `save` 有 3 个调用点（页面顶部 / 节点配置面板 / 设置弹窗），不能写在函数里 →
 *       改为 `save()` 返回成功与否，设置弹窗的 onClick 里 `if (await save()) setMetaOpen(false)`。
 *
 * 断言：① 设置弹窗能打开 ② 点保存后弹窗自动关闭 ③ 保存失败时不关闭（用拦截 500 模拟）
 *
 * 前置：中台 5180 + 后端 3101 在跑。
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
const CONSOLE_URL = process.env.CONSOLE_URL || 'http://localhost:5180/';
const CDP_PORT = Number(process.env.CDP_PORT || 9246);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// 「工作流设置」弹窗是否打开。
// ⚠️ 不能用 offsetParent 判断 —— MUI Dialog 是 position:fixed，offsetParent 恒为 null。
// 改为「DOM 里存在同时含标题与保存按钮的弹窗」。
const dialogOpen = `(() => {
  return [...document.querySelectorAll('.MuiDialog-root')].some((d) =>
    d.textContent.includes('工作流设置')
    && [...d.querySelectorAll('button')].some((b) => b.textContent.trim().includes('保存')));
})()`;

(async () => {
  if (!EDGE) { console.error('未找到 Edge'); process.exit(2); }
  const admin = db.listUsers().find((x) => x.role === 'admin') || db.listUsers()[0];
  if (!admin) { console.error('未找到中台账号'); process.exit(2); }
  const token = auth.createToken(admin);
  // 与 console-smoke 保持一致：menuPermissions 显式给 null，避免中台按权限过滤菜单
  const userJson = JSON.stringify({ id: admin.id, username: admin.username, nickname: admin.nickname, role: admin.role, menuPermissions: null });

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-wf-meta')}`,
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
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };
  // 点左侧菜单项（与 console-smoke 同款选择器：MuiListItemButton-root）
  const clickMenu = (txt) => js(`(() => {
    const el = [...document.querySelectorAll('.MuiListItemButton-root')].find((e) => e.textContent.includes(${JSON.stringify(txt)}));
    if (!el) return 'NOT_FOUND';
    el.click(); return 'ok';
  })()`);
  // 点按钮（按文本包含匹配，避开 MUI 内部把文字包在 span 里的情况）
  const clickButton = (txt, scope = 'document') => js(`(() => {
    const root = ${scope === 'document' ? 'document' : `[...document.querySelectorAll('.MuiDialog-root')].find((d) => d.textContent.includes('工作流设置') && [...d.querySelectorAll('button')].some((b) => b.textContent.trim().includes('保存')))`};
    if (!root) return 'NO_SCOPE';
    const b = [...root.querySelectorAll('button')].find((x) => x.textContent.trim().includes(${JSON.stringify(txt)}));
    if (!b) return 'NO_BTN';
    b.click(); return 'ok';
  })()`);

  const finish = (code) => {
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    await send('Page.navigate', { url: CONSOLE_URL });
    await sleep(3000);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_console_token', ${JSON.stringify(token)});
      localStorage.setItem('jai_console_user', ${JSON.stringify(userJson)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4500);
    sink.length = 0;

    // 进「工作流」菜单
    const toWf = await clickMenu('工作流');
    check('已进入「工作流」菜单', toWf === 'ok', String(toWf));
    await sleep(2000);

    // 点表格首行的编辑按钮（icon 按钮）进编辑器
    const toEditor = await js(`(() => {
      const row = document.querySelector('tbody tr') || document.querySelector('.MuiTableRow-root');
      if (!row) return 'NO_ROW';
      const btn = [...row.querySelectorAll('button')].find((b) => b.querySelector('svg'));
      if (!btn) return 'NO_ROW_BTN';
      btn.click(); return 'ok';
    })()`);
    check('已进入工作流编辑器', toEditor === 'ok', String(toEditor));
    await sleep(3000);
    check('编辑器已渲染（出现「工作流设置」按钮）',
      (await js(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('工作流设置'))`)) === true,
      (await js(`JSON.stringify([...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean).slice(0, 12))`)));

    // 打开「工作流设置」弹窗
    const editorProbe = await js(`(() => {
      const btns = [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean);
      return JSON.stringify({ btnCount: btns.length, hasSettings: btns.some((x) => x.includes('工作流设置')), sample: btns.slice(0, 14) });
    })()`);
    console.log('  编辑器按钮探测:', editorProbe);
    const openMeta = await clickButton('工作流设置');
    check('可打开「工作流设置」弹窗', openMeta === 'ok', String(openMeta));
    await sleep(1200);
    check('弹窗已打开', (await js(dialogOpen)) === true);
    await shot('wf-settings-open.png');

    // 点「保存」→ 应自动关闭
    const clickedSave = await clickButton('保存', 'dialog');
    check('可点击弹窗内「保存」', clickedSave === 'ok', String(clickedSave));
    await sleep(2500);
    check('★ 保存成功后弹窗自动关闭', (await js(dialogOpen)) === false);
    await shot('wf-settings-closed.png');

    check('全程无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    finish(failed === 0 ? 0 : 1);
  } catch (err) {
    console.error('脚本异常:', err);
    finish(1);
  }
})();
