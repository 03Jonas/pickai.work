/**
 * JAI-work · 工单模块（tickets）
 *
 * 用户提交反馈 → 分类 → 按类型分流处理。分类用固定枚举：
 *   suggestion 建议 / workflow 工作流 / bug 问题 / other 其他
 * 其中 workflow 类带「后台开关控制是否立即用 AI 自动建工作流」分支，故类型不做成动态配置。
 *
 * 分阶段落地：
 *   P0（本文件现状）：提交校验 + 落库 + 中台状态流转
 *   P1：AI 润色 —— 用**提交者自己的 BYOK Key**（真人/AI 账号同一套），失败保留原文，绝不改用平台 Key
 *   P2：12 小时汇总邮件（固定锚点 9:00 / 21:00）
 *   P3：workflow 类自动建工作流（草稿 → 落库，audience 仅提交者可见）
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const sse = require('./sse.cjs'); // SSE 推送（传输层；失败静默不影响业务）
const llm = require('./llm.cjs');
const contentGuard = require('./content-guard.cjs');
// 工单「自动处理」复用中台「AI 生成工作流」能力（草稿 → 落库）。
// 惰性 require：避免与 admin-api 形成加载期循环依赖。
let adminApi = null;
function admin() {
  if (!adminApi) adminApi = require('./admin-api.cjs');
  return adminApi;
}

const TYPES = db.TICKET_TYPES;
const TITLE_MAX = 20;                 // 标题上限 20 字（用户填）；留空则取内容前 8 字 + …
const CONTENT_MAX = 4000;
const DAILY_QUOTA = 20; // 单用户每日提交上限（防刷）

const UPLOADS_DIR = path.join(__dirname, 'data/uploads');
const ATT_MAX_BYTES = 3 * 1024 * 1024; // 单个附件上限 3MB
const ATT_MAX_COUNT = 3;               // 单个工单最多 3 个附件
// 允许的附件扩展名 —— **刻意排除 svg / html / js 等可渲染或可执行内容**，防存储型 XSS
const ATT_EXTS = [
  'png', 'jpg', 'jpeg', 'gif', 'webp',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'txt', 'md', 'csv', 'zip',
];

/** 今日零点（ISO）——配额按自然日计算 */
function dayStartIso() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function nowIso() { return new Date().toISOString(); }

/** AI 润色提示词：只做通顺化 + 条理化，严禁改变原意或编造细节 */
const POLISH_PROMPT = [
  '下面是一段用户提交的反馈/需求原文。请把它整理得更通顺、更有条理，方便技术人员快速理解。',
  '',
  '硬要求：',
  '1. 只做「通顺化 + 条理化」，**不得改变原意、不得编造原文没有的信息**；',
  '2. 原文里的具体信息（数字、路径、操作步骤、报错文案）必须原样保留；',
  '3. 如果原文已经很清晰，可只做轻微调整，不要为了改写而改写；',
  '4. 直接输出整理后的正文，不要任何解释、前言或 Markdown 代码块。',
  '',
  '原文：',
].join('\n');

/**
 * AI 润色工单内容 —— **用提交者自己的 BYOK Key**（真人 / AI 账号同一套）。
 * 无 Key 或调用失败时明确报错，**绝不静默改用平台兜底 Key**（与用户端 D5 定盘一致）。
 */
async function polishTicket(user, body = {}) {
  if (!user || !user.id) return { ok: false, status: 401, error: '未登录' };
  const content = String(body.content || '').trim();
  if (!content) return { ok: false, status: 400, error: '请先填写内容，再使用 AI 润色' };
  if (content.length > CONTENT_MAX) return { ok: false, status: 400, error: `内容最多 ${CONTENT_MAX} 字` };

  const caller = llm.makeCaller(user.id, { byokOnly: true });
  if (!caller) return { ok: false, status: 400, error: '还没有绑定 AI 模型 API Key，绑定后才能使用 AI 润色' };

  try {
    const out = await caller(`${POLISH_PROMPT}\n${content}`, {
      maxTokens: 1500, temperature: 0.3, timeout: 60000,
    });
    const text = typeof out === 'string' ? out.trim() : '';
    if (!text || text.length < 5) return { ok: false, status: 502, error: 'AI 润色失败，请稍后重试' };
    return { ok: true, content: text.slice(0, CONTENT_MAX) };
  } catch {
    return { ok: false, status: 502, error: 'AI 润色失败，请稍后重试' };
  }
}

// ---- 「自动处理」开关（中台可配，存 kv）----
/** 是否开启：workflow 类工单提交后由 AI 直接建工作流 */
function isAutoProcessOn() {
  try { return db.kvGet('ticket_auto_workflow') === '1'; } catch { return false; }
}
function setAutoProcess(on) {
  db.kvSet('ticket_auto_workflow', on ? '1' : '0');
  return { ok: true, enabled: !!on };
}

// ---- 工单设置（可扩展：autoWorkflow / notifyEmail / …，JSON 存 kv）----
/** 读设置（兼容旧 ticket_auto_workflow 单键；新键缺失时回退旧键） */
function getSettings() {
  let s = {};
  try { s = JSON.parse(db.kvGet('ticket_settings') || '{}') || {}; } catch { s = {}; }
  if (s.autoWorkflow === undefined) s.autoWorkflow = isAutoProcessOn();
  return {
    autoWorkflow: !!s.autoWorkflow,
    notifyEmail: String(s.notifyEmail || '').trim(), // 汇总邮件接收邮箱（空 = 不发）
  };
}
/** 保存设置（patch 合并；notifyEmail 空串 = 清除） */
function saveSettings(patch) {
  const cur = getSettings();
  const next = { ...cur };
  if (patch && 'autoWorkflow' in patch) {
    next.autoWorkflow = !!patch.autoWorkflow;
    db.kvSet('ticket_auto_workflow', next.autoWorkflow ? '1' : '0'); // 同步旧键（向后兼容）
  }
  if (patch && 'notifyEmail' in patch) {
    const mail = String(patch.notifyEmail || '').trim().toLowerCase();
    if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) {
      return { ok: false, status: 400, error: '邮箱格式不正确' };
    }
    next.notifyEmail = mail;
  }
  db.kvSet('ticket_settings', JSON.stringify(next));
  return { ok: true, ...next };
}

/**
 * 中台视角「未读」（2026-10-04 状态模型改为 未读/已读/关闭）：
 * 用户最近一次发言晚于中台上次查看时间（`admin_read_at`），或中台从未查看过该工单。已关闭一律不算未读。
 */
function isUnreadForAdmin(ticket, comments) {
  if (!ticket || ticket.status === 'closed') return false;
  const list = Array.isArray(comments) ? comments : [];
  const seen = ticket.admin_read_at ? String(ticket.admin_read_at) : '';
  const lastUser = [...list].reverse().find((c) => c && c.author_role === 'user');
  if (lastUser) return !seen || String(lastUser.created_at || '') > seen;
  return !seen; // 用户还没发言（新工单）：中台没看过 = 未读
}

/** 未读工单数（左侧菜单「工单管理（N）」数字提醒用） */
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
}

/** 待处理工单数（12 小时汇总邮件用） */
function countPending() {
  return db.listPendingTickets().length;
}

/** 中台查看工单 → 记为已读 */
function markReadByAdmin(ticketId) {
  const t = db.getTicket(ticketId);
  if (!t) return { ok: false, status: 404, error: '工单不存在' };
  db.saveTicket({ ...t, admin_read_at: nowIso() });
  return { ok: true, ticket: db.getTicket(t.id) };
}

/** 用户查看工单 → 记为已读（清「有新回复」） */
function markReadByUser(user, ticketId) {
  const t = db.getTicket(ticketId);
  if (!t) return { ok: false, status: 404, error: '工单不存在' };
  if (t.user_id !== user.id) return { ok: false, status: 403, error: '无权操作该工单' };
  db.saveTicket({ ...t, user_read_at: nowIso() });
  return { ok: true, ticket: db.getTicket(t.id) };
}

// ---- 自动回复（按后台账号独立配置、独立生效；kv 键 ticket_autoreply:<userId>）----
const AR_MODES = ['every', 'daily_first'];

/** 某后台账号的自动回复配置；无配置 → { enabled:false, mode:'every', content:'' } */
function getAutoreply(adminUserId) {
  let s = {};
  try { s = JSON.parse(db.kvGet(`ticket_autoreply:${String(adminUserId)}`) || '{}') || {}; } catch { s = {}; }
  return {
    enabled: !!s.enabled,
    mode: AR_MODES.includes(s.mode) ? s.mode : 'every',
    content: String(s.content || ''),
  };
}

/** 保存某后台账号的自动回复配置（启用时内容必填；mode 枚举校验） */
function saveAutoreply(adminUserId, { enabled, mode, content } = {}) {
  const m = AR_MODES.includes(mode) ? mode : 'every';
  const text = String(content || '').trim().slice(0, 1000);
  const on = !!enabled;
  if (on && !text) return { ok: false, status: 400, error: '启用自动回复前，请先填写回复内容' };
  db.kvSet(`ticket_autoreply:${String(adminUserId)}`, JSON.stringify({ enabled: on, mode: m, content: text }));
  return { ok: true, ...getAutoreply(adminUserId) };
}

/** 本地自然日（YYYY-MM-DD），跨日按 0 点重算 */
function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 生效账号：所有启用自动回复且内容非空的后台账号中，取创建最早的（主管理员优先） */
function pickAutoreplyAccount() {
  const admins = db.listUsers()
    .filter((u) => u.role === 'admin')
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)));
  for (const u of admins) {
    const cfg = getAutoreply(u.id);
    if (cfg.enabled && cfg.content) return { user: u, cfg };
  }
  return null;
}

/**
 * 工单提交成功后的自动回复触发（setImmediate 异步调用，失败不影响提交）：
 * ① 取生效后台账号 → 无则跳过；② content 为空 / 停用 → 跳过（getAutoreply 已过滤）；
 * ③ daily_first：同一提交用户以自然日为界只发一次（kv 记录 last 发送日期，跨日自动重置）；
 * ④ 以该后台账号身份 addComment（asAdmin=true），pending 自动流转 replied。
 */
function runAutoreply(ticket) {
  const hit = pickAutoreplyAccount();
  if (!hit) return { ok: false, skipped: 'no-config' };
  const { user: adminUser, cfg } = hit;
  if (!cfg.content.trim()) return { ok: false, skipped: 'empty-content' };
  if (cfg.mode === 'daily_first') {
    const key = `autoreply_daily_last:${ticket.user_id}`;
    const today = localDate();
    if (db.kvGet(key) === today) return { ok: false, skipped: 'already-daily' };
    db.kvSet(key, today);
  }
  // keepStatus：自动回复不改状态（保持 pending，人工不会因「已回复」而遗漏）。两端共享同一状态字段，用户端同样不变。
  const r = addComment(adminUser, ticket.id, { content: cfg.content }, { asAdmin: true, keepStatus: true });
  if (!r.ok) return { ok: false, skipped: 'comment-failed', error: r.error };
  return { ok: true, commentId: r.comment && r.comment.id, by: adminUser.id };
}

// ---- 定时汇总（锚点 09:00 / 21:00，把待处理工单清单发到 notifyEmail）----
const DIGEST_ANCHORS = ['09:00', '21:00'];
const DIGEST_KEY = 'ticket_digest_last'; // 已发送的最近锚点（YYYY-MM-DD HH:MM），防重发

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function typeLabel(type) {
  const map = { suggestion: '建议', workflow: '提需求', bug: '问题', other: '其他' };
  return map[type] || type;
}

/** 汇总发送（供定时器与手动触发）；返回 { ok, skipped?, sent? } */
async function sendDigest() {
  const settings = getSettings();
  const to = settings.notifyEmail;
  if (!to) return { ok: false, skipped: 'no-email' };
  const { sendMail, isSmtpConfigured } = require('./email-code.cjs');
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };
  const pending = db.listPendingTickets();
  if (pending.length === 0) return { ok: true, sent: 0 }; // 无待处理不空发
  const zhType = (ty) => typeLabel(ty);
  const mailTpl = require('./mail-template.cjs');
  const byType = {};
  for (const t of pending) (byType[t.type] = byType[t.type] || []).push(t);
  const sections = Object.entries(byType).map(([ty, list]) => {
    const items = list.map((t) => (
      `<li style="margin:4px 0;">` +
      `<span style="color:#374151;">[${zhType(ty)}]</span> ` +
      `${escapeHtml(t.title || '').slice(0, 60)} ` +
      `<span style="color:#9AA0A6;font-size:12px;">— ${escapeHtml(t.user_label || t.user_id || '')} · ${escapeHtml(String(t.created_at || '').slice(0, 16).replace('T', ' '))}</span>` +
      `</li>`
    )).join('');
    return `<p style="margin:14px 0 6px;font-weight:700;color:#111;">${zhType(ty)}（${list.length}）</p><ul style="margin:0;padding-left:20px;">${items}</ul>`;
  }).join('');
  const inner = `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您好：</p>` +
    `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">当前有 <b style="font-size:18px;color:#DC2626;">${pending.length}</b> 个待处理工单，请登录中台「工单管理」处理，明细如下：</p>` + sections;
  const html = mailTpl.renderFreeform(inner, `您好：\n\n当前有 ${pending.length} 个待处理工单，请登录中台「工单管理」处理。`);
  const r = await sendMail(to, `【JAI-work】待处理工单汇总（${pending.length} 个）`, html.text || '', null, html.html);
  return r.ok ? { ok: true, sent: pending.length } : { ok: false, error: r.error };
}

/** 定时器：每分钟对表 09:00/21:00 锚点；命中且未发过（按锚点时间戳去重）即发送 */
function startDigestScheduler() {
  setInterval(async () => {
    try {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (!DIGEST_ANCHORS.includes(hhmm)) return;
      const stamp = `${now.toISOString().slice(0, 10)} ${hhmm}`;
      if (db.kvGet(DIGEST_KEY) === stamp) return; // 该锚点已发过
      db.kvSet(DIGEST_KEY, stamp);
      const r = await sendDigest();
      if (r.error) console.warn(`[ticket] 工单汇总邮件发送失败：${r.error}`);
      else if (r.sent) console.log(`[ticket] 工单汇总邮件已发送（${r.sent} 个待处理）→ ${getSettings().notifyEmail}`);
    } catch (e) {
      console.warn(`[ticket] 汇总定时器异常：${e.message}`);
    }
  }, 60 * 1000).unref();
}

/**
 * 自动处理：workflow 类工单 → 中台「AI 生成工作流」→ 落库。
 * 关键点：**audience 只给提交者**（`scope:'user'` + 该用户 id），别人看不到这个工作流。
 * 后台异步执行（不阻塞用户提交）；成功 / 失败都写回工单，中台可见。
 */
async function autoProcessTicket(ticketId) {
  const t = db.getTicket(ticketId);
  if (!t || t.type !== 'workflow') return;
  const fail = (msg) => {
    db.saveTicket({ ...t, admin_note: `AI 自动处理未成功：${msg}`, updated_at: nowIso() });
  };
  try {
    const draft = await admin().draftWorkflow(t.content, { withSkills: true });
    if (!draft || !draft.ok) return fail((draft && draft.error) || '生成草稿失败');
    const d = draft.draft || {};
    const created = admin().createMode({
      key: d.key,
      name: (d.meta && d.meta.name) || t.title,
      desc: (d.meta && d.meta.desc) || '',
      baseMode: d.baseMode,
      input: d.input,
      outputs: d.outputs,
      nodePrompts: d.nodePrompts,
      skills: draft.suggestedSkills,
      audience: { scope: 'user', groupIds: [], userIds: [t.user_id] }, // ★ 仅提交者可见
      status: 'active',
    });
    if (!created || !created.ok) return fail((created && created.error) || '创建工作流失败');
    const cur = db.getTicket(ticketId) || t;
    db.saveTicket({
      ...cur,
      status: 'replied',
      ai_result: created.mode || null,
      admin_note: 'AI 已根据你的需求自动创建了工作流（仅你可见），可在用户端向导里直接使用。',
      updated_at: nowIso(),
    });
  } catch (e) {
    fail((e && e.message) || '未知错误');
  }
}

/**
 * 上传工单附件：data URL（base64）→ server/data/uploads/，返回可公开访问的 URL。
 * 扩展名白名单刻意不含 svg / html / js —— 这些内容同源直出会造成存储型 XSS。
 */
function uploadAttachment(dataUrl, originalName) {
  const m = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
  if (!m) return { ok: false, status: 400, error: '附件格式不正确' };
  const name = String(originalName || '').trim();
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!ext || !ATT_EXTS.includes(ext)) {
    return { ok: false, status: 400, error: '不支持的附件类型（支持图片 / PDF / Office 文档 / 文本 / zip）' };
  }
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buf.length) return { ok: false, status: 400, error: '附件内容为空' };
  if (buf.length > ATT_MAX_BYTES) {
    return { ok: false, status: 400, error: `单个附件不能超过 ${Math.round(ATT_MAX_BYTES / 1024 / 1024)}MB` };
  }
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const file = `ticket-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return { ok: true, file: { name: name.slice(0, 120), url: `/api/uploads/${file}`, size: buf.length } };
}

/** 归一化提交上来的附件数组（只认服务端签发的 /api/uploads/ 地址，防外链注入） */
function normalizeAttachments(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((a) => a && typeof a.url === 'string' && /^\/api\/uploads\/[a-z0-9_.-]+$/i.test(a.url))
    .slice(0, ATT_MAX_COUNT)
    .map((a) => ({
      name: String(a.name || '附件').slice(0, 120),
      url: String(a.url),
      size: Number(a.size) || 0,
    }));
}

/**
 * 提交工单（用户端）。
 * 合规检查只拦 block 级红线词 —— 工单本身是反馈渠道，warn/hint 不该阻断用户表达。
 * @param {object} user 登录用户（服务端解析，不信任客户端）
 * @param {object} body { type, content, attachments? }
 */
function submitTicket(user, body = {}) {
  if (!user || !user.id) return { ok: false, status: 401, error: '未登录' };
  const type = String(body.type || '').trim();
  const content = String(body.content || '').trim();

  if (!TYPES.includes(type)) return { ok: false, status: 400, error: '请选择有效的工单类型' };
  if (!content) return { ok: false, status: 400, error: '请填写内容' };
  if (content.length > CONTENT_MAX) return { ok: false, status: 400, error: `内容最多 ${CONTENT_MAX} 字` };
  // 标题（2026-10-04）：用户可填（≤20 字）；**留空则取内容前 8 字 + …**（不做 AI 生成）
  const flat = content.replace(/\s+/g, ' ');
  const title = String(body.title || '').trim().slice(0, TITLE_MAX)
    || (flat.slice(0, 8) + (flat.length > 8 ? '…' : ''));

  try {
    const { level } = contentGuard.scanText(`${title}\n${content}`);
    if (level === 'block') return { ok: false, status: 400, error: '内容包含平台不允许的表述，请调整后重试' };
  } catch { /* 词库异常不阻断提交 */ }

  const used = db.countTicketsByUserSince(user.id, dayStartIso());
  if (used >= DAILY_QUOTA) {
    return { ok: false, status: 429, error: `今日提交已达上限（${DAILY_QUOTA} 条），请明天再试` };
  }

  const ticket = {
    id: `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    user_id: user.id,
    type,
    title,
    content,
    attachments: normalizeAttachments(body.attachments),
    status: 'pending',
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  db.saveTicket(ticket);
  // 开关开启时：workflow 类工单在后台自动建工作流（不阻塞用户提交）
  if (ticket.type === 'workflow' && isAutoProcessOn()) {
    setImmediate(() => { autoProcessTicket(ticket.id).catch(() => { /* 内部已兜底 */ }); });
  }
  // 自动回复（按后台账号独立配置；异步，不阻塞提交）
  setImmediate(() => {
    try { runAutoreply(ticket); } catch (e) { console.warn(`[ticket] 自动回复失败：${e.message}`); }
  });
  // SSE：通知中台有新工单（前端据此即时刷新列表/数字提醒）
  try { sse.toAdmins({ type: 'ticket', action: 'created', ticketId: ticket.id }); } catch { /* 推送失败不影响提交 */ }
  return { ok: true, ticket };
}

/** 中台改状态 { status, note }；回到 pending 时清空 handled_at（重新打开） */
function updateTicketStatus(adminUser, id, body = {}) {
  const t = db.getTicket(id);
  if (!t) return { ok: false, status: 404, error: '工单不存在' };
  // 不传 status = 只更新备注（保持当前状态）
  const status = String(body.status || '').trim() || t.status;
  if (!db.TICKET_STATUS.includes(status)) return { ok: false, status: 400, error: '无效的状态' };
  const note = String(body.note || '').trim().slice(0, 1000);
  const ts = nowIso();
  db.saveTicket({
    ...t,
    status,
    admin_note: note || t.admin_note || null,
    handler: (adminUser && (adminUser.nickname || adminUser.username)) || t.handler || null,
    handled_at: status === 'pending' ? null : (t.handled_at || ts),
    updated_at: ts,
  });
  // SSE：状态变化通知提交者（中台改状态后用户端即时刷新）
  try { sse.toUsers([t.user_id], { type: 'ticket', action: 'status', ticketId: id, status }); } catch { /* 忽略 */ }
  return { ok: true, ticket: db.getTicket(id) };
}

/**
 * 追加一条评论（用户端 / 中台共用）—— 工单的「来回沟通」。
 * @param {object} user 当前登录用户（服务端解析，不信任客户端）
 * @param {string} ticketId
 * @param {object} body { content }
 * @param {boolean|object} opts asAdmin 以中台身份发言；可传对象扩展：
 *        { asAdmin, keepStatus }——keepStatus 不改状态（自动回复用：保持待处理，人工不遗漏）。
 *        兼容旧调用：布尔值等价于 { asAdmin: bool }。
 */
function addComment(user, ticketId, body = {}, opts = {}) {
  if (opts === true || opts === false) opts = { asAdmin: opts };
  const asAdmin = !!opts.asAdmin;
  if (!user || !user.id) return { ok: false, status: 401, error: '未登录' };
  const t = db.getTicket(ticketId);
  if (!t) return { ok: false, status: 404, error: '工单不存在' };
  if (!asAdmin && t.user_id !== user.id) return { ok: false, status: 403, error: '无权操作该工单' };
  // 已关闭的工单：用户端只能查看记录，不能再发消息（中台仍可补充说明）
  if (!asAdmin && t.status === 'closed') {
    return { ok: false, status: 403, error: '该工单已关闭，无法再发送消息' };
  }
  const content = String(body.content || '').trim();
  const attachments = normalizeAttachments(body.attachments); // 沟通支持发文件（与提工单同一套校验）
  // 文字与附件至少要有一个（允许「只发文件」）
  if (!content && !attachments.length) return { ok: false, status: 400, error: '请填写回复内容或添加附件' };
  if (content.length > 2000) return { ok: false, status: 400, error: '回复最多 2000 字' };
  try {
    const { level } = contentGuard.scanText(content);
    if (level === 'block') return { ok: false, status: 400, error: '内容包含平台不允许的表述，请调整后重试' };
  } catch { /* 词库异常不阻断 */ }

  const comment = {
    id: `tc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    ticket_id: t.id,
    author_id: user.id,
    author_role: asAdmin ? 'admin' : 'user',
    author_name: user.nickname || user.username || null,
    content,
    attachments,
    created_at: nowIso(),
  };
  db.saveTicketComment(comment);
  // 状态流转（2026-10-04 起）：回复**不再改状态**——状态只表达「未读 / 已读 / 关闭」，
  // 未读由「用户最近发言时间 > 中台查看时间」推导，回复本身不改变它。
  db.saveTicket({ ...t, updated_at: nowIso() });
  // SSE：通知对方（用户发言 → 全体管理员；管理员发言 → 该工单提交者）
  try {
    if (asAdmin) sse.toUsers([t.user_id], { type: 'ticket', action: 'comment', ticketId: t.id });
    else sse.toAdmins({ type: 'ticket', action: 'comment', ticketId: t.id });
  } catch { /* 推送失败不影响评论落库 */ }
  return { ok: true, comment };
}

module.exports = {
  submitTicket, updateTicketStatus, addComment, uploadAttachment, polishTicket,
  isAutoProcessOn, setAutoProcess, autoProcessTicket,
  getSettings, saveSettings, countPending, countUnread, isUnreadForAdmin,
  markReadByAdmin, markReadByUser, sendDigest, startDigestScheduler,
  getAutoreply, saveAutoreply, runAutoreply,
  TYPES, TITLE_MAX, CONTENT_MAX, DAILY_QUOTA, ATT_MAX_BYTES, ATT_MAX_COUNT,
};
