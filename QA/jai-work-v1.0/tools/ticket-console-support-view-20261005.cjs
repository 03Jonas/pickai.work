/** 中台工单显示客服 + 管理层汇总按客服分组（2026-10-05 口径修正） */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) /admin/tickets 列表返回补客服 ==========
const ip = ROOT + 'index.cjs';
let s = fs.readFileSync(ip, 'utf8');
if (!s.includes('supportName: supM')) {
  const A = `      const tickets = db.listTickets().map((tk) => {
        const u = db.findUserById(tk.user_id);
        const comments = (byTicket.get(tk.id) || []).map((c) => ({ ...c, avatarUrl: avatarOf(c.author_id) }));
        return {
          ...tk,
          username: u ? (u.nickname || u.username) : null,`;
  if (!s.includes(A)) { console.log('A MISSING'); process.exit(1); }
  s = s.replace(A, `      const tickets = db.listTickets().map((tk) => {
        const u = db.findUserById(tk.user_id);
        const comments = (byTicket.get(tk.id) || []).map((c) => ({ ...c, avatarUrl: avatarOf(c.author_id) }));
        // 指派客服（用户下单时选定 / 服务端自动分配）——中台列表与详情据此显示「归谁」
        const supM = tk.support_id ? db.findConsoleAccount(String(tk.support_id)) : null;
        return {
          ...tk,
          supportName: supM ? (supM.nickname || supM.username) : null,
          supportAvatarUrl: supM ? (supM.avatar || null) : null,
          username: u ? (u.nickname || u.username) : null,`);
  fs.writeFileSync(ip, s);
  console.log('index.cjs 中台工单列表补客服');
} else console.log('index.cjs 已改');

// ========== 2) 管理层汇总邮件：按客服名字分组 ==========
const tp = ROOT + 'ticket.cjs';
let t = fs.readFileSync(tp, 'utf8');
if (!t.includes('renderDigestByAgent')) {
  const B = `/**
 * 管理层汇总（保留）：发给「工单设置」里的汇总邮箱，内容是**全部未读工单**（不限客服）。`;
  if (!t.includes(B)) { console.log('B MISSING'); process.exit(1); }
  t = t.replace(B, `/**
 * 管理层视角渲染：**按客服分组**（管理层的用途是看"每位客服手上积压多少"，按类型分看不出来）。
 * 组标题 = 客服昵称（N 个）；无客服的工单归入「未分配」组。组内明细仍标类型。
 */
function renderDigestByAgent(tickets) {
  const groups = new Map(); // support_id → { name, list }
  for (const tk of tickets) {
    const key = String(tk.support_id || '');
    if (!groups.has(key)) {
      const ag = key ? db.findConsoleAccount(key) : null;
      groups.set(key, { name: ag ? (ag.nickname || ag.username) : '未分配（无可用客服）', list: [] });
    }
    groups.get(key).list.push(tk);
  }
  // 按单量降序（积压多的排前面，管理层一眼看出谁忙）
  return [...groups.values()]
    .sort((a, b) => b.list.length - a.list.length)
    .map((g) => {
      const items = g.list.map((tk) => (
        '<li style="margin:4px 0;">' +
        \`<span style="color:#374151;">[\${typeLabel(tk.type)}]</span> \` +
        \`\${escapeHtml(tk.title || '').slice(0, 60)} \` +
        \`<span style="color:#9AA0A6;font-size:12px;">— \${escapeHtml(tk.user_label || tk.user_id || '')} · \${escapeHtml(String(tk.created_at || '').slice(0, 16).replace('T', ' '))}</span>\` +
        '</li>'
      )).join('');
      return \`<p style="margin:14px 0 6px;font-weight:700;color:#111;">客服：\${escapeHtml(g.name)}（\${g.list.length}）</p><ul style="margin:0;padding-left:20px;">\${items}</ul>\`;
    })
    .join('');
}

/**
 * 管理层汇总（保留）：发给「工单设置」里的汇总邮箱，内容是**全部未读工单**（不限客服）。`);

  // 管理层汇总改用按客服分组渲染
  const C = `  const pending = listUnreadTickets();
  if (pending.length === 0) return { ok: true, sent: 0 }; // 无未读不空发
  const zhType = (ty) => typeLabel(ty);
  const mailTpl = require('./mail-template.cjs');
  const byType = {};
  for (const t of pending) (byType[t.type] = byType[t.type] || []).push(t);
  const sections = Object.entries(byType).map(([ty, list]) => {
    const items = list.map((t) => (
      \`<li style="margin:4px 0;">\` +
      \`<span style="color:#374151;">[\${zhType(ty)}]</span> \` +
      \`\${escapeHtml(t.title || '').slice(0, 60)} \` +
      \`<span style="color:#9AA0A6;font-size:12px;">— \${escapeHtml(t.user_label || t.user_id || '')} · \${escapeHtml(String(t.created_at || '').slice(0, 16).replace('T', ' '))}</span>\` +
      \`</li>\`
    )).join('');
    return \`<p style="margin:14px 0 6px;font-weight:700;color:#111;">\${zhType(ty)}（\${list.length}）</p><ul style="margin:0;padding-left:20px;">\${items}</ul>\`;
  }).join('');`;
  if (!t.includes(C)) { console.log('C MISSING'); process.exit(1); }
  t = t.replace(C, `  const pending = listUnreadTickets();
  if (pending.length === 0) return { ok: true, sent: 0 }; // 无未读不空发
  const mailTpl = require('./mail-template.cjs');
  // 管理层按**客服**分组（不是按类型）——管理层的用途是掌握每位客服的积压
  const sections = renderDigestByAgent(pending);`);

  t = t.replace("    `<p style=\"margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;\">当前有 <b style=\"font-size:18px;color:#DC2626;\">${pending.length}</b> 个未读工单，请登录中台「工单管理」处理，明细如下：</p>` + sections;",
    "    `<p style=\"margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;\">当前有 <b style=\"font-size:18px;color:#DC2626;\">${pending.length}</b> 个未读工单（按客服分组），请登录中台「工单管理」处理，明细如下：</p>` + sections;");

  fs.writeFileSync(tp, t);
  console.log('ticket.cjs 管理层汇总改为按客服分组');
} else console.log('ticket.cjs 已改');
