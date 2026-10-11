#!/usr/bin/env node
/**
 * 一次性回归验证：「加入 AI 测试组」双重安全校验（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/ai-group-verify.cjs
 *
 * 需求：**仅**「把用户端账号加入 AI 测试组（ug_ai_test）」需要同时校验
 *       图形验证码 + 邮箱验证码；**邮箱验证码发到被加入账号的邮箱**，
 *       批量时每个账号各发一封、**全部都要填且全部通过**才放行；
 *       **移出** AI 测试组、以及任何**其他分组**的调整一律不校验。
 *
 * 手法：临时端口起新代码实例 + JAI_CAPTCHA_DEV=1 拿明文图形验证码；
 *      临时清空 mail_settings（走开发模式 → 发码接口回 devCode）→ 真实走通接口；
 *      临时造 1 个中台账号 + 3 个用户端账号（其一无邮箱），测完删除（零残留），邮件配置原样还原。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const PORT = Number(process.env.VERIFY_PORT || 3201);
const API = `http://127.0.0.1:${PORT}/api`;
const AI_GROUP = 'ug_ai_test';
// 「其他分组」= 任取一个非系统、非 AI 的普通分组（不存在则回退未分组）
const OTHER_GROUP = (db.listUserGroups().find((g) => !g.system && g.id !== AI_GROUP) || {}).id || 'ug_uncategorized';
const TS = Date.now().toString(36);
const ADMIN = `t_aigrp_admin_${TS}`;
const U1 = `t_aigrp_u1_${TS}`;
const U2 = `t_aigrp_u2_${TS}`;
const U3 = `t_aigrp_u3_${TS}`;   // 无邮箱账号
const NEWU = `t_aigrp_new_${TS}`;
const PWD = 'Passw0rd123';
const mail = (n) => `${n}@test.local`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

let mailSnap = null;
function restoreMail() {
  if (!mailSnap) return;
  try { snap.restore(db.db, 'mail_settings', mailSnap); } catch { /* ignore */ }
  mailSnap = null;
}
function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  for (const name of [U1, U2, U3, NEWU]) {
    try { db.db.prepare('DELETE FROM users WHERE username = ?').run(name); } catch { /* ignore */ }
  }
  try { db.db.prepare('DELETE FROM console_accounts WHERE username = ?').run(ADMIN); } catch { /* ignore */ }
  restoreMail();
}

let TOKEN = '';
const post = async (p, body) => {
  const res = await fetch(`${API}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const freshCaptcha = async () => {
  const c = await (await fetch(`${API}/auth/captcha`)).json();
  return { id: c.id, text: c.devText };
};
const groupOf = (username) => (db.findUserByUsername(username) || {}).group_id || null;
const idOf = (username) => (db.findUserByUsername(username) || {}).id;
// ⚠️ /admin/users/:id/group 的 :id 是**用户 id**（不是 username）
const setGroup = (username, body) => post(`/admin/users/${idOf(username)}/group`, body);
const devOf = (sent, email) => ((sent || []).find((s) => String(s.email).toLowerCase() === String(email).toLowerCase()) || {}).devCode;

(async () => {
  // ---- 造临时账号 ----
  db.saveConsoleAccount({
    id: `c_aigrp_${TS}`, username: ADMIN, nickname: ADMIN, email: mail(ADMIN),
    password_hash: auth.hashPassword(PWD), status: 'active', created_at: new Date().toISOString(),
  });
  const users = [
    [`u_aigrp1_${TS}`, U1, mail(U1)],
    [`u_aigrp2_${TS}`, U2, mail(U2)],
    [`u_aigrp3_${TS}`, U3, null],       // 无邮箱
  ];
  for (const [id, name, email] of users) {
    db.saveUser({
      id, username: name, email,
      password_hash: auth.hashPassword(PWD), role: 'user', status: 'active',
      created_at: new Date().toISOString(), group_id: 'ug_uncategorized',
    });
  }

  // ---- 清空邮件配置（开发模式，发码接口回 devCode），结束还原 ----
  mailSnap = snap.snapshot(db.db, 'mail_settings');
  db.db.prepare('DELETE FROM mail_settings').run();

  // ---- 起临时服务 ----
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
  if (!up) { cleanup(); console.log(`\nAI 测试组安全验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  // ---- 登录中台账号 ----
  const cap0 = await freshCaptcha();
  const lg = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN, password: PWD, captchaId: cap0.id, captcha: cap0.text, scope: 'console' }),
  });
  const lgd = await lg.json().catch(() => ({}));
  TOKEN = lgd.token || '';
  check('中台账号登录成功', lg.status === 200 && !!TOKEN, `${lg.status} ${lgd.error}`);

  // ================= 1. 其他分组不受影响 =================
  const r1 = await setGroup(U1, { group_id: OTHER_GROUP });
  check('① 移入「其他分组」无需验证 → 200', r1.status === 200, `${r1.status} ${r1.data.error}`);
  check('① 其他分组成员已变更', groupOf(U1) === OTHER_GROUP, `实际=${groupOf(U1)}`);

  // ================= 2. 加入 AI 测试组 · 无任何验证 =================
  const r2 = await setGroup(U1, { group_id: AI_GROUP });
  check('② 无验证加入 AI 测试组 → 400（图形验证码）', r2.status === 400 && /图形验证码/.test(r2.data.error || ''),
    `${r2.status} ${r2.data.error}`);
  check('② 未通过校验时不改分组', groupOf(U1) === OTHER_GROUP, `实际=${groupOf(U1)}`);

  // ================= 3. 图形验证码错误 =================
  const cap3 = await freshCaptcha();
  const wrong = cap3.text === '000000' ? '111111' : '000000';
  const r3 = await setGroup(U1, { group_id: AI_GROUP, captchaId: cap3.id, captcha: wrong });
  check('③ 图形验证码错误 → 400', r3.status === 400 && /图形验证码/.test(r3.data.error || ''),
    `${r3.status} ${r3.data.error}`);

  // ================= 4. 图形正确但缺邮箱验证码 =================
  const cap4 = await freshCaptcha();
  const r4 = await setGroup(U1, { group_id: AI_GROUP, captchaId: cap4.id, captcha: cap4.text });
  check('④ 图形正确但缺邮箱验证码 → 400', r4.status === 400, `${r4.status} ${r4.data.error}`);

  // ================= 5. 发码（aigroup 桶，发到**被加入账号**的邮箱）=================
  const c5 = await post('/admin/ai-group/code', { user_ids: [idOf(U1)] });
  check('⑤ 发加入组验证码 → 200 + devCode', c5.status === 200 && /^\d{6}$/.test(devOf(c5.data.sent, mail(U1)) || ''),
    `${c5.status} ${JSON.stringify(c5.data)}`);
  check('⑤ 验证码发到被加入账号的邮箱', c5.data.sent?.[0]?.email === mail(U1), JSON.stringify(c5.data.sent));
  const code1 = devOf(c5.data.sent, mail(U1)) || '';

  // ================= 6. 邮箱验证码错误 =================
  const cap6 = await freshCaptcha();
  const badCode = code1 === '000000' ? '111111' : '000000';
  const r6 = await setGroup(U1, { group_id: AI_GROUP, captchaId: cap6.id, captcha: cap6.text, emailCode: badCode });
  check('⑥ 邮箱验证码错误 → 400', r6.status === 400 && /验证码/.test(r6.data.error || ''),
    `${r6.status} ${r6.data.error}`);

  // ================= 7. 双验证正确 → 加入成功 =================
  const cap7 = await freshCaptcha();
  const r7 = await setGroup(U1, { group_id: AI_GROUP, captchaId: cap7.id, captcha: cap7.text, emailCode: code1 });
  check('⑦ 图形 + 邮箱双验证正确 → 200', r7.status === 200, `${r7.status} ${r7.data.error}`);
  check('⑦ 账号已进入 AI 测试组', groupOf(U1) === AI_GROUP, `实际=${groupOf(U1)}`);

  // ================= 8. 移出 AI 测试组 · 无需验证 =================
  const r8 = await setGroup(U1, { group_id: '' });
  check('⑧ 移出 AI 测试组无需验证 → 200', r8.status === 200, `${r8.status} ${r8.data.error}`);
  check('⑧ 已移回未分组', groupOf(U1) === 'ug_uncategorized', `实际=${groupOf(U1)}`);

  // ================= 9. 批量加入 · 无验证 =================
  const id1 = idOf(U1); const id2 = idOf(U2);
  const r9 = await post('/admin/users/batch-group', { user_ids: [id1, id2], group_id: AI_GROUP });
  check('⑨ 批量加入 AI 测试组无验证 → 400', r9.status === 400, `${r9.status} ${r9.data.error}`);

  // ================= 10. 批量加入 · 每个账号各填一个、全对才放行 =================
  const c10 = await post('/admin/ai-group/code', { user_ids: [id1, id2] });
  const k1 = devOf(c10.data.sent, mail(U1)); const k2 = devOf(c10.data.sent, mail(U2));
  check('⑩ 批量发码：两个账号各一封', c10.status === 200 && c10.data.sent?.length === 2 && /^\d{6}$/.test(k1 || '') && /^\d{6}$/.test(k2 || ''),
    JSON.stringify(c10.data.sent));
  const cap10a = await freshCaptcha();
  const r10a = await post('/admin/users/batch-group', {
    user_ids: [id1, id2], group_id: AI_GROUP, captchaId: cap10a.id, captcha: cap10a.text, codes: { [id1]: k1 },
  });
  check('⑩a 只填一个账号的码 → 400', r10a.status === 400, `${r10a.status} ${r10a.data.error}`);
  const cap10b = await freshCaptcha();
  const r10b = await post('/admin/users/batch-group', {
    user_ids: [id1, id2], group_id: AI_GROUP, captchaId: cap10b.id, captcha: cap10b.text, codes: { [id1]: k1, [id2]: badCode },
  });
  check('⑩b 其中一个码错 → 400', r10b.status === 400, `${r10b.status} ${r10b.data.error}`);
  const cap10c = await freshCaptcha();
  const r10c = await post('/admin/users/batch-group', {
    user_ids: [id1, id2], group_id: AI_GROUP, captchaId: cap10c.id, captcha: cap10c.text, codes: { [id1]: k1, [id2]: k2 },
  });
  check('⑩c 全对 → 200（且 ⑩b 未把正确码烧掉）', r10c.status === 200, `${r10c.status} ${r10c.data.error}`);
  check('⑩c 两个账号都进入 AI 测试组', groupOf(U1) === AI_GROUP && groupOf(U2) === AI_GROUP,
    `${groupOf(U1)} / ${groupOf(U2)}`);

  // ================= 11. 批量移出 · 无需验证 =================
  const r11 = await post('/admin/users/batch-group', { user_ids: [id1, id2], group_id: '' });
  check('⑪ 批量移出 AI 测试组无需验证 → 200', r11.status === 200, `${r11.status} ${r11.data.error}`);

  // ================= 12. 无邮箱账号：发码被拦 =================
  const c12 = await post('/admin/ai-group/code', { user_ids: [idOf(U3)] });
  check('⑫ 无邮箱账号发码 → 400（未绑定邮箱）', c12.status === 400 && /邮箱/.test(c12.data.error || ''),
    `${c12.status} ${c12.data.error}`);

  // ================= 13. 代开账号进 AI 组 · 无验证 =================
  const r13 = await post('/admin/users', { username: NEWU, password: PWD, email: mail(NEWU), group_id: AI_GROUP });
  check('⑬ 代开账号直接进 AI 测试组无验证 → 400', r13.status === 400, `${r13.status} ${r13.data.error}`);
  check('⑬ 未创建该账号', !db.findUserByUsername(NEWU), '账号不应存在');

  // ================= 14. 代开账号进 AI 组 · 码发到新账号邮箱 + 正确 → 成功 =================
  const c14 = await post('/admin/ai-group/code', { email: mail(NEWU) });
  check('⑭ 发码到新账号邮箱 → 200 + devCode', c14.status === 200 && /^\d{6}$/.test(devOf(c14.data.sent, mail(NEWU)) || ''),
    `${c14.status} ${JSON.stringify(c14.data)}`);
  const cap14 = await freshCaptcha();
  const r14 = await post('/admin/users', {
    username: NEWU, password: PWD, email: mail(NEWU), group_id: AI_GROUP,
    captchaId: cap14.id, captcha: cap14.text, emailCode: devOf(c14.data.sent, mail(NEWU)),
  });
  check('⑭ 代开账号 · 双验证正确 → 200', r14.status === 200, `${r14.status} ${r14.data.error}`);
  check('⑭ 新账号落在 AI 测试组', groupOf(NEWU) === AI_GROUP, `实际=${groupOf(NEWU)}`);

  // ================= 15. 代开账号进其他分组 · 无需验证 =================
  const U4 = `${NEWU}_b`;
  const r15 = await post('/admin/users', { username: U4, password: PWD, email: mail(U4), group_id: OTHER_GROUP });
  check('⑮ 代开账号进其他分组无需验证 → 200', r15.status === 200, `${r15.status} ${r15.data.error}`);
  try { db.db.prepare('DELETE FROM users WHERE username = ?').run(U4); } catch { /* ignore */ }

  cleanup();
  console.log(`\nAI 测试组安全验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
