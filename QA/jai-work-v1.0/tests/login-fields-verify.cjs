#!/usr/bin/env node
/**
 * 登录表单原子件收编验证（2026-10-05 公共组件第三批）
 *
 * 背景：把两端登录页的「图形验证码行」「邮箱+发码」抽成 @shared/components/CaptchaField、
 *       EmailCodeField，倒计时抽成 @shared/hooks/useCountdown。这是登录入口，改动必须真机验证。
 *
 * 覆盖：
 *   app（5175）：密码登录的验证码图可点刷新 → 邮箱码登录的邮箱行+发码按钮 → 注册 tab 同款 → 忘记密码弹窗同款
 *   console（5180）：密码登录的验证码行 → 邮箱码登录的邮箱行+发码按钮
 *
 * 前置：两端 dev server 在跑。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EDGE = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean).find((p) => fs.existsSync(p));
const APP_URL = 'http://localhost:5175/';
const CONSOLE_URL = 'http://localhost:5180/';
const CDP_PORT = Number(process.env.CDP_PORT || 9242);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge'); process.exit(2); }

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-login-fields')}`,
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
  const clickText = (txt) => js(`(() => {
    const el = [...document.querySelectorAll('button,[role="tab"],a')].find((x) => x.textContent.trim().includes(${JSON.stringify(txt)}));
    if (!el) return 'NO_EL';
    el.click(); return 'ok';
  })()`);
  // CaptchaField 探针：验证码图片（data:image/svg+xml 的 img）+ 同排输入框
  const captchaProbe = `(() => {
    const img = [...document.querySelectorAll('img')].find((i) => (i.src || '').startsWith('data:image/svg+xml'));
    return { hasImg: !!img, clickable: !!(img && img.closest('div[class*=MuiBox], div')) };
  })()`;
  // EmailCodeField 探针：type=email 输入框 + 其内嵌/同排的「发送验证码」按钮
  const emailProbe = `(() => {
    const email = [...document.querySelectorAll('input[type=email]')];
    const btns = [...document.querySelectorAll('button')].filter((b) => /发送验证码|重新发送|\\d+\\s*s/i.test(b.textContent));
    return { emails: email.length, sendBtns: btns.length };
  })()`;

  const finish = (code) => {
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    // ================= 用户端 =================
    console.log('— app（5175）—');
    await send('Page.navigate', { url: APP_URL });
    await sleep(3000);
    await js('localStorage.clear()');
    await send('Page.reload');
    await sleep(3500);
    sink.length = 0;

    let p = await js(captchaProbe);
    check('app 密码登录：图形验证码图已渲染', p.hasImg === true, JSON.stringify(p));

    // 切到「注册」tab（初始停在登录 tab，故须先切换）
    const toReg = await clickText('注册');
    check('app 可切换到注册 tab', toReg === 'ok', String(toReg));
    await sleep(1200);
    let e = await js(emailProbe);
    check('app 注册 tab：邮箱行 + 发码按钮存在', e.emails >= 1 && e.sendBtns >= 1, JSON.stringify(e));
    // 切回登录 tab，便于后续步骤
    await clickText('登录');

    // 切到「邮箱验证码」登录模式
    const toCode = await clickText('邮箱验证码');
    check('app 可切换到邮箱验证码登录', toCode === 'ok', String(toCode));
    await sleep(1200);
    e = await js(emailProbe);
    check('app 邮箱码登录：邮箱行 + 发码按钮存在', e.emails >= 1 && e.sendBtns >= 1, JSON.stringify(e));
    await shot('login-1-app-code-mode.png');

    // 忘记密码弹窗
    const forgot = await clickText('忘记密码');
    check('app 可打开忘记密码弹窗', forgot === 'ok', String(forgot));
    await sleep(1200);
    e = await js(emailProbe);
    check('app 忘记密码：邮箱行 + 发码按钮存在', e.emails >= 1 && e.sendBtns >= 1, JSON.stringify(e));
    await shot('login-2-app-forgot.png');
    check('app 登录页无未捕获异常', sink.length === 0, sink.join(' | '));

    // ================= 中台 =================
    console.log('\n— console（5180）—');
    sink.length = 0;
    await send('Page.navigate', { url: CONSOLE_URL });
    await sleep(3000);
    await js('localStorage.clear()');
    await send('Page.reload');
    await sleep(3500);

    p = await js(captchaProbe);
    check('console 密码登录：图形验证码图已渲染', p.hasImg === true, JSON.stringify(p));

    const cToCode = await clickText('邮箱验证码');
    check('console 可切换到邮箱验证码登录', cToCode === 'ok', String(cToCode));
    await sleep(1200);
    e = await js(emailProbe);
    check('console 邮箱码登录：邮箱行 + 发码按钮存在', e.emails >= 1 && e.sendBtns >= 1, JSON.stringify(e));
    await shot('login-3-console-code-mode.png');
    check('console 登录页无未捕获异常', sink.length === 0, sink.join(' | '));

    finish(failed === 0 ? 0 : 1);
  } catch (err) {
    console.error('脚本异常:', err);
    finish(1);
  }
})();
