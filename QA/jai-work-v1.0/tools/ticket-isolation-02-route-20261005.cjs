/** 工单数据隔离 02：路由层按账号过滤与校验 + 中台页面提示（2026-10-05） */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';
const ip = ROOT + 'index.cjs';
let s = fs.readFileSync(ip, 'utf8');
if (s.includes('listTicketsForAdmin')) { console.log('路由已改'); } else {
  // 1) 列表：只下发当前账号可见的工单
  const A = `      const tickets = db.listTickets().map((tk) => {`;
  if (!s.includes(A)) { console.log('A MISSING'); process.exit(1); }
  s = s.replace(A, `      // 数据隔离（2026-10-05）：只下发**指派给当前账号**的工单（未指派的例外——防无客服时的黑洞）
      const tickets = ticket.listTicketsForAdmin(a.user.id).map((tk) => {`);

  // 2) 未读数徽章：按当前账号可见范围
  const B = `      return sendJson(res, { ok: true, count: ticket.countUnread() }); // 未读工单数（2026-10-04 起）`;
  if (!s.includes(B)) { console.log('B MISSING'); process.exit(1); }
  s = s.replace(B, `      // 未读数同样按可见范围（只看指派给自己的）——否则徽章数字与列表内容对不上
      return sendJson(res, { ok: true, count: ticket.countUnread(a.user.id) });`);

  // 3) 打开已读：透传账号做归属校验
  s = s.replace('      const r = ticket.markReadByAdmin(decodeURIComponent(adminTicketReadM[1]));',
    '      const r = ticket.markReadByAdmin(decodeURIComponent(adminTicketReadM[1]), a.user.id);');

  // 4) 改状态 / 回复：先校验归属
  const C = `      const r = ticket.updateTicketStatus(a.user, decodeURIComponent(ticketStatusM[1]), body);`;
  if (!s.includes(C)) { console.log('C MISSING'); process.exit(1); }
  s = s.replace(C, `      const tkS = db.getTicket(decodeURIComponent(ticketStatusM[1]));
      if (!tkS) return sendJson(res, { error: '工单不存在' }, 404);
      if (!ticket.visibleToAdmin(tkS, a.user.id)) return sendJson(res, { error: '该工单不属于你，无权操作' }, 403);
      const r = ticket.updateTicketStatus(a.user, decodeURIComponent(ticketStatusM[1]), body);`);

  const D = `      const r = ticket.addComment(a.user, decodeURIComponent(adminTicketCommentM[1]), body, true);`;
  if (!s.includes(D)) { console.log('D MISSING'); process.exit(1); }
  s = s.replace(D, `      const tkC = db.getTicket(decodeURIComponent(adminTicketCommentM[1]));
      if (!tkC) return sendJson(res, { error: '工单不存在' }, 404);
      if (!ticket.visibleToAdmin(tkC, a.user.id)) return sendJson(res, { error: '该工单不属于你，无权操作' }, 403);
      const r = ticket.addComment(a.user, decodeURIComponent(adminTicketCommentM[1]), body, true);`);

  fs.writeFileSync(ip, s);
  console.log('index.cjs 路由隔离完成（列表 / 未读 / 已读 / 改状态 / 回复）');
}

// 5) 中台页面提示：仅显示指派给我的工单
const PP = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/TicketsPage.jsx';
let p = fs.readFileSync(PP, 'utf8');
if (!p.includes('tk_scope_hint')) {
  const E = `          <FilterChips`;
  if (!p.includes(E)) { console.log('E MISSING'); process.exit(1); }
  p = p.replace(E, `          {/* 数据隔离提示：客服只看得到指派给自己的工单 */}
          <Alert severity="info" sx={{ py: 0.25, mb: 1.5, flexShrink: 0 }}>{t('tk_scope_hint')}</Alert>
          <FilterChips`, 1);
  fs.writeFileSync(PP, p);
  console.log('中台工单页加可见范围提示');
}

// 6) 五语文案
const C2 = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';
const SETS = {
  'zh.js': ["  tk_scope_hint: '这里只显示**指派给你**的工单；全局积压请查看汇总邮件。',"],
  'en.js': ["  tk_scope_hint: 'Only tickets assigned to you are shown here; check the digest email for the global picture.',"],
  'th.js': ["  tk_scope_hint: 'ที่นี่แสดงเฉพาะตั๋วที่มอบหมายให้คุณ ภาพรวมทั้งหมดดูจากอีเมลสรุป',"],
  'ms.js': ["  tk_scope_hint: 'Di sini hanya tiket yang ditetapkan kepada anda; gambaran keseluruhan lihat e-mel ringkasan.',"],
  'fr.js': ["  tk_scope_hint: 'Seuls les tickets qui vous sont attribués apparaissent ici ; la vue globale est dans l\\'e-mail récapitulatif.',"],
};
for (const [f, lines] of Object.entries(SETS)) {
  const fp = C2 + f;
  let x = fs.readFileSync(fp, 'utf8');
  if (x.includes('tk_scope_hint')) { console.log('skip ' + f); continue; }
  const m = x.match(/^(\s*)tk_agent_hint:.*$/m);
  if (!m) { console.log('anchor missing ' + f); continue; }
  x = x.replace(m[0], m[0] + '\n' + lines.join('\n'));
  fs.writeFileSync(fp, x);
  console.log('i18n ' + f);
}
