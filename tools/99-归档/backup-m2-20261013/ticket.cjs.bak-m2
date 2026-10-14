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
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const keyvault = require('./keyvault.cjs'); // 安全 N-1：附件 URL 签名（不可枚举）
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

/**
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
}

/** 待处理工单数（12 小时汇总邮件用） */
function countPending() {
  return db.listPendingTickets().length;
}

/** 中台查看工单 → 记为已读 */
function markReadByAdmin(ticketId, adminId) {
  const tk0 = db.getTicket(String(ticketId));
  if (tk0 && adminId && !visibleToAdmin(tk0, adminId)) {
    return { ok: false, status: 403, error: '该工单不属于你，无权操作' };
  }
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

/**
 * 生效账号（2026-10-05 与派单打通）：
 *   ① 工单已指派客服 且 该客服启用了自动回复 → 用**他本人**的配置与身份（用户收到的回复来自他选的客服）
 *   ② 否则回退：所有启用自动回复的后台账号中取创建最早的（主管理员优先）——兼容存量行为
 */
function pickAutoreplyAccount(ticket) {
  const assigned = ticket && ticket.support_id ? db.findConsoleAccount(String(ticket.support_id)) : null;
  if (assigned && assigned.status === 'active') {
    const own = getAutoreply(assigned.id);
    if (own.enabled && own.content) return { user: assigned, cfg: own };
  }
  const admins = db.listConsoleAccounts()
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)));
  for (const u of admins) {
    const cfg = getAutoreply(u.id);
    if (cfg.enabled && cfg.content) return { user: u, cfg };
  }
  return null;
}

/**
 * 工单提交成功后的自动回复触发（setImmediate 异步调用，失败不影响提交）：
 * ① 取生效后台账号（**优先工单指派客服**，见 pickAutoreplyAccount）→ 无则跳过；② content 为空 / 停用 → 跳过；
 * ③ daily_first：同一提交用户以自然日为界只发一次（kv 记录 last 发送日期，跨日自动重置）；
 * ④ 以该后台账号身份 addComment（asAdmin=true），pending 自动流转 replied。
 */
function runAutoreply(ticket) {
  const hit = pickAutoreplyAccount(ticket);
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

/** 未读工单清单（管理层/客服个人共用的口径）：工单未关闭，且中台未读过用户最新发言 */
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
      `<span style="color:#374151;">[${typeLabel(ty)}]</span> ` +
      `${escapeHtml(t.title || '').slice(0, 60)} ` +
      `<span style="color:#9AA0A6;font-size:12px;">— ${escapeHtml(t.user_label || t.user_id || '')} · ${escapeHtml(String(t.created_at || '').slice(0, 16).replace('T', ' '))}</span>` +
      '</li>'
    )).join('');
    return `<p style="margin:14px 0 6px;font-weight:700;color:#111;">${typeLabel(ty)}（${list.length}）</p><ul style="margin:0;padding-left:20px;">${items}</ul>`;
  }).join('');
}

/**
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
        `<span style="color:#374151;">[${typeLabel(tk.type)}]</span> ` +
        `${escapeHtml(tk.title || '').slice(0, 60)} ` +
        `<span style="color:#9AA0A6;font-size:12px;">— ${escapeHtml(tk.user_label || tk.user_id || '')} · ${escapeHtml(String(tk.created_at || '').slice(0, 16).replace('T', ' '))}</span>` +
        '</li>'
      )).join('');
      return `<p style="margin:14px 0 6px;font-weight:700;color:#111;">客服：${escapeHtml(g.name)}（${g.list.length}）</p><ul style="margin:0;padding-left:20px;">${items}</ul>`;
    })
    .join('');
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
  const mailTpl = require('./mail-template.cjs');
  // 管理层按**客服**分组（不是按类型）——管理层的用途是掌握每位客服的积压
  const sections = renderDigestByAgent(pending);
  const inner = `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您好：</p>` +
    `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">当前有 <b style="font-size:18px;color:#DC2626;">${pending.length}</b> 个未读工单（按客服分组），请登录中台「工单管理」处理，明细如下：</p>` + sections;
  const html = mailTpl.renderFreeform(inner, `您好：\n\n当前有 ${pending.length} 个未读工单，请登录中台「工单管理」处理。`);
  const r = await sendMail(to, `【JAI-work】未读工单汇总（${pending.length} 个）`, html.text || '', null, html.html);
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
  const agents = db.listConsoleAccounts().filter((u) => u.status === 'active' && u.is_support);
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
    const inner = `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">${escapeHtml(name)}，您好：</p>` +
      `<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">您名下有 <b style="font-size:18px;color:#DC2626;">${mine.length}</b> 个未读工单，请登录中台「工单管理」处理，明细如下：</p>` + sections;
    const html = mailTpl.renderFreeform(inner, `${name}，您好：\n\n您名下有 ${mine.length} 个未读工单，请登录中台「工单管理」处理。`);
    const r = await sendMail(to, `【JAI-work】您的未读工单汇总（${mine.length} 个）`, html.text || '', null, html.html);
    results.push(r.ok ? { id: ag.id, sent: mine.length } : { id: ag.id, error: r.error });
  }
  return { ok: true, results };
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
      // ① 管理层汇总（全部未读 → 汇总邮箱）
      const r = await sendDigest();
      if (r.error) console.warn(`[ticket] 汇总邮件发送失败：${r.error}`);
      else if (r.sent) console.log(`[ticket] 管理层汇总已发送（${r.sent} 个未读）→ ${getSettings().notifyEmail}`);
      // ② 客服个人汇总（各自名下的未读 → 客服本人邮箱）
      const a = await sendAgentDigests();
      if (a.results) {
        const sent = a.results.filter((x) => x.sent);
        if (sent.length) console.log(`[ticket] 客服个人汇总已发送：${sent.map((x) => `${x.id}×${x.sent}`).join('、')}`);
      }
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
  // 防重复：同一工单只自动建一次（ai_result 记录已生成的工作流 key；重置需先清该字段）
  if (t.ai_result) return { ok: false, status: 400, error: '该工单已处理过' };
  try {
    const draft = await admin().draftWorkflow(t.content, { withSkills: true, lang: 'zh' }); // 用户第一段话（工单内容），后续评论不参与
    if (!draft || !draft.ok) return fail((draft && draft.error) || '生成草稿失败');
    const d = draft.draft || {};
    const created = admin().createMode({
      key: d.key,
      name: d.name || t.title, // ★ 修复：AI 提炼名（旧代码读 d.meta.name —— 该字段不存在，永远落到工单标题原文）
      desc: d.desc || '',
      baseMode: d.baseMode,
      input: d.input,
      outputs: d.outputs,
      nodePrompts: d.nodePrompts,
      flow: d.flow, // ★ 修复：AI 判定的工作形态（旧代码丢弃 → 全建成项目型）
      disabledNodes: d.disabledNodes, // ★ 修复：配套节点开关
      skills: d.suggestedSkills || [], // ★ 修复：建议 Skill 在 draft 里（旧代码读 draft.suggestedSkills —— undefined，永远不建不挂）
      audience: { scope: 'user', groupIds: [], userIds: [t.user_id] }, // 仅提交者可见
      status: 'active',
    });
    if (!created || !created.ok) return fail((created && created.error) || '创建工作流失败');
    const sk = created.skills || { created: [], reused: [], mounted: [], failed: [] };
    const wfName = (created.config && created.config.meta && created.config.meta.name) || created.mode;
    const cur = db.getTicket(ticketId) || t;
    db.saveTicket({
      ...cur,
      status: 'replied',
      ai_result: created.mode || null,
      admin_note: `AI 已自动创建工作流「${wfName}」（仅该用户可见）`,
      updated_at: nowIso(),
    });
    // 给用户回一条评论（工单对话可见 + SSE 通知），闭环告知结果
    const lines = [`已根据你的需求自动创建专属工作流「${wfName}」（仅你可见），在「新工作」里即可使用。`];
    if (sk.created.length) lines.push(`同时创建了配套知识包：${sk.created.join('、')}`);
    if (sk.failed.length) lines.push(`部分知识包创建失败（${sk.failed.map((x) => x.name).join('、')}），管理员会人工补建。`);
    lines.push('如需调整，直接在本工单留言。');
    addComment({ id: 'ai-assistant', username: 'AI 助手' }, ticketId, { content: lines.join('') }, { asAdmin: true });
    return { ok: true, mode: created.mode, name: wfName };
  } catch (e) {
    fail((e && e.message) || '未知错误');
  }
}

/**
 * 工单附件 URL（安全 N-1）：`/api/uploads/<file>?sig=<HMAC>`。
 * 附件目录同时承载品牌图片等**公开**资源，故不能整体加鉴权；改为「签名放行」——
 * 未持有签名的请求（含未登录枚举文件名）一律 404。前端 href 直链因此无需带 Authorization 头。
 */
function signedAttachmentUrl(file) {
  return `/api/uploads/${file}?sig=${keyvault.signName(file)}`;
}

/**
 * 给附件数组补签名 —— 对外返回工单 / 评论时统一调用（服务端为唯一签发方）。
 * 存量工单的 URL 未带签名 → 在此动态补上，**无需数据迁移**。
 * 非工单文件（品牌图片等）原样返回。
 */
function signAttachments(list) {
  if (!Array.isArray(list)) return [];
  return list.map((a) => {
    if (!a || typeof a.url !== 'string') return a;
    const m = /^\/api\/uploads\/([a-z0-9_.-]+)/i.exec(a.url);
    if (!m || !m[1].startsWith('ticket-')) return a;
    return { ...a, url: signedAttachmentUrl(m[1]) };
  });
}

/**
 * 上传工单附件：data URL（base64）→ server/data/uploads/，返回带签名的 URL。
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
  // 文件名随机位：4 位 base36 → 12 字节 hex（96 bit），使「枚举文件名」不可行（纵深防御，主防线是签名）
  const file = `ticket-${Date.now().toString(36)}-${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return { ok: true, file: { name: name.slice(0, 120), url: signedAttachmentUrl(file), size: buf.length } };
}

/** 归一化提交上来的附件数组（只认服务端签发的 /api/uploads/ 地址，防外链注入） */
function normalizeAttachments(input) {
  if (!Array.isArray(input)) return [];
  return input
    // 允许带 ?sig= 查询串（前端回传签名 URL）；落库只存裸路径，签名在对外返回时动态补
    .filter((a) => a && typeof a.url === 'string' && /^\/api\/uploads\/[a-z0-9_.-]+(\?[^\s]*)?$/i.test(a.url))
    .slice(0, ATT_MAX_COUNT)
    .map((a) => {
      const m = /^(\/api\/uploads\/[a-z0-9_.-]+)/i.exec(String(a.url));
      return {
        name: String(a.name || '附件').slice(0, 120),
        url: m ? m[1] : String(a.url),
        size: Number(a.size) || 0,
      };
    });
}

/**
 * 提交工单（用户端）。
 * 合规检查只拦 block 级红线词 —— 工单本身是反馈渠道，warn/hint 不该阻断用户表达。
 * @param {object} user 登录用户（服务端解析，不信任客户端）
 * @param {object} body { type, content, attachments?, title?, supportId? }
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

  // 客服分配（2026-10-05）：用户选定 > 唯一可用客服自动分配 > 留空（中台自行认领）。
  //   用户指定但该客服不负责此类型 → 视为无效回退自动分配，不阻断提交。
  const wantSupport = String(body.supportId || '').trim();
  const candidates = db.listSupportAgents(type);
  let supportId = null;
  if (wantSupport && candidates.some((c) => c.id === wantSupport)) supportId = wantSupport;
  else if (candidates.length === 1) supportId = candidates[0].id;

  const used = db.countTicketsByUserSince(user.id, dayStartIso());
  if (used >= DAILY_QUOTA) {
    return { ok: false, status: 429, error: `今日提交已达上限（${DAILY_QUOTA} 条），请明天再试` };
  }

  const ticket = {
    id: `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    user_id: user.id,
    type,
    support_id: supportId,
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
  // 工单只推给被指派的客服（未指派才广播全员）——否则每个客服都会收到别人的单提醒
  try {
    if (supportId) sse.toUsers([String(supportId)], { type: 'ticket', action: 'created', ticketId: ticket.id });
    else sse.toAdmins({ type: 'ticket', action: 'created', ticketId: ticket.id });
  } catch { /* 推送失败不影响提交 */ }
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
    author_name: user.username || null,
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
  submitTicket, updateTicketStatus, addComment, uploadAttachment, polishTicket, signAttachments, normalizeAttachments,
  isAutoProcessOn, setAutoProcess, autoProcessTicket,
  getSettings, saveSettings, countPending, countUnread, isUnreadForAdmin,
  markReadByAdmin, markReadByUser, sendDigest, sendAgentDigests, listUnreadTickets, startDigestScheduler,
  renderDigestByAgent, renderDigestSections, visibleToAdmin, listTicketsForAdmin,
  getAutoreply, saveAutoreply, runAutoreply,
  TYPES, TITLE_MAX, CONTENT_MAX, DAILY_QUOTA, ATT_MAX_BYTES, ATT_MAX_COUNT,
};
