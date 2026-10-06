/** 账号逻辑分表收口后的回归验证（2026-10-05） */
const db = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs');
const admin = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/admin-api.cjs');
const ticket = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/ticket.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };

console.log('\n【语义入口正确性】');
const console_acc = db.listConsoleAccounts();
const end_users = db.listEndUsers();
ok(console_acc.every((u) => u.role === 'admin'), `listConsoleAccounts 只含中台账号（${console_acc.length} 个）`);
ok(end_users.every((u) => u.role !== 'admin'), `listEndUsers 只含用户端用户（${end_users.length} 个）`);
ok(console_acc.length + end_users.length === db.listUsers().length, '两类之和 = 全表（无遗漏）');

const adminAcc = console_acc[0];
const endUser = end_users[0];
if (adminAcc && endUser) {
  ok(!!db.findConsoleAccount(adminAcc.id), 'findConsoleAccount 能取到中台账号');
  ok(db.findConsoleAccount(endUser.id) === null, 'findConsoleAccount 取不到用户端用户（越界返回 null）');
  ok(!!db.findEndUser(endUser.id), 'findEndUser 能取到用户端用户');
  ok(db.findEndUser(adminAcc.id) === null, 'findEndUser 取不到中台账号（越界返回 null）');
}

console.log('\n【依赖这些入口的业务功能】');
ok(db.listSupportAgents(null).every((a) => !!db.findConsoleAccount(a.id)), '客服名单全部来自中台账号');
const accList = admin.listConsoleAccounts();
ok(Array.isArray(accList) && accList.every((u) => u.role === 'admin'), '中台账号管理列表正常（且不含用户端用户）');
ok(!!admin.getBrand(), '品牌读取正常（通用链路未受影响）');
ok(typeof ticket.listUnreadTickets() === 'object', '工单未读口径正常（跨两类作者解析未受影响）');
if (console_acc[0]) ok(!!db.publicUser(db.findConsoleAccount(console_acc[0].id)), 'publicUser 输出正常');

console.log('\n【跨两类通用查询仍然可用（登录/工单作者）】');
ok(!!db.findUserById(adminAcc.id), 'findUserById 能查中台账号（登录鉴权需要）');
ok(!!db.findUserById(endUser.id), 'findUserById 能查用户端用户（登录鉴权需要）');

console.log('\n' + (fail.length ? `❌ 失败 ${fail.length} 项：\n - ` + fail.join('\n - ') : '✅ 全部通过（语义隔离生效 + 业务链路无回归）'));
process.exit(fail.length ? 1 : 0);
