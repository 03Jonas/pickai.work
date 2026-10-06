/** 账号物理分表回归验证（2026-10-05）：读写分流 + 语义隔离 + 跨表通用查询 */
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';
const db = require(ROOT + 'db.cjs');
const admin = require(ROOT + 'admin-api.cjs');
const ticket = require(ROOT + 'ticket.cjs');
const { DatabaseSync } = require('node:sqlite');

const raw = new DatabaseSync(ROOT + 'data/jai-work.db');
const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };
const inUsers = (id) => !!raw.prepare('SELECT 1 FROM users WHERE id = ?').get(String(id));
const inConsole = (id) => !!raw.prepare('SELECT 1 FROM console_accounts WHERE id = ?').get(String(id));

(async () => {
  console.log('\n【1】物理隔离');
  const consoles = db.listConsoleAccounts();
  const ends = db.listEndUsers();
  ok(consoles.every((u) => inConsole(u.id) && !inUsers(u.id)), `中台账号只在 console_accounts（${consoles.length} 个）`);
  ok(ends.every((u) => inUsers(u.id) && !inConsole(u.id)), `用户端用户只在 users（${ends.length} 个）`);
  ok(db.listUsers().length === consoles.length + ends.length, 'listUsers() 返回两表并集（兼容统计/首启判断）');

  console.log('\n【2】跨表通用查询（登录/工单作者依赖）');
  const c0 = consoles[0];
  const u0 = ends[0];
  ok(!!db.findUserById(c0.id) && db.findUserById(c0.id).role === 'admin', 'findUserById 能查中台账号');
  ok(!!db.findUserById(u0.id) && db.findUserById(u0.id).role !== 'admin', 'findUserById 能查用户端用户');
  ok(db.findUserByUsername(c0.username)?.id === c0.id, 'findUserByUsername 命中中台账号');
  ok(db.findUserByUsername(u0.username)?.id === u0.id, 'findUserByUsername 命中用户端用户');
  if (c0.email) ok(db.findUserByEmail(c0.email)?.id === c0.id, 'findUserByEmail 命中中台账号');
  if (u0.email) ok(db.findUserByEmail(u0.email)?.id === u0.id, 'findUserByEmail 命中用户端用户');

  console.log('\n【3】写入分流（saveUser 按角色落表）');
  const tmpConsole = { id: 'ca_vfy', username: 'ca_vfy', password_hash: 'x', nickname: '验证中台', email: 'ca_vfy@test.local', role: 'admin', status: 'active', created_at: new Date().toISOString(), is_support: 1, support_types: ['bug'], menu_permissions: null };
  db.saveUser(tmpConsole);
  ok(inConsole('ca_vfy') && !inUsers('ca_vfy'), 'saveUser(role=admin) → 只落 console_accounts');
  const tmpUser = { id: 'u_vfy_x', username: 'u_vfy_x', password_hash: 'x', nickname: '验证用户', email: 'u_vfy_x@test.local', role: 'user', status: 'active', created_at: new Date().toISOString() };
  db.saveUser(tmpUser);
  ok(inUsers('u_vfy_x') && !inConsole('u_vfy_x'), 'saveUser(role=user) → 只落 users');
  ok(db.findConsoleAccount('ca_vfy')?.nickname === '验证中台', '语义入口能读到刚写的中台账号');
  ok(db.findEndUser('u_vfy_x')?.nickname === '验证用户', '语义入口能读到刚写的用户端用户');

  console.log('\n【4】业务链路无回归');
  ok(db.listSupportAgents(null).every((a) => inConsole(a.id)), '客服名单来自 console_accounts');
  const accList = admin.listConsoleAccounts();
  ok(accList.some((x) => x.id === c0.id) && !accList.some((x) => x.id === u0.id), '中台账号管理列表：含 admin、不含用户端用户');
  ok(db.listSupportAgents('bug').some((a) => a.id === 'ca_vfy'), '按类型过滤客服正常（新账号负责 bug）');
  ok(Array.isArray(ticket.listUnreadTickets()), '工单未读（作者跨表解析）正常');
  ok(!!db.getBrandSettings(), '品牌读取正常');
  ok(Array.isArray(db.listUserGroups()) && db.listUserGroups().every((g) => typeof g.count === 'number'), '用户分组 count 正常（SQL 已去 role 条件）');

  console.log('\n【5】清理验证数据');
  raw.prepare("DELETE FROM console_accounts WHERE id = 'ca_vfy'").run();
  raw.prepare("DELETE FROM users WHERE id = 'u_vfy_x'").run();
  ok(!inConsole('ca_vfy') && !inUsers('u_vfy_x'), '验证账号已清理');

  console.log('\n' + (fail.length ? `❌ 失败 ${fail.length} 项：\n - ` + fail.join('\n - ') : '✅ 全部通过（物理分表生效 + 读写分流正确 + 业务无回归）'));
  raw.close();
  process.exit(fail.length ? 1 : 0);
})();
