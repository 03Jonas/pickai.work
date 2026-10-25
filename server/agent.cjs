/**
 * pickai.work · 实例侧 Agent（V2.0 M3 · 配置下发通道）
 *
 * 职责（**全部出站**，实例不开任何入站端口）：
 *   1) 首次注册   POST /api/agent/register    instanceId + 通道密钥明文 → 身份确认
 *   2) 周期心跳   POST /api/agent/heartbeat   上报实际态 → 响应携带 pendingConfig（期望态有差异时）
 *   3) 应用期望态 菜单（只读同步）/ 品牌（只做默认，写一次）/ admin 模板（首建一次）/ 管理员重置
 *   4) 回执       POST /api/agent/apply-result 成功 → 终端标记「已应用版本」
 *
 * ⚠️ 独立部署（未接终端平台）时**不启动**：只有设置了 `JAI_TERMINAL_URL` 才启用。
 *    这样 v1.0 的既有部署（含生产）行为零变化。
 *
 * 环境变量：
 *   JAI_TERMINAL_URL     终端平台地址（如 https://term.example.com）；未设 = 不启用
 *   JAI_INSTANCE_ID      实例 id（终端注入）
 *   JAI_CHANNEL_KEY      通道密钥（终端注入；HS256 签名用）
 *   JAI_AGENT_INTERVAL_MS 心跳间隔（默认 60000，最小 15000）
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const logger = require('./logger.cjs');
const auth = require('./auth.cjs');
const license = require('./license.cjs'); // M4：授权文件落盘 + 状态上报
const { UPLOADS_DIR } = require('./paths.cjs'); // 邮件图片本地化落盘目录
const outbound = require('./outbound.cjs');     // SSRF 守卫（安全审计 2026-10-14 · L-1）

const TERMINAL_URL = String(process.env.JAI_TERMINAL_URL || '').trim().replace(/\/+$/, '');
const INTERVAL_MS = Math.max(15000, Number(process.env.JAI_AGENT_INTERVAL_MS) || 60000);
const TIMEOUT_MS = Math.max(3000, Number(process.env.JAI_AGENT_TIMEOUT_MS) || 10000);

// kv 键（实例本地状态；key 前缀 terminal: 便于排查）
const K_IDENTITY = 'terminal:identity';       // 终端地址 + 实例身份（env 缺省时的兜底）
const K_REGISTERED = 'terminal:registered_at';
const K_MENU_KEYS = 'terminal:menu_keys';     // 终端下发的启用菜单（JSON 数组）——套餐的「菜单开关」
const K_FEATURES = 'terminal:menu_features';  // 套餐下发的单功能按钮 { menu: ['optimize', ...] }（无此项 = 未接套餐，不限制）
const K_QUOTAS = 'terminal:quotas';           // 套餐下发的四类配额（maxUsers/maxInvites/maxWorkflows/maxConsoleAccounts；0 = 不限）
const K_PKG = 'terminal:package_id';          // 当前生效的套餐 id（仅用于展示）
const K_PKG_NAME = 'terminal:package_name';   // 当前生效的套餐**名称**（中台右上角账号标签展示用）
const K_SOURCE = 'terminal:config_source';    // 'terminal' = 配置由终端接管（中台侧只读展示）
const K_BRAND_SEEDED = 'terminal:brand_seeded';         // 品牌「只做默认」：写一次即打标
const K_MAIL_SEEDED = 'terminal:mail_seeded';           // 邮件服务配置「只做默认」：写一次即打标
const K_APP_URL = 'terminal:app_url';                   // 终端下发的「用户端」对外地址（中台「打开用户端」跳转用）
const K_ADMIN_TPL = 'terminal:admin_template_applied';  // admin 模板：写一次即打标
const K_APPLIED = 'terminal:applied_version';           // 已应用的期望配置版本

let started = false;
let timer = null;
let busy = false;
let lastError = null;

/** 实例版本（instance 台账 / 心跳上报用） */
function instanceVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

/** 实例身份：env 优先，其次本地 kv（首次 register 成功后落库） */
function identity() {
  const inst = {
    url: TERMINAL_URL,
    instanceId: String(process.env.JAI_INSTANCE_ID || '').trim(),
    channelKey: String(process.env.JAI_CHANNEL_KEY || '').trim(),
  };
  if (!inst.instanceId || !inst.channelKey) {
    try {
      const raw = db.kvGet(K_IDENTITY);
      if (raw) {
        const saved = JSON.parse(raw) || {};
        inst.instanceId = inst.instanceId || String(saved.instanceId || '');
        inst.channelKey = inst.channelKey || String(saved.channelKey || '');
        inst.url = inst.url || String(saved.url || '');
      }
    } catch { /* 损坏按未保存处理 */ }
  }
  return inst;
}

// ---- 签名（与终端 `agent-api.cjs` 逐字节一致：instanceId\nts\nnonce\nsha256(raw)）----
function bodyHash(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}
function signBase(instanceId, ts, nonce, raw) {
  return [String(instanceId), String(ts), String(nonce), bodyHash(raw)].join('\n');
}

/**
 * 出站请求：{ signed } 决定是否带签名头（register 用明文密钥，不签名）。
 * ⚠️ 2026-10-17 · { method } 支持 GET：GET **无请求体** → 与终端约定一致，签名对象是**空字符串的
 *    sha256**（`bodyHash('')`）。终端侧 `authAgent` 在 GET 时也按空体取值，两端口径必须一致。
 */
async function call(apiPath, bodyObj, { signed = true, method = 'POST' } = {}) {
  const id = identity();
  if (!id.url) return { status: 0, json: {}, error: '未配置 JAI_TERMINAL_URL' };
  const verb = String(method || 'POST').toUpperCase();
  const raw = verb === 'GET' ? '' : JSON.stringify(bodyObj || {});
  const headers = { 'Content-Type': 'application/json' };
  if (signed) {
    if (!id.instanceId || !id.channelKey) return { status: 0, json: {}, error: '缺少实例身份（instanceId / channelKey）' };
    const ts = String(Date.now());
    const nonce = crypto.randomBytes(12).toString('hex');
    headers['X-Instance-Id'] = id.instanceId;
    headers['X-Timestamp'] = ts;
    headers['X-Nonce'] = nonce;
    headers['X-Signature'] = crypto.createHmac('sha256', id.channelKey)
      .update(signBase(id.instanceId, ts, nonce, raw)).digest('base64url');
  }
  const ctrl = new AbortController();
  const timerRef = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(id.url + apiPath, {
      method: verb, headers, ...(verb === 'GET' ? {} : { body: raw }), signal: ctrl.signal,
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
    return { status: res.status, json };
  } catch (err) {
    return { status: 0, json: {}, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timerRef);
  }
}

// ---------------------------------------------------------------------------
// 期望态应用
// ---------------------------------------------------------------------------

/** 过滤空值（终端品牌大量字段为空 → 空值不能覆盖实例本地品牌） */
function nonEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === null || v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

/**
 * 把**外链图片**本地化：下载到本实例 uploads 目录，返回本地相对路径 `/api/uploads/<name>`。
 *
 * 为什么必须做：邮件模板靠 `inlineLocalImage()`「**读本地文件 → base64 内嵌**」来保证
 * 收件人在任何邮箱都能看到图（不依赖站点可达性）。而邮件 Banner / Logo 原本存在**终端**，
 * 实例本地并没有该文件 → 不本地化就只能在邮件里放外链，外部收件人（QQ / 163 等）打不开 → **图裂**。
 *
 * 已相对路径 / data URI / 下载失败 → **原样返回**（降级，不影响其余配置写入）。
 */
async function localizeImage(url) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return u;
  // 安全审计 2026-10-14 · L-1：终端下发的图片地址同样要过 SSRF 守卫 ——
  // 防止「终端被攻破 / 填入内网地址」时，实例被当作内网探测或下载跳板。
  // 命中内网 / 保留地址 → 原样返回（降级：邮件仍引用该地址，但不落盘到实例）。
  if (outbound.isBlockedUrlSync(u)) {
    logger.warn('[agent] 邮件图片地址被 SSRF 守卫拒绝，跳过本地化', { url: u.slice(0, 200) });
    return u;
  }
  const name = String((u.split('?')[0].split('/').pop()) || '');
  if (!/^[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp|svg)$/i.test(name)) return u;
  const fp = path.join(UPLOADS_DIR, name);
  try {
    if (fs.existsSync(fp)) return `/api/uploads/${name}`;   // 已本地化过（文件名唯一）→ 跳过下载
    const res = await fetch(u, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return u;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 8 * 1024 * 1024) return u;   // 空 / 过大 → 不落盘
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(fp, buf);
    logger.info('[agent] 邮件图片已本地化（供邮件内嵌）', { name, bytes: buf.length });
    return `/api/uploads/${name}`;
  } catch (e) {
    logger.warn('[agent] 邮件图片本地化失败（保留原地址）', { name, err: String((e && e.message) || e) });
    return u;
  }
}

/**
 * 确保某张图片**本实例自持**，返回 `{ ref, downloaded }`。
 *
 * 与 `localizeImage` 的分工：
 *   · 绝对外链（外站图床）→ 交给 `localizeImage`（含 SSRF 守卫）；
 *   · **相对路径** `/api/uploads/<name>` → 图在**终端**的 uploads 里，本实例本不该有：
 *       - 本机部署：终端已把它同步进实例数据目录（`term-server/brand-assets.cjs`）；
 *       - **远程部署**：目标机本地没有 → 必须由实例**主动从终端拉一次**，否则页面 404 图裂。
 *     拉取走 `TERMINAL_URL`（部署期注入的**受信**配置源，故不再过 SSRF 守卫：
 *     本机容器部署时它是 `host.docker.internal:3200`，会被内网规则误杀）。
 *
 * 幂等：文件名唯一（终端上传时生成）→ 本地已存在即跳过；失败一律降级返回原值。
 */
async function ensureLocalImage(ref) {
  const u = String(ref || '').trim();
  if (!u) return { ref: u, downloaded: false };
  if (/^https?:\/\//i.test(u)) return { ref: await localizeImage(u), downloaded: false };

  const m = /^\/api\/uploads\/([a-z0-9_-]+\.(png|jpg|jpeg|gif|webp))$/i.exec(u);
  if (!m) return { ref: u, downloaded: false };
  const name = m[1];
  if (fs.existsSync(path.join(UPLOADS_DIR, name))) return { ref: u, downloaded: false };
  if (!TERMINAL_URL) return { ref: u, downloaded: false };   // 独立部署（未接终端）→ 无处可拉

  try {
    const res = await fetch(`${TERMINAL_URL}/api/uploads/${name}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ref: u, downloaded: false };
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 8 * 1024 * 1024) return { ref: u, downloaded: false };
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
    logger.info('[agent] 品牌图已从终端拉取到本地', { name, bytes: buf.length });
    return { ref: u, downloaded: true };
  } catch (e) {
    logger.warn('[agent] 品牌图拉取失败（保留相对路径，页面可能 404）', { name, err: String((e && e.message) || e) });
    return { ref: u, downloaded: false };
  }
}

/** 品牌里的图片字段（与终端 `term-server/term-api.cjs` 的 BRAND_IMG_KEYS 保持一致） */
const BRAND_IMG_KEYS = ['console_logo', 'console_login_bg', 'app_logo', 'app_login_bg', 'app_default_bg'];

/**
 * 品牌图本地化（幂等，可反复调用）：把库里品牌引用的图片逐个确保到**本实例** uploads。
 *
 * 为什么独立于「品牌只播种一次」：播种标记一旦置位就永不再写品牌配置，
 * 若首次播种时下载失败（终端临时不可达等），品牌图会**永久缺失** —— 故每次心跳都做一次
 * 存在性检查（已存在即几个 `existsSync`，代价可忽略），缺失才补拉。
 */
async function ensureBrandImagesLocal() {
  let settings = {};
  try {
    settings = (db.getBrandSettings && db.getBrandSettings()) || {};
  } catch { return 0; }
  let n = 0;
  for (const k of BRAND_IMG_KEYS) {
    if (!settings[k]) continue;
    const r = await ensureLocalImage(settings[k]);
    if (r.downloaded) n += 1;
  }
  return n;
}

/**
 * 邮件服务配置继承（SMTP host/port/user/pass/from/secure + 邮件品牌样式 banner/logo/site/语言）。
 *
 * 与品牌同一原则：**只做默认** —— 仅在从未播种过时写一次，此后实例在中台自行管理，
 * 终端再改也不会覆盖（避免踩掉客户在实例里的本地自定义）。
 *
 * 触发点：注册响应 + 每次心跳响应的顶层 `mailConfig`（**刻意不依赖期望配置的版本号** ——
 * 否则实例若在新版 agent 生效前就回执了版本号，此后永远收不到该配置）；期望配置里带 `mail` 段同样走这里。
 *
 * ⚠️ mail_pass 由 db 层自动经 keyvault 加密落库（见 db.cjs 的 MAIL_SECRET_KEYS）。
 */
/**
 * 终端下发工作流的**默认可见范围**（2026-10-18 用户定稿：与中台「新建工作流」一致 = 内测组）。
 * 找不到「内测组」→ 回落到第一个非系统分组；一个用户分组都没有 → public（宁可可见，不让它变孤儿）。
 */
function defAudience() {
  let groups = [];
  try { groups = db.listUserGroups() || []; } catch { groups = []; }
  const internal = groups.find((g) => /内测/.test(String(g.name || '')));
  const pick = internal || groups.find((g) => !g.system);
  if (pick) return { scope: 'group', groupIds: [String(pick.id)], userIds: [] };
  return { scope: 'public', groupIds: [], userIds: [] };
}

/**
 * 把终端分发的内容落成**与实例自建无差别**的数据（2026-10-17 用户定稿）。
 *
 * · **工作流 → `tasks` 表**：`taskId` = 终端内容 id，`session_id` = `zhong_年月日_编码`
 * · **Skill → `skills` 表**、**知识库 → `knowledge_bases` + `knowledge_docs`**（条目级联替换）
 * · **replace 语义**：本次没下发的 → 删掉对应行（撤回即此路径）
 * · **hash 相同 → 跳过**（实例侧编辑不丢；不同才覆盖）。hash 存**独立列** `terminal_hash` ——
 *   塞 data 里会被实例编辑重建对象冲掉，导致终端误判「内容变了」而覆盖实例改动。
 * ⚠️ 中台侧禁止生成 `zhong_` 前缀的 session_id（`db.saveTask` 有硬校验）。
 */
function applyTerminalContent(content) {
  const now = new Date().toISOString();
  const out = { workflows: { upserted: 0, removed: 0 }, skills: { upserted: 0, removed: 0 }, knowledge: { upserted: 0, removed: 0 } };

  // ---- ① 工作流 → `workflows` 表（**新建一份**，与中台「新建工作流」等价）----
  //  2026-10-18 用户定稿：市场下载是「复制一份下来、走新建流程」——
  //    · 落 `workflows` 表 → 中台工作流列表可见、可编辑、用户端按可见范围可见
  //    · 默认可见范围 = 「内测组」（与中台新建工作流一致）
  //    · **一次性**：终端只留下载记录、不可撤回；实例侧这份与终端脱钩（不再同步）
  //    · type 冲突（终端 id 撞上本地已有工作流）→ 追加 -2/-3 保证唯一
  const wfs = (Array.isArray(content.workflows) ? content.workflows : []).filter((w) => w && w.id);
  const aud = defAudience();
  for (const w of wfs) {
    const data = { ...(w.data || {}) };
    const name = String(w.name || w.id);
    // 已下载过（终端记录与实例日志都可能丢）→ 按「来源标记」判重，避免重复建
    // ⚠️ `db.listWorkflows()` 的 `config` 已是**对象**，不是 JSON 字符串 —— 两种都兼容
    const dup = db.listWorkflows().find((x) => {
      try {
        const c = typeof x.config === 'string' ? JSON.parse(x.config || '{}') : (x.config || {});
        return c && c.__fromTerminal === String(w.id);
      } catch { return false; }
    });
    if (dup) continue;
    let type = String(w.id);
    for (let n = 2; db.loadWorkflow(type); n += 1) type = `${w.id}-${n}`;
    const cfg = {
      ...data,
      meta: { ...(data.meta || {}), name },
      audience: data.audience || aud,
      __fromTerminal: String(w.id),   // 溯源标记（不影响编辑；仅用于判重与展示）
    };
    db.saveWorkflow(type, cfg);
    out.workflows.upserted += 1;
    logger.info('[agent] 已把终端工作流复制为本地工作流', { type, name, from: w.id });
  }

  // ---- ② Skill → skills 表 ----
  const sks = (Array.isArray(content.skills) ? content.skills : []).filter((s) => s && s.id);
  const keepSk = new Set(sks.map((s) => String(s.id)));
  for (const s of db.listSkills()) {
    // ⚠️ listSkills() 的输出映射不含 terminal_hash → 必须回查原始行
    if (db.getSkillRaw(s.id)?.terminal_hash && !keepSk.has(String(s.id))) { db.deleteSkill(s.id); out.skills.removed += 1; }
  }
  for (const s of sks) {
    const row = db.getSkillRaw(s.id);
    const hash = s.hash || null;
    if (row && row.terminal_hash && row.terminal_hash === hash) continue;
    db.upsertTerminalSkill({ id: s.id, name: s.name, description: s.description || '', content: s.content || '', enabled: s.enabled !== 0 });
    db.setSkillTerminalHash(s.id, hash);
    out.skills.upserted += 1;
  }

  // ---- ③ 知识库 → knowledge_bases + knowledge_docs（条目级联替换）----
  const kbs = (Array.isArray(content.knowledgeBases) ? content.knowledgeBases : []).filter((k) => k && k.id);
  const keepKb = new Set(kbs.map((k) => String(k.id)));
  for (const k of db.listKnowledgeBases()) {
    // ⚠️ 同上：列表行可能不带 terminal_hash → 回查原始行
    if (db.findKnowledgeBase(k.id)?.terminal_hash && !keepKb.has(String(k.id))) { db.deleteKnowledgeBase(k.id); out.knowledge.removed += 1; }
  }
  for (const k of kbs) {
    const row = db.findKnowledgeBase(k.id);
    const hash = k.hash || null;
    if (row && row.terminal_hash && row.terminal_hash === hash) continue;
    db.upsertTerminalKb({ id: k.id, name: k.name, description: k.description || '', enabled: k.enabled !== 0 });
    db.setKbTerminalHash(k.id, hash);
    for (const d of db.listKnowledgeDocs(k.id)) db.deleteKnowledgeDoc(d.id);
    (Array.isArray(k.docs) ? k.docs : []).forEach((d, i) => {
      db.saveKnowledgeDoc({ id: `tdoc_${k.id}_${i + 1}`, kb_id: String(k.id), title: d.title || '', content: d.content || '', sort_order: i + 1 });
    });
    out.knowledge.upserted += 1;
  }
  return out;
}

async function applyMailConfig(cfg) {
  // 已播种过 → 不再跟随终端（口径：邮件配置**只在新建实例时带过去**，后续任意修改都不影响已有实例）
  if (db.kvGet(K_MAIL_SEEDED)) return false;
  // 2026-10-17：**无论终端此刻有没有配邮件，都先标记已播种**。
  // 原实现是「配置为空就 return、不标记」→ 「新建实例时终端还没配邮件」的实例，
  // 会在终端后续配置好邮件时被心跳/注册响应带上 → 变相成了「后续修改也会影响」。
  db.kvSet(K_MAIL_SEEDED, '1');
  const mailCfg = nonEmpty(cfg);
  if (!Object.keys(mailCfg).length) return false;
  // 邮件里的两张图先**本地化**：图原在终端，实例本地没有 → 邮件无法内嵌 → 收件人图裂
  // （ensureLocalImage 同时覆盖「终端下发相对路径」的场景：远程部署时主动从终端拉一次）
  for (const k of ['mail_banner_url', 'mail_logo_url']) {
    if (mailCfg[k]) mailCfg[k] = (await ensureLocalImage(mailCfg[k])).ref;
  }
  try {
    db.saveMailSettings(mailCfg);
    db.kvSet(K_MAIL_SEEDED, '1');
    logger.info('[agent] 邮件服务配置已继承（只做一次，此后不再跟随终端）', {
      host: mailCfg.mail_host || '', from: mailCfg.mail_from || '', keys: Object.keys(mailCfg).length,
    });
    return true;
  } catch (e) {
    logger.warn('[agent] 邮件服务配置写入失败（不影响运行）', { err: String((e && e.message) || e) });
    return false;
  }
}

/**
 * 用户端对外地址（终端下发，随心跳刷新）。
 * 与「只做默认」不同 —— 它**持续同步**（改 slug / 换端口都要跟）。
 * 未下发（独立部署 / 未配域名）返回空串，中台前端回落到自己的推导。
 */
/**
 * V2.2 · 把内容（工作流 + 它挂载的 Skill / 知识库）**出站**上传到终端。
 *
 * 与心跳**同一套 HMAC 身份**（`JAI_TERMINAL_URL` + 通道密钥）—— 不新增凭据，
 * 也不需要终端反向连实例（维持「目标机只出站」这条底线）。
 *
 * @param {object} payload { workflow, skills[], knowledgeBases[] }
 * @returns {{ ok:boolean, ids?:object, summary?:object, error?:string }}
 */
async function uploadContent(payload) {
  const r = await call('/api/agent/upload-content', payload, { signed: true });
  if (!r.status) return { ok: false, error: r.error || '终端不可达' };
  const j = r.json || {};
  if (r.status < 200 || r.status >= 300) {
    return { ok: false, error: j.error || `终端返回 HTTP ${r.status}` };
  }
  return { ok: true, ids: j.ids || null, summary: j.summary || null, bytes: j.bytes || 0 };
}

/**
 * 工作流市场 · 货架列表（出站 GET 到终端）。
 * GET 无请求体 → 签名对象为空字符串的 sha256（与终端 `/api/agent/release/:file` 同约定）。
 * @returns {{ ok:boolean, items?:Array, error?:string }}
 */
async function marketWorkflows() {
  const r = await call('/api/agent/market/workflows', null, { signed: true, method: 'GET' });
  if (!r.status) return { ok: false, error: r.error || '终端不可达' };
  const j = r.json || {};
  if (r.status < 200 || r.status >= 300) return { ok: false, error: j.error || `终端返回 HTTP ${r.status}` };
  return { ok: true, items: j.items || [] };
}

/**
 * 工作流市场 · 下载一份工作流到本实例（出站 POST 到终端）。
 * 终端侧写 assignment + 记 `download` 动作日志；落地由心跳对账完成（≤60s）。
 * @param {string} contentId 终端内容库中的工作流 id
 * @returns {{ ok:boolean, already?:boolean, error?:string }}
 */
async function downloadMarketWorkflow(contentId) {
  const id = String(contentId || '').trim();
  if (!id) return { ok: false, error: '缺少工作流 id' };
  const r = await call(`/api/agent/market/workflows/${encodeURIComponent(id)}/download`, {}, { signed: true });
  if (!r.status) return { ok: false, error: r.error || '终端不可达' };
  const j = r.json || {};
  if (r.status < 200 || r.status >= 300) return { ok: false, error: j.error || `终端返回 HTTP ${r.status}` };
  return { ok: true, already: !!j.already, downloadId: j.downloadId || id };
}

function appUrl() {
  return String(db.kvGet(K_APP_URL) || '');
}
function applyAppUrl(url) {
  const u = String(url || '').trim();
  if (!u || db.kvGet(K_APP_URL) === u) return false;
  db.kvSet(K_APP_URL, u);
  return true;
}

/**
 * 套餐名（终端下发，随心跳刷新）—— 中台右上角账号名下的标签展示。
 * 与 appUrl 同口径：**持续同步**（终端改绑套餐后下一轮心跳即生效，不必等版本号递增）。
 * 未挂套餐 / 下发空值 → 清掉 kv，标签回落到角色名（管理员 / 普通用户）。
 */
function applyPackageName(name) {
  const v = String(name == null ? '' : name).trim();
  if (v) {
    if (db.kvGet(K_PKG_NAME) === v) return false;
    db.kvSet(K_PKG_NAME, v);
  } else if (db.kvGet(K_PKG_NAME)) {
    db.kvDel(K_PKG_NAME);
  } else {
    return false;
  }
  return true;
}

/** 应用「期望配置」：菜单只读同步 / 品牌只做默认 / admin 模板首建一次 */
function applyConfig(payload, version) {
  if (!payload || typeof payload !== 'object') return false;

  // ① 菜单：以终端为准（只读同步）。写本地清单 + 来源标记（中台侧据此渲染「由终端管理」）
  //   ⚠️ 2026-10-25 修：**空清单 = 未接管**（清标记 + 回落全量白名单），不能当成「启用 0 个菜单」。
  //      原实现把 `[]` 原样写库 → `effectiveConsoleMenus()` 返回空 → 中台所有 requireMenu 403，
  //      表现就是「该功能未在终端平台启用（workflows）」、工作流列表空白、市场下载的内容看不到。
  //      终端侧已同步改为「无套餐 → 下发 null」（term-server/term-api.cjs buildConfigPayload）。
  if (Array.isArray(payload.menus)) {
    const keys = payload.menus.map(String).filter(Boolean);
    if (keys.length) {
      db.kvSet(K_MENU_KEYS, JSON.stringify(keys));
      db.kvSet(K_SOURCE, 'terminal');
    } else {
      db.kvDel(K_MENU_KEYS);
      db.kvDel(K_SOURCE);
      logger.warn('[agent] 终端下发的是空菜单清单 → 按「未接管」处理（否则中台全部菜单会被锁死）');
    }
  } else if (payload.menus === null) {
    // 显式 null = 终端明确不管菜单（未挂套餐 / 未配 menu_keys）→ 清掉旧的接管标记
    db.kvDel(K_MENU_KEYS);
    db.kvDel(K_SOURCE);
  }

  // ①c 中台菜单**顺序 / 自定义名**（2026-10-17；终端全局配置，随配置下发，与套餐无关）
  //     写入实例本地 menu_settings → 中台侧栏与页面标题据此排序 / 改名（空 label = 用 i18n 默认名）
  if (payload.menuSettings && typeof payload.menuSettings === 'object' && !Array.isArray(payload.menuSettings)) {
    const items = Object.entries(payload.menuSettings)
      .map(([key, v]) => ({ key, label: v && v.label, sort: v && v.sort }))
      .filter((x) => x.key);
    if (items.length) {
      db.saveMenuSettings(items);
      // 菜单顺序/名称由终端下发 → 中台「菜单配置」按只读展示（与菜单接管的来源标记同一个键）
      db.kvSet(K_SOURCE, 'terminal');
    }
  }

  // ①d 终端分发内容（V2.2 · 2026-10-17）：工作流 / Skill / 知识库**全部落成与自建无差别的数据**
  //     （工作流→tasks；Skill→skills；知识库→knowledge_bases+knowledge_docs）。
  //     replace 语义（终端撤了 → 删行）；hash 相同则跳过，保住实例侧改动。
  if (payload.content && typeof payload.content === 'object' && !Array.isArray(payload.content)) {
    try {
      const r = applyTerminalContent(payload.content);
      if (r.workflows.upserted || r.workflows.removed || r.skills.upserted || r.skills.removed || r.knowledge.upserted || r.knowledge.removed) {
        logger.info('[agent] 终端分发内容已落地', { ...r });
      }
    } catch (e) {
      logger.warn('[agent] 终端分发内容落地失败（不影响运行）', { err: String((e && e.message) || e) });
    }
  }

  // ①b 套餐：单功能按钮 + 四类配额（2026-10-14）
  //     有 packageId → 覆盖写；无 packageId（终端未挂套餐）→ 清空限制，回到「一律放行 / 不限」，
  //     避免残留旧套餐的约束把实例锁死。
  if (payload.packageId) {
    db.kvSet(K_PKG, String(payload.packageId));
    db.kvSet(K_PKG_NAME, String(payload.packageName || ''));   // 套餐名（中台右上角标签显示）
    db.kvSet(K_FEATURES, JSON.stringify(payload.features || {}));
    db.kvSet(K_QUOTAS, JSON.stringify(payload.quotas || {}));
    logger.info('[agent] 已应用套餐配置', {
      packageId: payload.packageId,
      menus: Array.isArray(payload.menus) ? payload.menus.length : 0,
      features: payload.features || {},
      quotas: payload.quotas || {},
    });
  } else {
    // 未挂套餐：连套餐名一起清掉 → 右上角标签回落到角色名（避免残留旧套餐名误导）
    db.kvDel(K_PKG);
    db.kvDel(K_PKG_NAME);
    db.kvDel(K_FEATURES);
    db.kvDel(K_QUOTAS);
  }

  // ② 品牌：只做默认 —— **只在本地从未被终端播种过时写一次**，此后终端再改也不再同步
  //    （避免踩掉客户在实例里的本地自定义）
  const brand = nonEmpty(payload.brand);
  if (Object.keys(brand).length && !db.kvGet(K_BRAND_SEEDED)) {
    db.saveBrandSettings(brand);
    db.kvSet(K_BRAND_SEEDED, '1');
    logger.info('[agent] 品牌默认值已写入（只做一次，此后不再跟随终端）');
  }

  // ②b 邮件服务配置（SMTP + 邮件品牌样式）：见 applyMailConfig（「只做默认」）。
  //     当前主要由心跳 / 注册响应的顶层 mailConfig 下发；期望配置里若带了 mail 段同样支持。
  if (payload.mail) applyMailConfig(payload.mail);

  // ③ admin 模板：首建写一次（补邮箱等）。账号本身由 auth.ensureAdminSeed 在空表时创建。
  if (payload.adminTemplate && !db.kvGet(K_ADMIN_TPL)) {
    const tpl = payload.adminTemplate;
    const username = String(tpl.username || process.env.JAI_ADMIN_USER || 'admin');
    const admin = db.findConsoleAccountByUsername(username); // 管理员恒为中台账号（2026-10-15 三端独立）
    if (admin) {
      const email = tpl.email ? String(tpl.email).trim() : '';
      if (email && !String(admin.email || '').trim()) {
        db.saveConsoleAccount({ ...admin, email });
        logger.info('[agent] 已按终端模板补写管理员邮箱', { email });
      }
      db.setConsoleMustChange(admin.id, 1); // 首登强制改密
      db.kvSet(K_ADMIN_TPL, '1');
    }
  }

  db.kvSet(K_APPLIED, String(Number(version) || 0));
  // ⚠️ 2026-10-25：这里原先是**无条件** `kvSet(K_SOURCE, 'terminal')` —— 只要收到期望配置就标记
  //    「菜单由终端管理」，导致「终端没管菜单（空清单）」时中台「菜单配置」仍被锁成只读。
  //    现在来源标记只由「菜单接管」/「菜单顺序名称下发」两处设置（见 ①、①c）。
  return true;
}

/** 应用「管理员密码重置」：改密 + 置首登强制改密 */
function applyAdminReset(reset) {
  const pw = String((reset && reset.password) || '');
  if (!pw) return false;
  const username = process.env.JAI_ADMIN_USER || 'admin';
  const admin = db.findConsoleAccountByUsername(username); // 管理员恒为中台账号（2026-10-15 三端独立）
  if (!admin) {
    logger.warn('[agent] 收到管理员重置指令，但实例内找不到该账号', { username });
    return false;
  }
  db.saveConsoleAccount({ ...admin, password_hash: auth.hashPassword(pw) });
  db.setConsoleMustChange(admin.id, 1);
  logger.warn('[agent] 已按终端指令重置管理员密码（首次登录需修改）', { username });
  return true;
}

/** 应用 M4 授权下发包：公钥（轮换）+ 授权文件（仅在 issuedAt 变化时落盘） */
function applyLicense(resp) {
  if (!resp) return false;
  let changed = false;
  if (resp.licensePubKey) {
    try { license.savePublicKey(resp.licensePubKey); } catch { /* 公钥写入失败不阻断 */ }
  }
  if (resp.license && resp.license.sig) {
    const cur = license.loadLicense();
    if (!cur || cur.issuedAt !== resp.license.issuedAt) {
      license.saveLicense(resp.license);
      changed = true;
      logger.info('[agent] 已更新授权文件', { expiresAt: resp.license.expiresAt });
    }
  }
  return changed;
}

/** 本实例当前**实际启用**的菜单（终端下发的清单；未下发 = 空数组 = 全量兜底） */
function effectiveMenuKeys() {
  try {
    const raw = db.kvGet(K_MENU_KEYS);
    if (!raw) return null; // null = 未接管 → 中台按全量展示（兼容独立部署）
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(String) : null;
  } catch {
    return null;
  }
}

/** 配置来源标记：'terminal' = 由终端管理（中台菜单 / 品牌页只读展示） */
function configSource() {
  return db.kvGet(K_SOURCE) || null;
}

/** 上报的「实际态」 */
function collectReport() {
  let licenseState = null;
  try { licenseState = license.status().state; } catch { licenseState = null; }
  return {
    version: instanceVersion(),
    adminEmail: (() => {
      const a = db.findConsoleAccountByUsername(process.env.JAI_ADMIN_USER || 'admin'); // 中台账号（三端独立）
      return a && a.email ? String(a.email) : null;
    })(),
    menus: effectiveMenuKeys() || [],
    configVersion: Number(db.kvGet(K_APPLIED) || 0),
    licenseState,
    health: { status: 'ok', pid: process.pid, uptimeSec: Math.round(process.uptime()) },
    applyResult: null,
  };
}

// ---------------------------------------------------------------------------
// 注册 / 心跳
// ---------------------------------------------------------------------------

/** 首次注册（明文通道密钥）→ 落身份到 kv + 应用返回的期望态 */
async function doRegister() {
  const id = identity();
  if (!id.url || !id.instanceId || !id.channelKey) return false;
  const r = await call('/api/agent/register', {
    instanceId: id.instanceId, channelKey: id.channelKey, version: instanceVersion(),
  }, { signed: false });

  if (r.status === 200 && r.json && r.json.ok) {
    db.kvSet(K_IDENTITY, JSON.stringify({ url: id.url, instanceId: id.instanceId, channelKey: id.channelKey }));
    db.kvSet(K_REGISTERED, new Date().toISOString());
    if (r.json.config) applyConfig(r.json.config, r.json.configVersion);
    if (r.json.mailConfig) await applyMailConfig(r.json.mailConfig);
    if (r.json.appUrl) applyAppUrl(r.json.appUrl);
    // 套餐名：注册即拿到（老实例等下一轮心跳也会补上）
    if ('packageName' in r.json) applyPackageName(r.json.packageName);
    if (r.json.adminReset) applyAdminReset(r.json.adminReset);
    applyLicense(r.json); // M4：注册响应同样带授权包
    logger.info('[agent] 已向终端注册', { instanceName: r.json.instanceName || id.instanceId });
    return true;
  }
  const why = (r.json && r.json.error) || r.error || `HTTP ${r.status}`;
  logger.warn('[agent] 注册失败（将在下个周期重试）', { reason: why });
  return false;
}

/** 一次心跳：上报实际态 → 拿 pendingConfig → 应用 → 回执 */
async function tick() {
  const r = await call('/api/agent/heartbeat', collectReport());

  // 身份失效（终端删除了实例 / 通道密钥变了）→ 清注册标记，下轮尝试重新注册
  if (r.status === 401 || r.status === 404) {
    db.kvSet(K_REGISTERED, '');
    logger.warn('[agent] 心跳被拒（身份无效），将重新注册', { reason: (r.json && r.json.error) || `HTTP ${r.status}` });
    return false;
  }
  if (r.status !== 200 || !r.json || !r.json.ok) {
    lastError = (r.json && r.json.error) || r.error || `HTTP ${r.status}`;
    return false;
  }

  lastError = null;
  let applied = false;
  let adminResetDone = false;

  if (r.json.pendingConfig && r.json.pendingConfig.payload) {
    applied = applyConfig(r.json.pendingConfig.payload, r.json.pendingConfig.configVersion);
    logger.info('[agent] 已应用终端下发的期望配置', { version: r.json.pendingConfig.configVersion });
  }
  // 邮件服务配置：心跳每次实时携带（不依赖版本号）→ 首次收到即继承，之后由实例自行管理
  // ⚠️ applyMailConfig 是 async（内部要把图片下载到本地供邮件内嵌）→ 必须 await
  if (r.json.mailConfig) await applyMailConfig(r.json.mailConfig);
  // 品牌图本地化（幂等，**每次心跳**都查）：本实例必须自持品牌图 ——
  //   本机部署由终端同步进实例数据目录；**远程部署**时目标机没有，由实例主动从终端拉。
  // ⚠️ 不能只在「收到期望配置」那一刻做：心跳大多不带 config（版本一致），那时代码根本不会执行
  //    → 图会一直缺（2026-10-17 实测踩到）。不 await：纯文件操作，已存在时仅几个 existsSync。
  ensureBrandImagesLocal().catch(() => {});
  if (r.json.appUrl) applyAppUrl(r.json.appUrl);
  // 套餐名：每次心跳实时同步（终端改绑套餐 → 下一轮心跳即更新右上角标签）
  if ('packageName' in r.json) applyPackageName(r.json.packageName);
  if (r.json.adminReset) {
    adminResetDone = applyAdminReset(r.json.adminReset);
  }
  applyLicense(r.json); // M4：授权文件 / 公钥随心跳下发（续期即恢复）

  // 回执：告知「已应用版本」（终端据此标记对账完成；未应用的差异下轮还会下发）
  await call('/api/agent/apply-result', {
    configVersion: Number(r.json.configVersion) || 0,
    ok: true,
    adminResetDone,
  });
  return applied || adminResetDone;
}

async function run() {
  if (busy) return;
  busy = true;
  try {
    if (!db.kvGet(K_REGISTERED)) {
      const ok = await doRegister();
      if (!ok) return;
    }
    await tick();
  } catch (err) {
    lastError = String((err && err.message) || err);
    logger.warn('[agent] 心跳循环异常', { err: lastError });
  } finally {
    busy = false;
  }
}

/** 启动 Agent（`server/index.cjs` 在 listen 后调用）。未配置终端地址 → 静默不启动。 */
function start() {
  if (started) return;
  const id = identity();
  if (!id.url) {
    logger.info('[agent] 未配置 JAI_TERMINAL_URL → 实例 Agent 未启用（独立部署模式）');
    return;
  }
  started = true;
  logger.info('[agent] 实例 Agent 已启用', { terminal: id.url, intervalMs: INTERVAL_MS });
  run();
  timer = setInterval(run, INTERVAL_MS);
  if (timer.unref) timer.unref(); // 不阻塞进程退出（server 在 listen，进程自然存活）
}

/** 立即同步一次（供手动触发 / 自测；不依赖定时器已启动） */
async function syncNow() {
  await run();
  return status();
}

function status() {
  const inst = identity();
  return {
    enabled: started,
    terminalUrl: inst.url || null,
    instanceId: inst.instanceId || null,
    registeredAt: db.kvGet(K_REGISTERED) || null,
    appliedVersion: Number(db.kvGet(K_APPLIED) || 0),
    configSource: configSource(),
    menuKeys: effectiveMenuKeys(),
    appUrl: appUrl(),          // 终端下发的用户端地址（中台「打开用户端」按钮用；空 = 未下发）
    lastError,
    intervalMs: INTERVAL_MS,
  };
}

module.exports = {
  start, syncNow, status, appUrl,
  effectiveMenuKeys, configSource,
  uploadContent,   // V2.2 · 内容上传到终端（工作流 + 引用的 Skill / 知识库）
  marketWorkflows,        // 工作流市场 · 货架列表（出站 GET）
  downloadMarketWorkflow, // 工作流市场 · 下载到本实例
  __internals: { signBase, applyConfig, applyMailConfig, applyAppUrl, applyPackageName, applyAdminReset, identity, collectReport, applyTerminalContent },
};
