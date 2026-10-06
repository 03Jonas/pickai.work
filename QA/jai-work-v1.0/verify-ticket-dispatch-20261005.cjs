/** 工单指派/分类/自动回复/汇总 打通验证（2026-10-05）——造数据 → 断言 → 清理 */
const db = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs');
const ticket = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/ticket.cjs');

const A_ID = 'u_vfy_a';
const B_ID = 'u_vfy_b';
const nowIso = new Date().toISOString();

const fail = [];
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail.push(msg); };

(async () => {
  // ---- 准备：两位客服，各自不同自动回复 ----
  for (const [id, name, email] of [[A_ID, '验证客服A', 'a@test.local'], [B_ID, '验证客服B', 'b@test.local']]) {
    db.saveUser({ id, username: id, password_hash: 'x', nickname: name, email, role: 'admin', status: 'active', created_at: nowIso, is_support: 1 });
  }
  db.kvSet(`ticket_autoreply:${A_ID}`, JSON.stringify({ enabled: true, mode: 'always', content: '【客服A自动回复】已收到，我来看。' }));
  db.kvSet(`ticket_autoreply:${B_ID}`, JSON.stringify({ enabled: true, mode: 'always', content: '【客服B自动回复】'.padEnd(12, 'x') }));

  const submitter = db.findUserByUsername('admin');
  let t1; let t2;

  try {
    // ---- 1) 指派 + 自动回复关联：工单指定客服A → 自动回复应是 A 的内容 ----
    console.log('\n【1】指派客服后的自动回复归属');
    const r1 = ticket.submitTicket(submitter, { type: 'bug', content: '验证：指派给客服A', supportId: A_ID });
    t1 = r1.ticket;
    await new Promise((r) => setTimeout(r, 400)); // 等 setImmediate 自动回复落库
    const comments = db.listTicketComments(t1.id);
    const auto = comments.find((c) => c.author_role === 'admin');
    ok(!!auto, '自动回复已生成');
    ok(auto && String(auto.content).includes('客服A'), '自动回复用的是**指派客服A**的配置（而非最早账号）');
    ok(auto && auto.author_id === A_ID, '自动回复身份 = 客服A');

    // ---- 2) 未读口径：新工单（用户发言 + 中台未读）应为未读 ----
    console.log('\n【2】未读口径');
    const unread = ticket.listUnreadTickets();
    ok(unread.some((t) => t.id === t1.id), '新提交工单计入未读');
    ok(!unread.some((t) => t.status === 'closed'), '已关闭工单不计入未读');

    // ---- 3) 客服个人汇总：只含本人名下未读，按类型分组 ----
    console.log('\n【3】客服个人汇总（数据范围）');
    const r2 = ticket.submitTicket(submitter, { type: 'bug', content: '验证：指派给客服B', supportId: B_ID });
    t2 = r2.ticket;
    const all = ticket.listUnreadTickets();
    const mineA = all.filter((t) => String(t.support_id) === A_ID);
    const mineB = all.filter((t) => String(t.support_id) === B_ID);
    ok(mineA.length === 1 && mineA[0].id === t1.id, '客服A 名下未读 = 1（只有指派给他的那条）');
    ok(mineB.length === 1 && mineB[0].id === t2.id, '客服B 名下未读 = 1（互不串台）');
    ok(!mineA.some((t) => t.id === t2.id), '客服A 不会收到客服B 的工单');

    // ---- 4) 汇总发送：无 SMTP 时优雅跳过（不报错） ----
    console.log('\n【4】汇总发送分支');
    const mgr = await ticket.sendDigest();
    const agt = await ticket.sendAgentDigests();
    ok(!!mgr.skipped || mgr.ok, '管理层汇总：未配邮箱/SMTP 时优雅跳过（' + (mgr.skipped || 'ok') + '）');
    ok(!!agt.results || agt.skipped === 'no-smtp', '客服个人汇总：返回结构正常（' + (agt.skipped || agt.results.length + ' 位客服') + '）');

    // ---- 5) 类型过滤：客服只负责 bug 时，其余类型不可见 ----
    console.log('\n【5】按类型过滤（指派校验）');
    db.saveUser({ ...db.findUserById(A_ID), is_support: 1, support_types: ['bug'] });
    const r3 = ticket.submitTicket(submitter, { type: 'suggestion', content: '验证：类型不匹配', supportId: A_ID });
    ok(!r3.ticket.support_id, '用户指定了不负责该类型的客服 → 不采纳（不阻断提交）');
    db.saveUser({ ...db.findUserById(A_ID), is_support: 1, support_types: null });
    if (r3.ticket) db.saveTicket({ ...r3.ticket, status: 'closed' });
  } finally {
    // ---- 清理 ----
    const raw = require('node:sqlite');
    const d = new raw.DatabaseSync('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/data/jai-work.db');
    d.prepare("DELETE FROM ticket_comments WHERE ticket_id IN (SELECT id FROM tickets WHERE content LIKE '验证：%')").run();
    d.prepare("DELETE FROM tickets WHERE content LIKE '验证：%'").run();
    d.prepare("DELETE FROM users WHERE id IN (?, ?)").run(A_ID, B_ID);
    d.prepare("DELETE FROM kv WHERE k LIKE 'ticket_autoreply:u_vfy_%'").run();
    d.close();
    console.log('\n已清理全部验证数据');
  }

  console.log('\n' + (fail.length ? `❌ 失败 ${fail.length} 项：\n - ` + fail.join('\n - ') : '✅ 全部断言通过'));
  process.exit(fail.length ? 1 : 0);
})();
