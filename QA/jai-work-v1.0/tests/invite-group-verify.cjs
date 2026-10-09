#!/usr/bin/env node
/**
 * 一次性回归验证：邀请码绑定用户分组（2026-10-08）
 * 运行：node QA/jai-work-v1.0/tests/invite-group-verify.cjs
 *
 * 覆盖：
 *   1) db.createInvite 绑定 groupId → 落库 group_id
 *   2) db.consumeInvitePrecheck 带出绑定分组
 *   3) db.resolveUserGroupId 兜底（存在→原样；空 / 已删除 → 「未分组」）
 *   4) auth.registerUser：绑定组 → 用户归该组；未绑定 → 未分组；绑定组已删 → 未分组
 *   5) HTTP：POST /admin/invites 带 groupId → 列表含 group_name；非法 groupId → 400
 *
 * 手法：脚本内直调 db / auth / email-code（同进程取验证码，规避跨进程 store 隔离）
 *      ＋ 临时端口（默认 3199，与常驻 3101 隔离）起一份新代码实例测 admin 接口。
 * 收尾：按唯一 note 标记删除本次造的邀请码、删除测试用户，不污染数据。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const emailCode = require(path.join(ROOT, 'server/email-code.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3199);
const API = `http://127.0.0.1:${PORT}/api`;
const UNGROUPED = 'ug_uncategorized';
const BETA = 'ug_internal_beta';
const TAG = 'TINVGRP';
const USER_PREFIX = 't_invgrp_';
const NOTE = '__invgrp_verify__'; // 本次测试邀请码的唯一标记（清理只认它）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0; let failed = 0; let skipped = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
const skip = (name, why) => { skipped += 1; console.log(`  SKIP ${name} — ${why}`); };

let proc = null;
const createdCodes = [];
function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM invite_codes WHERE note = ?').run(NOTE); } catch { /* 忽略 */ }
  for (const c of createdCodes) { try { db.db.prepare('DELETE FROM invite_codes WHERE code = ?').run(c); } catch { /* 忽略 */ } }
  try { db.db.prepare('DELETE FROM users WHERE username LIKE ?').run(USER_PREFIX + '%'); } catch { /* 忽略 */ }
}

(async () => {
  // ---- 前置：取一个可用分组 ----
  const beta = db.findUserGroupById(BETA);
  const targetGroup = beta ? BETA : ((db.listUserGroups()[0] || {}).id || null);
  check('前置：取到可用用户分组', !!targetGroup, '库中无任何分组');
  if (!targetGroup) { cleanup(); console.log(`\n邀请码分组验证：${passed} 通过 / ${failed} 失败`); process.exit(1); }
  const targetName = (db.findUserGroupById(targetGroup) || {}).name;

  // ---- 1) createInvite 绑定分组 ----
  const c1 = TAG + 'BIND';
  db.createInvite(c1, NOTE, targetGroup);
  createdCodes.push(c1);
  const row1 = db.db.prepare('SELECT * FROM invite_codes WHERE code = ?').get(c1);
  check('createInvite 落库 group_id', !!row1 && row1.group_id === targetGroup, `实际 ${row1 && row1.group_id}`);

  // ---- 2) precheck 带出绑定分组 ----
  const pre1 = db.consumeInvitePrecheck(c1);
  check('precheck 返回绑定分组', !!pre1.ok && pre1.groupId === targetGroup, JSON.stringify(pre1));
  const c2 = TAG + 'FREE';
  db.createInvite(c2, NOTE); // 不绑定
  createdCodes.push(c2);
  const pre2 = db.consumeInvitePrecheck(c2);
  check('precheck 未绑定时 groupId 为空', !!pre2.ok && !pre2.groupId, JSON.stringify(pre2));

  // ---- 3) resolveUserGroupId 兜底 ----
  check('resolveUserGroupId：存在的组原样返回', db.resolveUserGroupId(targetGroup) === targetGroup);
  check('resolveUserGroupId：空 → 未分组', db.resolveUserGroupId('') === UNGROUPED);
  check('resolveUserGroupId：已删除的组 → 未分组', db.resolveUserGroupId('ug_does_not_exist') === UNGROUPED);

  // ---- 4) 注册全链路（直调 auth.registerUser；同进程取邮箱验证码）----
  const reg = async (inviteCode, suffix) => {
    const email = `${USER_PREFIX}${suffix}@example.com`;
    const username = `${USER_PREFIX}${suffix}`;
    const sent = await emailCode.sendCode(email, 'register');
    const code = sent.devCode || emailCode.peekCode(email, 'register');
    if (!code) return { skipped: true };
    return auth.registerUser({ username, email, code, password: 'Passw0rd123', inviteCode });
  };

  const r1 = await reg(c1, 'bind1');
  if (r1.skipped) skip('注册：绑定组 → 用户归该组', '拿不到邮箱验证码（可能已配真实 SMTP）');
  else check('注册：绑定组 → 用户归该组', !!r1.ok && r1.user && r1.user.group_id === targetGroup, `实际 ${r1.user && r1.user.group_id}`);

  const r2 = await reg(c2, 'free1');
  if (r2.skipped) skip('注册：未绑定 → 归「未分组」', '拿不到邮箱验证码');
  else check('注册：未绑定 → 归「未分组」', !!r2.ok && r2.user && r2.user.group_id === UNGROUPED, `实际 ${r2.user && r2.user.group_id}`);

  // 绑定「已删除的组」：直调 db 造（绕过接口校验），注册时应兜底到未分组
  const c3 = TAG + 'GONE';
  db.createInvite(c3, NOTE, 'ug_deleted_xyz');
  createdCodes.push(c3);
  const r3 = await reg(c3, 'gone1');
  if (r3.skipped) skip('注册：绑定组已删 → 归「未分组」', '拿不到邮箱验证码');
  else check('注册：绑定组已删 → 归「未分组」', !!r3.ok && r3.user && r3.user.group_id === UNGROUPED, `实际 ${r3.user && r3.user.group_id}`);

  // ---- 5) HTTP：admin 接口（临时端口起新代码实例）----
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_DEMO_DELAY: '0', JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);

  const adminUser = db.listConsoleAccounts()[0];
  if (!up || !adminUser) {
    skip('HTTP：admin 邀请码接口', !up ? '临时服务未就绪' : '无中台账号');
  } else {
    const token = auth.createToken(adminUser);
    const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const post = (body) => fetch(`${API}/admin/invites`, { method: 'POST', headers: H, body: JSON.stringify(body) });

    const res1 = await post({ count: 1, note: NOTE, groupId: targetGroup });
    const d1 = await res1.json().catch(() => ({}));
    check('HTTP：生成绑定分组的邀请码', res1.status === 200 && !!d1.ok && d1.invites?.[0]?.group_id === targetGroup,
      `状态 ${res1.status} ${JSON.stringify(d1).slice(0, 120)}`);
    const codeNew = d1.invites?.[0]?.code;
    if (codeNew) createdCodes.push(codeNew);

    const list = await (await fetch(`${API}/admin/invites`, { headers: H })).json().catch(() => ({}));
    const found = (list.invites || []).find((x) => x.code === codeNew);
    check('HTTP：列表返回绑定分组名', !!found && found.group_name === targetName, `实际 ${found && found.group_name}`);

    const res2 = await post({ count: 1, note: NOTE, groupId: 'ug_not_exist' });
    check('HTTP：绑定不存在的分组 → 400', res2.status === 400, `状态 ${res2.status}`);

    const res3 = await post({ count: 1, note: NOTE }); // 不传 groupId = 不绑定
    const d3 = await res3.json().catch(() => ({}));
    check('HTTP：不传 groupId 生成成功且未绑定', res3.status === 200 && d3.invites?.[0]?.group_id === null,
      `状态 ${res3.status} group_id=${d3.invites?.[0]?.group_id}`);
    if (d3.invites?.[0]?.code) createdCodes.push(d3.invites[0].code);
  }

  cleanup();
  console.log(`\n邀请码分组验证：${passed} 通过 / ${failed} 失败${skipped ? ` / ${skipped} 跳过` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('验证异常：', e);
  cleanup();
  process.exit(1);
});
