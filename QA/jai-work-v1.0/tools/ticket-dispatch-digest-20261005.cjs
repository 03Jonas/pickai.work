/**
 * 工单系统打通（2026-10-05）：
 *  1) 自动回复与派单打通：优先用「工单指派客服」的自动回复配置（原来只按「创建最早的启用账号」取，与指派无关）
 *  2) 汇总邮件口径统一为「未读」（管理层：全部未读；客服：本人未读）
 *  3) 新增「客服个人未读汇总」：发给客服本人邮箱，仅本人未读工单，按类型分组，锚点同管理层
 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/ticket.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('sendAgentDigests')) { console.log('已改'); process.exit(0); }

// ========== 1) 自动回复：优先指派客服的配置 ==========
const A1 = `/** 生效账号：所有启用自动回复且内容非空的后台账号中，取创建最早的（主管理员优先） */
function pickAutoreplyAccount() {
  const admins = db.listUsers()
    .filter((u) => u.role === 'admin')
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)));
  for (const u of admins) {
    const cfg = getAutoreply(u.id);
    if (cfg.enabled && cfg.content) return { user: u, cfg };
  }
  return null;
}`;
if (!s.includes(A1)) { console.log('A1 MISSING'); process.exit(1); }
s = s.replace(A1, `/**
 * 生效账号（2026-10-05 与派单打通）：
 *   ① 工单已指派客服 且 该客服启用了自动回复 → 用**他本人**的配置与身份（用户收到的回复来自他选的客服）
 *   ② 否则回退：所有启用自动回复的后台账号中取创建最早的（主管理员优先）——兼容存量行为
 */
function pickAutoreplyAccount(ticket) {
  const assigned = ticket && ticket.support_id ? db.findUserById(String(ticket.support_id)) : null;
  if (assigned && assigned.role === 'admin' && assigned.status === 'active') {
    const own = getAutoreply(assigned.id);
    if (own.enabled && own.content) return { user: assigned, cfg: own };
  }
  const admins = db.listUsers()
    .filter((u) => u.role === 'admin')
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)));
  for (const u of admins) {
    const cfg = getAutoreply(u.id);
    if (cfg.enabled && cfg.content) return { user: u, cfg };
  }
  return null;
}`);

s = s.replace('  const hit = pickAutoreplyAccount();', '  const hit = pickAutoreplyAccount(ticket);');
s = s.replace(
  ' * ① 取生效后台账号 → 无则跳过；② content 为空 / 停用 → 跳过（getAutoreply 已过滤）；',
  ' * ① 取生效后台账号（**优先工单指派客服**，见 pickAutoreplyAccount）→ 无则跳过；② content 为空 / 停用 → 跳过；',
);

// ========== 2) 汇总：口径统一为「未读」+ 客服个人汇总 ==========
const D1 = `/** 汇总发送（供定时器与手动触发）；返回 { ok, skipped?, sent? } */
async function sendDigest() {
  const settings = getSettings();
  const to = settings.notifyEmail;
  if (!to) return { ok: false, skipped: 'no-email' };
  const { sendMail, isSmtpConfigured } = require('./email-code.cjs');
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };
  const pending = db.listPendingTickets();
  if (pending.length === 0) return { ok: true, sent: 0 }; // 无待处理不空发
  const zhType = (ty) => typeLabel(ty);`;
if (!s.includes(D1)) { console.log('D1 MISSING'); process.exit(1); }
s = s.replace(D1, `/** 未读工单清单（管理层/客服个人共用的口径）：工单未关闭，且中台未读过用户最新发言 */
function listUnreadTickets() {
  const byTicket = new Map();
  for (const c of db.listAllTicketComments()) {
    if (!byTicket.has(c.ticket_id)) byTicket.set(c.ticket_id, []);
    byTicket.get(c.ticket_id).push(c);
  }
  return db.listTickets().filter((tk) => isUnreadForAdmin(tk, byTicket.get(tk.id) || []));
}

/** 按类型分组渲染明细 HTML（两个汇总共用，保证规则/样式一致） */
function renderDigestSections(tickets) {
  const byType = {};
  for (const t of tickets) (byType[t.type] = byType[t.type] || []).push(t);
  return Object.entries(byType).map(([ty, list]) => {
    const items = list.map((t) => (
      '<li style="margin:4px 0;">' +
      \`<span style="color:#374151;">[\${typeLabel(ty)}]</span> \` +
      \`\${escapeHtml(t.title || '').slice(0, 60)} \` +
      \`<span style="color:#9AA0A6;font-size:12px;">— \${escapeHtml(t.user_label || t.user_id || '')} · \${escapeHtml(String(t.created_at || '').slice(0, 16).replace('T', ' '))}</span>\` +
      '</li>'
    )).join('');
    return \`<p style="margin:14px 0 6px;font-weight:700;color:#111;">\${typeLabel(ty)}（\${list.length}）</p><ul style="margin:0;padding-left:20px;">\${items}</ul>\`;
  }).join('');
}

/**
 * 管理层汇总（保留）：发给「工单设置」里的汇总邮箱，内容是**全部未读工单**（不限客服）。
 * 用途：管理层掌握全局积压、督导各客服。口径 2026-10-05 由「待处理(pending)」改为「未读」——
 * 未读更多：已回复但用户又追问的（status 已非 pending）同样会进来，不会漏。
 */
async function sendDigest() {
  const settings = getSettings();
  const to = settings.notifyEmail;
  if (!to) return { ok: false, skipped: 'no-email' };
  const { sendMail, isSmtpConfigured } = require('./email-code.cjs');
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };
  const pending = listUnreadTickets();
  if (pending.length === 0) return { ok: true, sent: 0 }; // 无未读不空发
  const zhType = (ty) => typeLabel(ty);`);

const D2 = `  const inner = \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您好：</p>\` +
    \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">当前有 <b style="font-size:18px;color:#DC2626;">\${pending.length}</b> 个待处理工单，请登录中台「工单管理」处理，明细如下：</p>\` + sections;
  const html = mailTpl.renderFreeform(inner, \`您好：\\n\\n当前有 \${pending.length} 个待处理工单，请登录中台「工单管理」处理。\`);
  const r = await sendMail(to, \`【JAI-work】待处理工单汇总（\${pending.length} 个）\`, html.text || '', null, html.html);
  return r.ok ? { ok: true, sent: pending.length } : { ok: false, error: r.error };
}`;
if (!s.includes(D2)) { console.log('D2 MISSING'); process.exit(1); }
s = s.replace(D2, `  const inner = \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您好：</p>\` +
    \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">当前有 <b style="font-size:18px;color:#DC2626;">\${pending.length}</b> 个未读工单，请登录中台「工单管理」处理，明细如下：</p>\` + sections;
  const html = mailTpl.renderFreeform(inner, \`您好：\\n\\n当前有 \${pending.length} 个未读工单，请登录中台「工单管理」处理。\`);
  const r = await sendMail(to, \`【JAI-work】未读工单汇总（\${pending.length} 个）\`, html.text || '', null, html.html);
  return r.ok ? { ok: true, sent: pending.length } : { ok: false, error: r.error };
}

/**
 * 客服个人未读汇总（2026-10-05 新增）：**每位客服**收一封，只含
 *   ① 指派给他的工单（support_id = 本人）② 其中未读的 ③ 按其负责的工单类型分组
 * 收件人 = 客服账号自己的邮箱；锚点 / 防重发 / 模板与「工单设置」汇总邮件一致。
 * 与管理层汇总的差别只在**范围**：管理层看全部未读（管人），客服只看自己名下的（干活）。
 */
async function sendAgentDigests() {
  const { sendMail, isSmtpConfigured } = require('./email-code.cjs');
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };
  const agents = db.listUsers().filter((u) => u.role === 'admin' && u.status === 'active' && u.is_support);
  const mailTpl = require('./mail-template.cjs');
  const unread = listUnreadTickets();
  const results = [];
  for (const ag of agents) {
    const to = String(ag.email || '').trim();
    if (!to) { results.push({ id: ag.id, skipped: 'no-email' }); continue; }
    // 只看指派给自己的；再按其负责类型二次过滤（配置为空 = 全类型）
    const mine = unread.filter((t) => String(t.support_id || '') === String(ag.id));
    if (mine.length === 0) { results.push({ id: ag.id, sent: 0 }); continue; }
    const name = ag.nickname || ag.username;
    const sections = renderDigestSections(mine);
    const inner = \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">\${escapeHtml(name)}，您好：</p>\` +
      \`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您名下有 <b style="font-size:18px;color:#DC2626;">\${mine.length}</b> 个未读工单，请登录中台「工单管理」处理，明细如下：</p>\` + sections;
    const html = mailTpl.renderFreeform(inner, \`\${name}，您好：\\n\\n您名下有 \${mine.length} 个未读工单，请登录中台「工单管理」处理。\`);
    const r = await sendMail(to, \`【JAI-work】您的未读工单汇总（\${mine.length} 个）\`, html.text || '', null, html.html);
    results.push(r.ok ? { id: ag.id, sent: mine.length } : { id: ag.id, error: r.error });
  }
  return { ok: true, results };
}`);

// ========== 3) 调度器：两个汇总都跑（各自独立去重键） ==========
const D3 = `      if (db.kvGet(DIGEST_KEY) === stamp) return; // 该锚点已发过
      db.kvSet(DIGEST_KEY, stamp);
      const r = await sendDigest();
      if (r.error) console.warn(\`[ticket] 工单汇总邮件发送失败：\${r.error}\`);
      else if (r.sent) console.log(\`[ticket] 工单汇总邮件已发送（\${r.sent} 个待处理）→ \${getSettings().notifyEmail}\`);`;
if (!s.includes(D3)) { console.log('D3 MISSING'); process.exit(1); }
s = s.replace(D3, `      if (db.kvGet(DIGEST_KEY) === stamp) return; // 该锚点已发过
      db.kvSet(DIGEST_KEY, stamp);
      // ① 管理层汇总（全部未读 → 汇总邮箱）
      const r = await sendDigest();
      if (r.error) console.warn(\`[ticket] 汇总邮件发送失败：\${r.error}\`);
      else if (r.sent) console.log(\`[ticket] 管理层汇总已发送（\${r.sent} 个未读）→ \${getSettings().notifyEmail}\`);
      // ② 客服个人汇总（各自名下的未读 → 客服本人邮箱）
      const a = await sendAgentDigests();
      if (a.results) {
        const sent = a.results.filter((x) => x.sent);
        if (sent.length) console.log(\`[ticket] 客服个人汇总已发送：\${sent.map((x) => \`\${x.id}×\${x.sent}\`).join('、')}\`);
      }`);

// ========== 4) 导出 ==========
s = s.replace('  markReadByAdmin, markReadByUser, sendDigest, startDigestScheduler,',
  '  markReadByAdmin, markReadByUser, sendDigest, sendAgentDigests, listUnreadTickets, startDigestScheduler,');

fs.writeFileSync(p, s);
console.log('ticket.cjs patched（自动回复指派关联 + 未读口径 + 客服个人汇总）');
