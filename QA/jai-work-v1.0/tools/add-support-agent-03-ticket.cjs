/** 系列补丁 3：工单 support_id 落库 + 提交分配 + 对外附客服信息 + 客服名单接口 */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) db.cjs：upsertTicket 带 support_id ==========
const dbp = ROOT + 'db.cjs';
let d = fs.readFileSync(dbp, 'utf8');
if (!d.includes('support_id, created_at')) {
  const U1 = `  INSERT INTO tickets (id, user_id, type, title, content, content_polished, status, ai_result,
                       rule_hit, handler, admin_note, digest_at, attachments, user_read_at, admin_read_at,
                       created_at, updated_at, handled_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  if (!d.includes(U1)) { console.log('U1 MISSING'); process.exit(1); }
  d = d.replace(U1, `  INSERT INTO tickets (id, user_id, type, title, content, content_polished, status, ai_result,
                       rule_hit, handler, admin_note, digest_at, attachments, user_read_at, admin_read_at,
                       created_at, updated_at, handled_at, support_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  // ON CONFLICT：把 support_id 也纳入更新（否则二次 saveTicket 会丢）
  const U2 = `                                handler = excluded.handler,`;
  if (!d.includes(U2)) { console.log('U2 MISSING'); process.exit(1); }
  d = d.replace(U2, `${U2}
                                support_id = excluded.support_id,`);

  // saveTicket 传参
  const U3 = `    t.created_at || now(), t.updated_at || now(), t.handled_at || null,
  );`;
  if (!d.includes(U3)) { console.log('U3 MISSING'); process.exit(1); }
  d = d.replace(U3, `    t.created_at || now(), t.updated_at || now(), t.handled_at || null,
    t.support_id || null,
  );`);
  fs.writeFileSync(dbp, d);
  console.log('db.cjs upsertTicket/saveTicket patched');
} else console.log('db.cjs 已改');

// ========== 2) ticket.cjs：提交时分配客服 ==========
const tp = ROOT + 'ticket.cjs';
let t = fs.readFileSync(tp, 'utf8');
if (!t.includes('candidates')) {
  const T1 = " * @param {object} body { type, content, attachments? }";
  if (!t.includes(T1)) { console.log('T1 MISSING'); process.exit(1); }
  t = t.replace(T1, ' * @param {object} body { type, content, attachments?, title?, supportId? }');

  const T2 = `  const used = db.countTicketsByUserSince(user.id, dayStartIso());`;
  if (!t.includes(T2)) { console.log('T2 MISSING'); process.exit(1); }
  t = t.replace(T2, `  // 客服分配（2026-10-05）：用户选定 > 唯一可用客服自动分配 > 留空（中台自行认领）。
  //   用户指定但该客服不负责此类型 → 视为无效回退自动分配，不阻断提交。
  const wantSupport = String(body.supportId || '').trim();
  const candidates = db.listSupportAgents(type);
  let supportId = null;
  if (wantSupport && candidates.some((c) => c.id === wantSupport)) supportId = wantSupport;
  else if (candidates.length === 1) supportId = candidates[0].id;

${T2}`);

  const T3 = `    type,
    title,`;
  if (!t.includes(T3)) { console.log('T3 MISSING'); process.exit(1); }
  t = t.replace(T3, `    type,
    support_id: supportId,
    title,`);
  fs.writeFileSync(tp, t);
  console.log('ticket.cjs submitTicket patched');
} else console.log('ticket.cjs 已改');
