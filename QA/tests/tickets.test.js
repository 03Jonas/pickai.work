/**
 * 工单模块（tickets）端到端测试
 *
 * 覆盖：提交校验（类型/标题/内容）→ 本人列表 → 归属隔离（他人不可见）→ 中台列表（带提交人名 + 权限）
 *       → 状态流转 + 处理备注 → 用户端可见备注。
 *
 * 前置：后端 3101 在跑，且以 JAI_CAPTCHA_DEV=1 启动（测试需拿验证码明文；生产勿开）。
 * 自清理：tickets 表走 helpers/db-snapshot（快照→还原），测试用户按 qa_tk_ 前缀精确删除。
 *
 * 用法：JAI_BASE=http://localhost:3101/api node QA/tests/tickets.test.js
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { makeCaptchaLogin } = require('./helpers/captcha-login.cjs');
const { snapshot, restore } = require('./helpers/db-snapshot.cjs');

const BASE = process.env.JAI_BASE || 'http://localhost:3101/api';

// 管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_ADMIN_PASS（中台 admin 口令）后运行本测试');

async function req(method, p, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data };
}
const get = (p, token) => req('GET', p, null, token);
const post = (p, body, token) => req('POST', p, body, token);

(async () => {
  const dbFile = path.join(__dirname, '../../server/data/jai-work.db');
  const raw = new DatabaseSync(dbFile);
  const before = snapshot(raw, 'tickets'); // 全表快照，结束时还原（不删他人数据）
  const uploaded = [];                     // 本次上传的附件 URL，结束时清理
  const stamp = Date.now().toString(36);
  const u1 = `qa_tk_a_${stamp}`;
  const u2 = `qa_tk_b_${stamp}`;

  const login = makeCaptchaLogin({ post, get });
  try {
    // 1) admin 登录
    const admin = await login('admin', ADMIN_PASS);
    assert.strictEqual(admin.status, 200, 'admin 登录应 200');
    const adminToken = admin.body.token;
    console.log('1️⃣  admin 登录 ✓');

    // 2) 建两个测试用户并登录
    const mk1 = await post('/admin/users', { username: u1, email: `${u1}@test.local`, password: 'demo123456' }, adminToken);
    const mk2 = await post('/admin/users', { username: u2, email: `${u2}@test.local`, password: 'demo123456' }, adminToken);
    assert.ok(mk1.status === 200 && mk2.status === 200, '建测试用户应 200');
    const t1 = (await login(u1, 'demo123456')).body.token;
    const t2 = (await login(u2, 'demo123456')).body.token;
    assert.ok(t1 && t2, '测试用户登录应拿到 token');
    console.log('2️⃣  建测试用户并登录 ✓');

    // 3) 提交校验（标题字段已从用户端移除，改由服务端按内容截取）
    assert.strictEqual((await post('/tickets', { type: 'zzz', content: 'b' }, t1)).status, 400, '非法类型应 400');
    assert.strictEqual((await post('/tickets', { type: 'bug', content: '' }, t1)).status, 400, '缺内容应 400');
    console.log('3️⃣  提交校验 ✓');

    // 4) 正常提交（不传标题，服务端自动生成）
    const sub = await post('/tickets', { type: 'workflow', content: 'QA 工单内容，用于端到端验证。' }, t1);
    assert.strictEqual(sub.status, 200, '提交应 200');
    const tid = sub.body.ticket.id;
    assert.strictEqual(sub.body.ticket.status, 'pending', '新工单应为 pending');
    assert.ok(sub.body.ticket.title, '标题应由内容自动生成');
    console.log('4️⃣  提交工单 ✓', tid, '| 自动标题 =', sub.body.ticket.title);

    // 5) 本人可见 / 他人不可见 / 详情越权
    const mine = await get('/tickets', t1);
    assert.ok(mine.body.tickets.some((x) => x.id === tid), '本人列表应含该工单');
    const other = await get('/tickets', t2);
    assert.ok(!other.body.tickets.some((x) => x.id === tid), '他人列表不应含该工单');
    assert.strictEqual((await get(`/tickets/${tid}`, t2)).status, 403, '他人查详情应 403');
    console.log('5️⃣  归属隔离 ✓');

    // 6) 中台列表：普通用户 403；admin 可见且带提交人名
    assert.strictEqual((await get('/admin/tickets', t1)).status, 403, '非 admin 访问中台工单应 403');
    const adm = await get('/admin/tickets', adminToken);
    assert.strictEqual(adm.status, 200, 'admin 查工单列表应 200');
    const found = adm.body.tickets.find((x) => x.id === tid);
    assert.ok(found, '中台列表应含该工单');
    assert.ok(found.username, '中台列表应带提交人显示名');
    console.log('6️⃣  中台列表 ✓ 提交人 =', found.username);

    // 7) 状态与备注：非法状态被拒；不传 status = 只存备注（状态保持）
    assert.strictEqual((await post(`/admin/tickets/${tid}/status`, { status: 'zzz' }, adminToken)).status, 400, '非法状态应 400');
    const upd = await post(`/admin/tickets/${tid}/status`, { note: 'QA 处理备注' }, adminToken);
    assert.strictEqual(upd.status, 200, '保存备注应 200');
    assert.strictEqual(upd.body.ticket.admin_note, 'QA 处理备注', '备注应写入');
    assert.strictEqual(upd.body.ticket.status, 'pending', '未指定状态时应保持 pending');
    console.log('7️⃣  状态与备注 ✓');

    // 8) 用户端能看到处理备注
    const d2 = await get(`/tickets/${tid}`, t1);
    assert.strictEqual(d2.body.ticket.admin_note, 'QA 处理备注', '用户端应可见处理备注');
    console.log('8️⃣  用户端可见处理备注 ✓');

    // 9) 评论往来：用户发 → 中台回 → 双方可见；他人不可评论
    const c1 = await post(`/tickets/${tid}/comment`, { content: '用户补充说明' }, t1);
    assert.strictEqual(c1.status, 200, '用户发评论应 200');
    assert.strictEqual(c1.body.comment.author_role, 'user', '评论角色应为 user');
    assert.strictEqual((await post(`/tickets/${tid}/comment`, { content: 'x' }, t2)).status, 403, '他人评论应 403');
    const c2 = await post(`/admin/tickets/${tid}/comment`, { content: '管理员回复' }, adminToken);
    assert.strictEqual(c2.status, 200, '中台回复应 200');
    assert.strictEqual(c2.body.comment.author_role, 'admin', '中台评论角色应为 admin');
    // 中台回复后：pending → replied（自动流转）
    assert.strictEqual((await get(`/tickets/${tid}`, t1)).body.ticket.status, 'replied', '中台回复后应自动转为 replied');
    const d3 = await get(`/tickets/${tid}`, t1);
    assert.strictEqual(d3.body.ticket.comments.length, 2, '详情应含两条评论');
    assert.strictEqual(d3.body.ticket.comments[0].content, '用户补充说明', '评论应按时间升序');
    const mineList = await get('/tickets', t1);
    assert.strictEqual(mineList.body.tickets.find((x) => x.id === tid).comments.length, 2, '列表应带评论');
    console.log('9️⃣  评论往来 ✓');

    // 🔟 附件：非法类型被拒 → 上传 → 带附件提交 → 详情可见
    const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    assert.strictEqual((await post('/tickets/upload', { name: 'evil.html', dataUrl: png1x1 }, t1)).status, 400, 'html 附件应被拒');
    const up = await post('/tickets/upload', { name: 'screenshot.png', dataUrl: png1x1 }, t1);
    assert.strictEqual(up.status, 200, '图片附件上传应 200');
    assert.ok(up.body.file.url.startsWith('/api/uploads/ticket-'), '附件 URL 应为服务端签发路径');
    uploaded.push(up.body.file.url);
    const sub2 = await post('/tickets', { type: 'bug', content: '带附件的工单', attachments: [up.body.file] }, t1);
    assert.strictEqual(sub2.status, 200, '带附件提交应 200');
    assert.strictEqual(sub2.body.ticket.attachments.length, 1, '应保留 1 个附件');
    const d4 = await get(`/tickets/${sub2.body.ticket.id}`, t1);
    assert.strictEqual(d4.body.ticket.attachments[0].name, 'screenshot.png', '详情应含附件');
    console.log('🔟 附件上传与提交 ✓');

    // 1️⃣1️⃣ AI 润色：未绑 Key 的用户应被明确拒绝（不静默降级到平台兜底 Key）
    const pol = await post('/tickets/polish', { content: '测试润色内容' }, t1);
    assert.strictEqual(pol.status, 400, '未绑 Key 时润色应 400');
    assert.ok(/API Key/.test(pol.body.error || ''), '应提示需要绑定 API Key');
    console.log('1️⃣1️⃣ AI 润色（无 Key 明确拒绝）✓');

    // 1️⃣2️⃣ 未读回复：中台回复后列表 unread=true；用户查看详情后清为 false
    await post(`/admin/tickets/${tid}/comment`, { content: '再回一条' }, adminToken);
    const l1 = await get('/tickets', t1);
    assert.strictEqual(l1.body.tickets.find((x) => x.id === tid).unread, true, '中台回复后应标记未读');
    await get(`/tickets/${tid}`, t1); // 查看详情 → 标记已读
    const l2 = await get('/tickets', t1);
    assert.strictEqual(l2.body.tickets.find((x) => x.id === tid).unread, false, '查看后应清除未读');
    console.log('1️⃣2️⃣ 未读回复标记 ✓');

    // 1️⃣3️⃣ 关闭工单：中台人工关闭后，用户端只能查看、不能再发消息
    const cl = await post(`/admin/tickets/${tid}/status`, { status: 'closed', note: '已处理完毕' }, adminToken);
    assert.strictEqual(cl.body.ticket.status, 'closed', '应置为 closed');
    const blocked = await post(`/tickets/${tid}/comment`, { content: '还能发吗' }, t1);
    assert.strictEqual(blocked.status, 403, '关闭后用户发评论应 403');
    assert.strictEqual((await get(`/tickets/${tid}`, t1)).status, 200, '关闭后仍可查看');
    console.log('1️⃣3️⃣ 关闭后禁止用户发消息 ✓');

    console.log('\n✅ tickets 端到端全部通过');
  } finally {
    restore(raw, 'tickets', before);
    raw.prepare("DELETE FROM users WHERE username LIKE 'qa_tk_%'").run();
    // 清理本次上传的测试附件（只删自己创建的，不动他人文件）
    for (const u of uploaded) {
      const fp = path.join(__dirname, '../../server/data', u.replace('/api/', ''));
      try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch { /* 忽略 */ }
    }
    console.log('🧹 已还原 tickets 表、清理测试用户与附件');
  }
})().catch((e) => { console.error('❌ 测试失败：', e.message); process.exit(1); });
