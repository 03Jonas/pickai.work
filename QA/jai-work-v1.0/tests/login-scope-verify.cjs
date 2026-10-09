#!/usr/bin/env node
/**
 * 一次性回归验证：登录端隔离（2026-10-09）
 * 运行：node QA/jai-work-v1.0/tests/login-scope-verify.cjs
 *
 * 背景：中台账号（console_accounts）与用户端用户（users）**物理分表**，但登录入口两端共用 /auth/login，
 *      原先不按端限制 → 用户端账号能登进中台（拿到 token 后调 /admin/* 全 403，表现为「能进但满屏报错」）。
 * 修复：登录请求体带 scope（'console' | 'app'），服务端按端校验；缺省按 app（用户端是默认入口）。
 *
 * 手法：临时端口起新代码实例 + JAI_CAPTCHA_DEV=1 拿明文图形验证码 → 真实走通登录接口；
 *      临时造一个用户端账号 + 一个中台账号，测完删除（零残留）。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3199);
const API = `http://127.0.0.1:${PORT}/api`;
const U = 't_scopetest_app';       // 临时用户端账号
const C = 't_scopetest_console';   // 临时中台账号
const PWD = 'Passw0rd123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM users WHERE username = ?').run(U); } catch { /* 忽略 */ }
  try { db.db.prepare('DELETE FROM console_accounts WHERE username = ?').run(C); } catch { /* 忽略 */ }
}

(async () => {
  // ---- 造两个临时账号（密码已知）----
  db.saveUser({
    id: 'u_scopetest', username: U, email: `${U}@example.com`,
    password_hash: auth.hashPassword(PWD), role: 'user', status: 'active',
    created_at: new Date().toISOString(),
  });
  db.saveConsoleAccount({
    id: 'c_scopetest', username: C, nickname: C, email: `${C}@example.com`,
    password_hash: auth.hashPassword(PWD), status: 'active',
    created_at: new Date().toISOString(),
  });

  // ---- 起临时服务（CAPTCHA dev 模式，可拿明文验证码）----
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_CAPTCHA_DEV: '1', JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { cleanup(); console.log(`\n登录端隔离验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  const loginAs = async (username, scope) => {
    const cap = await (await fetch(`${API}/auth/captcha`)).json();
    const body = { username, password: PWD, captchaId: cap.id, captcha: cap.devText };
    if (scope !== undefined) body.scope = scope;
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 1) 用户端账号登中台 → 403（本次 BUG 的核心）
  const r1 = await loginAs(U, 'console');
  check('用户端账号登中台 → 403「不是中台账号」', r1.status === 403 && /不是中台账号/.test(r1.data.error || ''),
    `${r1.status} ${r1.data.error}`);

  // 2) 中台账号登用户端 → 403
  const r2 = await loginAs(C, 'app');
  check('中台账号登用户端 → 403「是中台账号」', r2.status === 403 && /中台账号/.test(r2.data.error || ''),
    `${r2.status} ${r2.data.error}`);

  // 3) 用户端账号登用户端 → 200（正常路径未被误伤）
  const r3 = await loginAs(U, 'app');
  check('用户端账号登用户端 → 200', r3.status === 200 && !!r3.data.token, `${r3.status} ${r3.data.error}`);

  // 4) 中台账号登中台 → 200
  const r4 = await loginAs(C, 'console');
  check('中台账号登中台 → 200', r4.status === 200 && !!r4.data.token, `${r4.status} ${r4.data.error}`);

  // 5) 缺省 scope（旧客户端）→ 按 app 处理：中台账号仍被拦
  const r5 = await loginAs(C, undefined);
  check('缺省 scope 时中台账号被拦（按 app 兜底）', r5.status === 403, `${r5.status} ${r5.data.error}`);

  cleanup();
  console.log(`\n登录端隔离验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
