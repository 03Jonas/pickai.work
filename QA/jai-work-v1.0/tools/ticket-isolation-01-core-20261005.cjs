/**
 * 工单数据隔离（2026-10-05，口径：全员只看指派给自己的）
 *  · 可见范围 = 指派给自己 或 **未指派**（历史单 / 无可用客服 → 不做黑洞，谁都能处理）
 *  · 列表 / 未读数 / 打开已读 / 改状态 / 回复：全部按当前账号过滤与校验
 *  · SSE 新工单推送：有指派 → 只推该客服；未指派 → 推全部中台账号
 */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) ticket.cjs：可见性 helper + countUnread 按账号 ==========
const tp = ROOT + 'ticket.cjs';
let t = fs.readFileSync(tp, 'utf8');
if (!t.includes('visibleToAdmin')) {
  const A = `/** 未读工单数（左侧菜单「工单管理（N）」数字提醒用） */
function countUnread() {
  const byTicket = new Map();
  for (const c of db.listAllTicketComments()) {
    if (!byTicket.has(c.ticket_id)) byTicket.set(c.ticket_id, []);
    byTicket.get(c.ticket_id).push(c);
  }
  let n = 0;
  for (const tk of db.listTickets()) {
    if (isUnreadForAdmin(tk, byTicket.get(tk.id) || [])) n++;
  }
  return n;
}`;
  if (!t.includes(A)) { console.log('A MISSING'); process.exit(1); }
  t = t.replace(A, `/**
 * 工单可见性（2026-10-05 数据隔离）：**只看得见指派给自己的**；
 * 未指派的（系统早期工单 / 提交时无可用客服）对中台全员可见 —— 否则这些单会变成谁都看不到的黑洞。
 */
function visibleToAdmin(tk, adminId) {
  if (!tk) return false;
  if (!tk.support_id) return true; // 未指派（无归属）
  return String(tk.support_id) === String(adminId);
}

/** 某中台账号可见的工单（列表 / 未读计数 / 各操作共用同一口径） */
function listTicketsForAdmin(adminId) {
  return db.listTickets().filter((tk) => visibleToAdmin(tk, adminId));
}

/** 未读工单数（左侧菜单「工单管理（N）」数字提醒；按当前账号的可见范围） */
function countUnread(adminId) {
  const byTicket = new Map();
  for (const c of db.listAllTicketComments()) {
    if (!byTicket.has(c.ticket_id)) byTicket.set(c.ticket_id, []);
    byTicket.get(c.ticket_id).push(c);
  }
  const scope = adminId ? listTicketsForAdmin(adminId) : db.listTickets();
  let n = 0;
  for (const tk of scope) {
    if (isUnreadForAdmin(tk, byTicket.get(tk.id) || [])) n++;
  }
  return n;
}`);

  // 打开即已读：加归属校验（防越权标记别人的工单）
  const B = `function markReadByAdmin(ticketId) {`;
  if (!t.includes(B)) { console.log('B MISSING'); process.exit(1); }
  t = t.replace(B, `function markReadByAdmin(ticketId, adminId) {
  const tk0 = db.getTicket(String(ticketId));
  if (tk0 && adminId && !visibleToAdmin(tk0, adminId)) {
    return { ok: false, status: 403, error: '该工单不属于你，无权操作' };
  }`);

  // SSE：新工单只推给指派客服；未指派推全员
  const C = "  try { sse.toAdmins({ type: 'ticket', action: 'created', ticketId: ticket.id }); } catch { /* 推送失败不影响提交 */ }";
  if (t.includes(C)) {
    t = t.replace(C, `  // 工单只推给被指派的客服（未指派才广播全员）——否则每个客服都会收到别人的单提醒
  try {
    if (supportId) sse.toUsers([String(supportId)], { type: 'ticket', action: 'created', ticketId: ticket.id });
    else sse.toAdmins({ type: 'ticket', action: 'created', ticketId: ticket.id });
  } catch { /* 推送失败不影响提交 */ }`);
    console.log('  ✓ SSE 新工单定向推送');
  }

  // 导出
  t = t.replace('  renderDigestByAgent, renderDigestSections,', '  renderDigestByAgent, renderDigestSections, visibleToAdmin, listTicketsForAdmin,');

  fs.writeFileSync(tp, t);
  console.log('ticket.cjs 可见性 helper + countUnread(adminId) + markRead 校验');
} else console.log('ticket.cjs 已改');
