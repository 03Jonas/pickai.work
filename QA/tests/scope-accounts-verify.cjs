/**
 * QA 回归 · 三端账号独立管理（2026-10-15）
 *
 * 背景：2026-10-05 账号物理分表只做了一半——查询层 findUserByUsername/Email 跨表合并，
 * 导致用户名/邮箱两端全局唯一（「互斥」根因）。本次改造：token 带 scope +
 * 登录/改密/重置/查重全部按端寻址（console_accounts ↔ users）。
 *
 * 覆盖：
 *   ① db 层：同名账号可在 console_accounts 与 users 各自存在（id 不冲突）
 *   ② 登录按端：console scope 只认中台表、app scope 只认用户端表（密码各自独立）
 *   ③ token 带 scope：console 登录签 scope=console，app 登录签 scope=app
 *   ④ 改密按端：console 改密不影响用户端密码（旧密码即失效、新密码可用）
 *   ⑤ token 用途隔离：用户端 token 调中台 admin 接口 → 403
 *   ⑥ 重置密码按端：用户端重置不影响中台密码；中台重置不影响用户端密码
 *   ⑦ 中台查重按端：用户端已占用的邮箱，中台仍可建账号（旧逻辑会 409）
 *   ⑧ 中台邮箱改绑按端：console 账号可改绑为用户端账号占用的邮箱
 *   ⑨ 旧 token 兼容：无 scope 的存量 token 经 findUserById 跨表仍可解析（两端各一）
 *
 * 自包含：脚本自行 spawn server 子进程（JAI_CAPTCHA_DEV=1）；若 3101 已在跑且
 * captcha 带 devText 则复用。SMTP 临时关闭（mail_enabled=0）走 dev 验证码，测后还原。
 * 不留痕：前置 + 后置双清理（users / console_accounts 双表）。
 *
 * 运行：node QA/tests/scope-accounts-verify.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'server');
const BASE = 'http://127.0.0.1:3101';

// dev 邮件：进程内不发真信（db 侧另临时置 mail_enabled=0，见主流程）
process.env.JAI_SMTP_HOST = '';
process.env.JAI_SMTP_USER = '';
process.env.JAI_SMTP_PASS = '';

const db = require(path.join(SERVER_DIR, 'db.cjs'));
const auth = require(path.join(SERVER_DIR, 'auth.cjs'));
const emailCode = require(path.join(SERVER_DIR, 'email-code.cjs'));
const adminApi = require(path.join(SERVER_DIR, 'admin-api.cjs'));

let pass = 0;
let fail = 0;
const ok = (cond, label) => {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

// ---------- HTTP 工具 ----------
async function http(method, p, body, token) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON 响应 */ }
  return { status: res.status, data: data || {} };
}

async function captcha() {
  const r = await http('GET', '/api/auth/captcha');
  return r.data && r.data.devText ? r.data : null;
}

async function login(scope, username, password, allowRetry = true) {
  const doLogin = async () => {
    const c = await captcha();
    if (!c) return { status: 0, data: { error: 'captcha devText 缺失（server 需 JAI_CAPTCHA_DEV=1 启动）' } };
    return http('POST', '/api/auth/login', { username, password, captchaId: c.id, captcha: c.devText, scope });
  };
  const r = await doLogin();
  // 登录限流 10 次/60s（预期安全行为）：QA 连续登录会触发 → 退避一个窗口重试，不当失败
  if (r.status === 429 && allowRetry) {
    console.log('  （触发登录限流 10 次/60s，退避 61s 后重试）');
    await new Promise((res) => setTimeout(res, 61_000));
    return doLogin();
  }
  return r;
}

function tokenPayload(token) {
  const body = String(token).split('.')[0];
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
}

/** 旧 token（无 scope 字段）：复现改造前 createToken 的签名逻辑（密钥读 server/data/.secret） */
function legacyToken(userRow) {
  const secret = fs.readFileSync(path.join(SERVER_DIR, 'data', '.secret'), 'utf8').trim();
  const payload = { uid: userRow.id, username: userRow.username, role: userRow.role, exp: Date.now() + 3600_000 };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

// ---------- 测试数据与清理 ----------
const SAME_NAME = 'qa-scope-same';        // 两端同名
const ONLY_NAME = 'qa-console-only';      // 仅中台存在
const DUP_NAME = 'qa-scope-c2';           // 中台第二个账号（查重/改绑用）
const C_MAIL = 'qa-scope-c@example.com';  // 中台账号邮箱
const A_MAIL = 'qa-scope-a@example.com';  // 用户端账号邮箱
const C_PW = 'Console#123';
const A_PW = 'App#12345';

function cleanup() {
  const names = [SAME_NAME, ONLY_NAME, DUP_NAME];
  const mails = [C_MAIL, A_MAIL, `${ONLY_NAME}@example.com`];
  for (const row of db.db.prepare('SELECT id, username FROM console_accounts').all()) {
    if (names.includes(row.username) || row.id.startsWith('u_qa_scope')) {
      db.db.prepare('DELETE FROM console_accounts WHERE id = ?').run(String(row.id));
    }
  }
  for (const row of db.db.prepare('SELECT id, username, email FROM users').all()) {
    if (names.includes(row.username) || mails.includes(String(row.email || '')) || row.id.startsWith('u_qa_scope')) {
      db.db.prepare('DELETE FROM users WHERE id = ?').run(String(row.id));
    }
  }
}

// ---------- server 子进程管理 ----------
let child = null;
async function ensureServer() {
  try {
    const c = await captcha();
    if (c) { console.log('（复用已在跑的 3101，captcha devText 可用）'); return; }
    console.log('⚠️ 3101 在跑但 captcha 无 devText——请先以 JAI_CAPTCHA_DEV=1 重启，或停掉它由本脚本自起');
  } catch { /* 没跑，走自起 */ }
  console.log('（spawn server 子进程：JAI_CAPTCHA_DEV=1）');
  child = spawn(process.execPath, ['index.cjs'], {
    cwd: SERVER_DIR,
    env: { ...process.env, JAI_CAPTCHA_DEV: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let errBuf = '';
  child.stderr.on('data', (d) => { errBuf += String(d); });
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    try { const c = await captcha(); if (c) return; } catch { /* 继续等 */ }
    if (child.exitCode !== null) throw new Error(`server 子进程提前退出（code=${child.exitCode}）：${errBuf.slice(-400)}`);
  }
  throw new Error('server 启动超时（15s）');
}

// ---------- 主流程 ----------
(async () => {
  cleanup();
  // 两端同名账号（密码不同 → 验证按端隔离）；用户端邮箱与中台查重测试复用
  db.saveConsoleAccount({
    id: 'u_qa_scope_c', username: SAME_NAME, email: C_MAIL,
    password_hash: auth.hashPassword(C_PW), nickname: 'QA中台账号',
    role: 'admin', status: 'active', created_at: new Date().toISOString(),
  });
  db.saveUser({
    id: 'u_qa_scope_a', username: SAME_NAME, email: A_MAIL,
    password_hash: auth.hashPassword(A_PW), nickname: 'QA用户端账号',
    role: 'user', status: 'active', created_at: new Date().toISOString(),
  });

  const origMail = db.getMailSettings();
  db.saveMailSettings({ ...origMail, mail_enabled: '0' });

  try {
    await ensureServer();

    console.log('\n① db 层：同名账号两端并存');
    const cAcc = db.findConsoleAccountByUsername(SAME_NAME);
    const aAcc = db.findUserByUsername(SAME_NAME);
    ok(!!cAcc && !!aAcc, 'console_accounts 与 users 各有一个同名账号');
    ok(!!cAcc && !!aAcc && cAcc.id !== aAcc.id, '两端账号 id 不同（互不顶号）');

    console.log('\n② 登录按端（密码各自独立）');
    const lc1 = await login('console', SAME_NAME, C_PW);
    ok(lc1.status === 200 && !!lc1.data.token, 'console scope + 中台密码 → 200');
    ok(lc1.data.token && tokenPayload(lc1.data.token).scope === 'console', 'console 登录签发的 token 带 scope=console');
    const la1 = await login('app', SAME_NAME, C_PW);
    ok(la1.status === 401, 'app scope + 中台密码 → 401（用户端表无此口令）');
    const la2 = await login('app', SAME_NAME, A_PW);
    ok(la2.status === 200 && !!la2.data.token, 'app scope + 用户端密码 → 200');
    ok(la2.data.token && tokenPayload(la2.data.token).scope === 'app', 'app 登录签发的 token 带 scope=app');
    const lc2 = await login('console', SAME_NAME, A_PW);
    ok(lc2.status === 401, 'console scope + 用户端密码 → 401');

    console.log('\n③ 只在一端存在的账号不串号');
    const co = adminApi.createConsoleAccount({ username: ONLY_NAME, email: `${ONLY_NAME}@example.com`, password: 'Only#12345', nickname: 'QA仅中台' });
    ok(co.ok, `中台可建 ${ONLY_NAME}`);
    const lo1 = await login('app', ONLY_NAME, 'Only#12345');
    ok(lo1.status === 401, 'app scope 登录仅中台存在的账号 → 401');
    const lo2 = await login('console', ONLY_NAME, 'Only#12345');
    ok(lo2.status === 200, 'console scope 登录 → 200');

    console.log('\n④ 改密按端');
    const cp = await http('POST', '/api/console/change-password', { oldPassword: C_PW, newPassword: 'Console#456' }, lc1.data.token);
    ok(cp.status === 200, 'console 改密成功（旧 token 换发新 token）');
    const la3 = await login('app', SAME_NAME, A_PW);
    ok(la3.status === 200, 'console 改密后用户端密码不受影响（原密码仍可登录）');
    const lc3 = await login('console', SAME_NAME, C_PW);
    ok(lc3.status === 401, 'console 旧密码已失效 → 401');
    const lc4 = await login('console', SAME_NAME, 'Console#456');
    ok(lc4.status === 200, 'console 新密码可用');

    console.log('\n⑤ token 用途隔离');
    const adminCall = await http('GET', '/api/admin/console-accounts', undefined, la2.data.token);
    ok(adminCall.status === 403, '用户端 token 调中台 admin 接口 → 403');

    console.log('\n⑥ 重置密码按端');
    // ⚠️ 验证码存 server 进程内存（email-code store=Map）→ 必须走 HTTP 发码（server 进程落码 + 响应回传 devCode）
    const sc1 = await http('POST', '/api/auth/email-code', { email: A_MAIL, purpose: 'reset' });
    ok(sc1.status === 200 && !!sc1.data.devCode, '用户端邮箱发 reset 码（dev 模式响应回传 devCode）');
    const rr1 = await http('POST', '/api/auth/reset-password', { email: A_MAIL, code: sc1.data.devCode, password: 'App#99999', scope: 'app' });
    ok(rr1.status === 200, 'app scope 重置用户端密码成功');
    const la4 = await login('app', SAME_NAME, 'App#99999');
    ok(la4.status === 200, '用户端新密码可用');
    const lc5 = await login('console', SAME_NAME, 'Console#456');
    ok(lc5.status === 200, '用户端重置不影响中台密码（仍可登录）');
    const sc2 = await http('POST', '/api/auth/email-code', { email: C_MAIL, purpose: 'reset' });
    ok(sc2.status === 200 && !!sc2.data.devCode, '中台邮箱发 reset 码');
    const rr2 = await http('POST', '/api/auth/reset-password', { email: C_MAIL, code: sc2.data.devCode, password: 'Console#777', scope: 'console' });
    ok(rr2.status === 200, 'console scope 重置中台密码成功');
    const lc6 = await login('console', SAME_NAME, 'Console#777');
    ok(lc6.status === 200, '中台新密码可用');
    const la5 = await login('app', SAME_NAME, 'App#99999');
    ok(la5.status === 200, '中台重置不影响用户端密码');

    console.log('\n⑦ 中台查重按端（用户端占用不阻断）');
    const dup = adminApi.createConsoleAccount({ username: DUP_NAME, email: A_MAIL, password: 'Dup#12345', nickname: 'QA查重用' });
    ok(dup.ok, '用户端已占用的邮箱 → 中台仍可建账号（旧逻辑跨表查重会 409）');

    console.log('\n⑧ 中台邮箱改绑按端');
    // requestEmailChange 内部 sendCode 为 async → 返回 Promise，必须 await（进程内同一 Map，改绑链路闭环）
    const req = await adminApi.requestEmailChange(dup.user.id, A_MAIL);
    ok(req.ok && !!req.devCode, '改绑验证码发往「用户端占用的邮箱」成功（旧逻辑 409）');
    const conf = await adminApi.confirmEmailChange(dup.user.id, A_MAIL, req.devCode);
    ok(conf.ok && conf.user && conf.user.email === A_MAIL, '确认改绑成功（中台账号与用户端账号同邮箱并存）');

    console.log('\n⑨ 旧 token（无 scope）跨表兼容');
    const legacyC = legacyToken(db.findConsoleAccountByUsername(SAME_NAME));
    ok(!tokenPayload(legacyC).scope, '构造的旧 token 无 scope 字段（模拟改造前签发）');
    const rc = auth.requireAuth({ headers: { authorization: `Bearer ${legacyC}` } });
    ok(rc.ok && rc.user.id === db.findConsoleAccountByUsername(SAME_NAME).id, '旧 token 经 findUserById 跨表解析中台账号成功');
    const legacyA = legacyToken(db.findUserByUsername(SAME_NAME));
    const ra = auth.requireAuth({ headers: { authorization: `Bearer ${legacyA}` } });
    ok(ra.ok && ra.user.id === db.findUserByUsername(SAME_NAME).id, '旧 token 经 findUserById 跨表解析用户端账号成功');
  } finally {
    // 还原邮件配置 + 清理测试账号（不留痕）
    try { db.saveMailSettings(origMail); } catch { /* 还原失败不掩盖测试结果 */ }
    cleanup();
    if (child) { try { child.kill(); } catch { /* 已退出 */ } }
  }

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n脚本异常：', e);
  process.exit(1);
});
