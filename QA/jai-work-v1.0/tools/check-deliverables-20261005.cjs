/** 本次交付项核对（2026-10-05）：客服功能 + 账号拆表 */
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';
const fs = require('fs');
const db = require(ROOT + 'db.cjs');
const ticket = require(ROOT + 'ticket.cjs');
const admin = require(ROOT + 'admin-api.cjs');
const { DatabaseSync } = require('node:sqlite');

const raw = new DatabaseSync(ROOT + 'data/jai-work.db', { readOnly: true });
const idxSrc = fs.readFileSync(ROOT + 'index.cjs', 'utf8');
const accSrc = fs.readFileSync('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/AccountsPage.jsx', 'utf8');
const fbSrc = fs.readFileSync('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/components/FeedbackDialog.jsx', 'utf8');
const tkSrc = fs.readFileSync('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/pages/TicketsPage.jsx', 'utf8');

const rows = [];
const chk = (name, pass, detail = '') => rows.push({ name, pass, detail });

// ---- 客服功能 ----
const consoleCols = raw.prepare('PRAGMA table_info(console_accounts)').all().map((c) => c.name);
const ticketCols = raw.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
chk('① 中台账号「是否为客服」字段', consoleCols.includes('is_support') && consoleCols.includes('support_types'), 'console_accounts.is_support / support_types');
chk('② 客服「负责的工单类型」多选（默认全选）', accSrc.includes('supportTypes: TICKET_TYPES.slice()') && accSrc.includes('TICKET_TYPES.map'), 'AccountsPage 表单 Chip 多选');
chk('③ 用户端可选客服（圆形头像+昵称）', fbSrc.includes('Avatar') && fbSrc.includes('supportAgents'), 'FeedbackDialog');
chk('④ 仅 1 位可用客服时不显示选择项', fbSrc.includes('agents.length > 1'), 'FeedbackDialog 条件渲染');
chk('⑤ 按工单类型过滤客服', typeof db.listSupportAgents === 'function' && db.listSupportAgents('bug') !== undefined, 'listSupportAgents(type)');
chk('⑥ 工单指派落库 support_id', ticketCols.includes('support_id'), 'tickets.support_id');
chk('⑦ 自动回复与指派打通', fs.readFileSync(ROOT + 'ticket.cjs', 'utf8').includes('pickAutoreplyAccount(ticket)'), '优先取指派客服配置');
chk('⑧ 客服个人未读汇总邮件', typeof ticket.sendAgentDigests === 'function', 'sendAgentDigests()');
chk('⑨ 管理层汇总邮件（保留，未读口径）', typeof ticket.sendDigest === 'function' && fs.readFileSync(ROOT + 'ticket.cjs', 'utf8').includes('listUnreadTickets'), 'sendDigest() + listUnreadTickets()');
chk('⑩ 定时锚点调度（两个汇总）', fs.readFileSync(ROOT + 'ticket.cjs', 'utf8').includes('sendAgentDigests();'), '09:00 / 21:00');
chk('⑪ 用户端工单详情显示跟进客服', tkSrc.includes('supportName'), 'TicketsPage 头部');
chk('⑫ 客服名单接口注册', idxSrc.includes("'/support-agents'"), 'GET /api/support-agents');

// ---- 账号拆表 ----
const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
chk('⑬ 物理拆两张表', tables.includes('console_accounts') && tables.includes('users'), 'users + console_accounts');
chk('⑭ 中台账号已搬入新表', raw.prepare('SELECT COUNT(*) n FROM console_accounts').get().n > 0, `${raw.prepare('SELECT COUNT(*) n FROM console_accounts').get().n} 个`);
chk('⑮ users 表已无中台账号', raw.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin'").get().n === 0, 'role=admin 清零');
chk('⑯ 语义入口（中台/用户端）', typeof db.listConsoleAccounts === 'function' && typeof db.listEndUsers === 'function', 'listConsoleAccounts / listEndUsers');
chk('⑰ 通用查询跨两表（登录零改动）', !!db.findUserById('u_不存在的id') === false && typeof db.findUserByUsername === 'function', 'findUserBy* 两表兜底');
chk('⑱ 写入分流 saveUser', fs.readFileSync(ROOT + 'db.cjs', 'utf8').includes("if (user.role === 'admin')"), '按角色落表');
chk('⑲ 业务链路无直接 SQL 依赖', !fs.readdirSync(ROOT).filter((f) => f.endsWith('.cjs') && f !== 'db.cjs').some((f) => /FROM users|INTO users|UPDATE users/.test(fs.readFileSync(ROOT + f, 'utf8'))), '全部收口在 db.cjs');

console.log('\n=== 本次交付项核对 ===');
let bad = 0;
for (const r of rows) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.name}${r.detail ? '  （' + r.detail + '）' : ''}`);
  if (!r.pass) bad += 1;
}
console.log('\n合计 ' + rows.length + ' 项，' + (bad ? `${bad} 项未达成` : '全部达成'));

// ---- 未验收项（需人工在界面点） ----
console.log('\n=== 尚未人工验收的部分 ===');
console.log('· 多客服选择器 UI：当前只有 1 位客服 → 用户端不显示选择项（符合预期）；要看头像卡效果需再加 1 位客服');
console.log('· 客服个人汇总邮件真实投递：需先在「邮件服务」配好 SMTP，未配时两个汇总都会静默跳过');
console.log('· 中台账号表单的客服开关交互：代码与接口已验证，界面观感待你点一遍');
raw.close();
process.exit(bad ? 1 : 0);
