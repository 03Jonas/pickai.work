/** 账号逻辑分表：db 层语义入口 + 调用点收口（2026-10-05） */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) db.cjs：新增两个语义入口 + 通用函数注释 ==========
const dbp = ROOT + 'db.cjs';
let d = fs.readFileSync(dbp, 'utf8');
if (d.includes('listConsoleAccounts')) { console.log('db 已改'); } else {
  const A = `function listUsers() {
  return allUsers.all().map(decUser);
}`;
  if (!d.includes(A)) { console.log('A MISSING'); process.exit(1); }
  d = d.replace(A, `/**
 * ⚠️ 通用用户查询（**跨两类账号**）：登录鉴权、工单评论作者、按 id 反查等场景用。
 * 业务侧要"取哪一类账号"请用下面的语义入口（listConsoleAccounts / listEndUsers），
 * 不要在业务代码里手写 role 过滤 —— 散落各处必然漏，这是 2026-10-05 收口的动因。
 */
function listUsers() {
  return allUsers.all().map(decUser);
}

// ---- 账号逻辑分表 · 语义入口（2026-10-05）----
// 中台账号与用户端用户职责完全不同：前者面向运营/客服（菜单权限、是否客服、负责工单类型、
// 自动回复、汇总邮件收件人），后者是业务使用者（BYOK、所属分组、上传配额、工单提交者）。
// 物理上仍是同一张 users 表（role 区分）—— 登录/验证码/改密等共用链路零改动；
// 但**上层只认这两个入口**，语义上等价于两张表。将来若要拆物理表（分库/独立演进），
// 只需把这两个入口的实现换成另一张表，业务代码一行不用动。
/** 中台账号（role=admin）：账号管理 / 客服名单 / 自动回复 / 汇总收件人的**唯一取数入口** */
function listConsoleAccounts() {
  return allUsers.all().map(decUser).filter((u) => u.role === 'admin');
}
function findConsoleAccount(id) {
  const u = decUser(getUserById.get(String(id)) || null);
  return u && u.role === 'admin' ? u : null;
}
/** 用户端用户（role≠admin）：公告受众 / 用户分组 / 用户管理列表的**唯一取数入口** */
function listEndUsers() {
  return allUsers.all().map(decUser).filter((u) => u.role !== 'admin');
}
function findEndUser(id) {
  const u = decUser(getUserById.get(String(id)) || null);
  return u && u.role !== 'admin' ? u : null;
}`);

  // 客服名单内部改用语义入口
  d = d.replace(`function listSupportAgents(type) {
  return allUsers.all()
    .map(decUser)
    .filter((u) => u.role === 'admin' && u.status === 'active' && u.is_support)`,
  `function listSupportAgents(type) {
  return listConsoleAccounts()
    .filter((u) => u.status === 'active' && u.is_support)`);

  // 导出
  d = d.replace('  listSupportAgents, parseSupportTypes,', '  listConsoleAccounts, findConsoleAccount, listEndUsers, findEndUser,\n  listSupportAgents, parseSupportTypes,');

  fs.writeFileSync(dbp, d);
  console.log('db.cjs 语义入口已加');
}

// ========== 2) 调用点收口（只改语义明确的；跨两类场景保留通用查询） ==========
const REPLACE = [
  // ---- 中台账号 ----
  ['admin-api.cjs', "return db.listUsers().filter((u) => u.role === 'admin').map(db.publicUser);",
    'return db.listConsoleAccounts().map(db.publicUser);'],
  ['admin-api.cjs', `  const target = db.findUserById(String(id));
  if (!target || target.role !== 'admin') return { ok: false, status: 404, error: '中台账号不存在' };`,
    `  const target = db.findConsoleAccount(String(id));
  if (!target) return { ok: false, status: 404, error: '中台账号不存在' };`],
  ['admin-api.cjs', '  return { ok: true, user: db.publicUser(db.findUserById(String(id))) };',
    '  return { ok: true, user: db.publicUser(db.findConsoleAccount(String(id))) };'],
  ['admin-api.cjs', '  return { ok: true, user: db.publicUser(db.findUserByUsername(username)) };',
    '  return { ok: true, user: db.publicUser(db.findConsoleAccount(db.findUserByUsername(username).id)) };'],
  // 改绑邮箱（账号管理，作用对象是中台账号）
  ['admin-api.cjs', `function requestEmailChange(targetUserId, rawEmail) {
  const target = db.findUserById(String(targetUserId || ''));`,
    `function requestEmailChange(targetUserId, rawEmail) {
  const target = db.findConsoleAccount(String(targetUserId || ''));`],
  ['admin-api.cjs', `function confirmEmailChange(targetUserId, rawEmail, rawCode) {
  const target = db.findUserById(String(targetUserId || ''));`,
    `function confirmEmailChange(targetUserId, rawEmail, rawCode) {
  const target = db.findConsoleAccount(String(targetUserId || ''));`],
  ['admin-api.cjs', '  return { ok: true, user: db.publicUser(db.findUserById(target.id)) };',
    '  return { ok: true, user: db.publicUser(db.findConsoleAccount(target.id)) };'],
  ['sse.cjs', "  const ids = db.listUsers().filter((u) => u.role === 'admin').map((u) => u.id);",
    '  const ids = db.listConsoleAccounts().map((u) => u.id);'],
  ['ticket.cjs', `  const assigned = ticket && ticket.support_id ? db.findUserById(String(ticket.support_id)) : null;
  if (assigned && assigned.role === 'admin' && assigned.status === 'active') {`,
    `  const assigned = ticket && ticket.support_id ? db.findConsoleAccount(String(ticket.support_id)) : null;
  if (assigned && assigned.status === 'active') {`],
  ['ticket.cjs', `  const admins = db.listUsers()
    .filter((u) => u.role === 'admin')
    .sort(`,
    `  const admins = db.listConsoleAccounts()
    .sort(`],
  ['ticket.cjs', "  const agents = db.listUsers().filter((u) => u.role === 'admin' && u.status === 'active' && u.is_support);",
    "  const agents = db.listConsoleAccounts().filter((u) => u.status === 'active' && u.is_support);"],
  // ---- 用户端用户 ----
  ['admin-b.cjs', "  const users = db.listUsers().filter((u) => u.role !== 'admin');",
    '  const users = db.listEndUsers();'],
  ['admin-b.cjs', '    const usedEmail = r.used_by ? (db.findUserByUsername(r.used_by)?.email || null) : null;',
    '    const usedEmail = r.used_by ? (db.findEndUser(db.findUserByUsername(r.used_by)?.id)?.email || null) : null;'],
  ['announce.cjs', "  const users = db.listUsers().filter((u) => u.role !== 'admin'); // 公告面向用户端",
    '  const users = db.listEndUsers(); // 公告面向用户端'],
  ['index.cjs', "      return sendJson(res, { ok: true, users: db.listUsers().filter((u) => u.role !== 'admin').map(db.publicUser) });",
    '      return sendJson(res, { ok: true, users: db.listEndUsers().map(db.publicUser) });'],
  ['index.cjs', `      for (const id of ids.slice(0, 500)) {
        const target = db.findUserById(id);
        if (!target || target.role === 'admin') continue; // 中台账号跳过`,
    `      for (const id of ids.slice(0, 500)) {
        const target = db.findEndUser(id); // 用户端用户入口（中台账号天然取不到 → 自动跳过）`],
  ['index.cjs', `      const target = db.findUserById(userToggle[1]);`,
    `      const target = db.findEndUser(userToggle[1]);`],
  ['index.cjs', `      const target = db.findUserById(userGroupSet[1]);`,
    `      const target = db.findEndUser(userGroupSet[1]);`],
  ['index.cjs', `      const target = db.findUserById(userReset[1]);`,
    `      const target = db.findEndUser(userReset[1]);`],
];

for (const [file, from, to] of REPLACE) {
  const fp = ROOT + file;
  let s = fs.readFileSync(fp, 'utf8');
  if (!s.includes(from)) { console.log('  ⚠️ 未匹配：' + file + ' ← ' + from.split('\n')[0].slice(0, 60)); continue; }
  s = s.replace(from, to);
  fs.writeFileSync(fp, s);
  console.log('  ✓ ' + file + ' ← ' + from.split('\n')[0].trim().slice(0, 56));
}
console.log('调用点收口完成');
