/**
 * pickai.work · 共享服务（独立进程）· HTTP API 入口
 * 职责：独立于任何前端（用户端 app / 中台 console 共用），监听 3101
 * 路由（对齐原 vite 中间件契约，前端零改动）：
 *   GET  /api/meta                应用类型 + 行业模板
 *   POST /api/session             创建对话会话 → 返回第一题
 *   POST /api/chat                提交答案 → 下一题 / 收敛
 *   POST /api/chat/undo           回退上一步
 *   POST /api/prd                 C2 生成 PRD（可带 edits 改名）
 *   POST /api/prd/confirm         用户确认 → 双锁定
 *   POST /api/build               启动 build（C3-C6 管线）
 *   GET  /api/build/:id           查任务状态
 *   POST /api/build/:id/stop      停止
 *   POST /api/build/:id/accept    验收
 * 运行：node server/index.cjs（或 npm start）
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const c2 = require('../engines/c2-prd');
const artifacts = require('../engines/artifacts/index'); // v3 产出物注册表（/api/meta 下发用）
const qb = require('./question-bank.cjs');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const admin = require('./admin-api.cjs');
const adminB = require('./admin-b.cjs');
const aiTest = require('./ai-test.cjs'); // AI 测试通道：以「AI 测试组」真实账号身份跑用户端完整流程
const { createSession, handleAnswer, nextStep, undo, buildAnswerJson, clarifySlotCatalog } = require('./c1-mock.cjs');
const llm = require('./llm.cjs');
const docParse = require('./doc-parse.cjs');
const build = require('./build-orchestrator.cjs');
const projectRepo = require('./project-repo.cjs'); // 项目仓库层（2026-10-25 仓库化）：版本线 / diff 摘要
const agent = require('./agent.cjs'); // V2.0 M3：实例侧 Agent（出站心跳；未配置 JAI_TERMINAL_URL 时不启动）
const byok = require('./byok.cjs');
const emailCode = require('./email-code.cjs');
const captcha = require('./captcha.cjs');
const contentGuard = require('./content-guard.cjs'); // 统一敏感词库：中台改词后清缓存即时生效
const ticket = require('./ticket.cjs'); // 工单模块（提交 / 状态流转）
const sse = require('./sse.cjs'); // SSE 推送（工单事件实时下发；零依赖）
const announce = require('./announce.cjs'); // 公告（富文本 + 定向推送 + 撤回）
const { guard, rateLimit } = require('./guard.cjs'); // 鉴权/限流守卫：收编 53 处鉴权样板（限流桶内部驱动 rate-limit.cjs）
const { sendJson, readBody, errorResponse } = require('./http-kit.cjs'); // HTTP 基础件：请求体限长 + 统一错误响应
const logger = require('./logger.cjs'); // 结构化日志 + traceId（R-3）
const gc = require('./gc.cjs'); // 产物 GC + 用户配额（R-2）
const harden = require('./harden.cjs'); // 安全 P0 · H-7：数据目录权限收紧（Linux）
const license = require('./license.cjs'); // V2.0 M4：实例侧授权（验签 / 四态 / 防回拨）
const perms = require('./perms.cjs'); // V2.0 套餐：动作权限守卫 + 三类配额（未挂套餐一律放行）
const keyvault = require('./keyvault.cjs'); // 安全 N-1：工单附件 URL 签名校验
const { buildVersionMap } = require('./version.cjs'); // 版本号补算（与打包命名 / 中台任务总览同口径）
const preview = require('./preview.cjs'); // 产物预览服务（2026-10-27）：独立端口只读托管，票据鉴权

const PORT = process.env.JAI_SERVER_PORT || 3101;

// 项目「一句话描述」最长字数（首页卡片 / 项目详情页超出显示省略号；服务端同步截断兜底）
const PROJECT_DESC_MAX = 100;

// ---- 用户置顶项目（首页左栏「我的项目」）----
// 置顶作用于**整个项目**（同名项目 = 一个项目，其全部版本一起置顶），按用户隔离存 kv。
// 只存项目名数组：项目名即前端的分组键，无需额外表；项目删除时会同步清理，避免残留。
const pinnedKvKey = (userId) => `pinned_projects:${userId}`;
function pinnedProjectsOf(user) {
  try {
    const raw = db.kvGet(pinnedKvKey(user.id));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch { return []; }
}
/** 置顶 / 取消置顶一个项目（幂等）。返回最新置顶列表。 */
function setPinnedProject(user, name, pinned) {
  const n = String(name || '').trim();
  if (!n) return { ok: false, status: 400, error: '项目名不能为空' };
  const cur = new Set(pinnedProjectsOf(user));
  if (pinned) cur.add(n); else cur.delete(n);
  const list = [...cur];
  db.kvSet(pinnedKvKey(user.id), JSON.stringify(list));
  return { ok: true, pinnedProjects: list };
}

// 安全 P0 · H-7：先把数据目录权限收紧（.secret / DB → 0600）；非 Linux 或非属主静默跳过
harden.hardenDataDir(require('./paths.cjs').DATA_DIR);

// 首次启动建种子管理员 + 内置敏感词基础词库
auth.ensureAdminSeed();
auth.ensureAdminEmail();
adminB.seedDefaultWordsIfEmpty();
ticket.startDigestScheduler(); // 工单汇总定时器（09:00/21:00 锚点；未配 notifyEmail 时静默跳过）
// B4：行业模板首次播种（把内置清单落库；仅一次 —— 之后中台可自由增删改，删除不复活）
db.seedIndustryTemplatesIfEmpty(qb.TEMPLATES);
// 注：2026-10-02 决定不做「模板 → 工作流」自动迁移，子工作流由管理员在「工作流」页自行创建
// （中台工作流编辑器可设置「归属大类」，建好即出现在用户端向导第 2 步）。

// B-101：sessions 落库。Map 为运行时缓存，miss 时从 db 惰性加载回填
const sessions = new Map();

/**
 * 归属用户 id 解析（安全 P0 · C-1）
 * 优先 `meta.userId`（服务端在 /api/session 从 token 写入，客户端无法伪造）；
 * 仅当缺失时（修复前创建的存量会话）才按历史落库的 username 反查一次兜底。
 * ⚠️ 任何「决定用谁的 Key / 这条数据归谁」的判断都必须走这里或 sessionOwnerId()，
 *    绝不能再直接采信请求体里的 username。
 */
function resolveOwnerId(meta) {
  if (!meta) return null;
  if (meta.userId) return String(meta.userId);
  if (meta.username) {
    const u = db.findUserByUsername(meta.username);
    if (u) return String(u.id);
  }
  return null;
}

/**
 * 取会话归属 userId，并对存量会话做一次惰性迁移（把 username 固化为服务端 userId）。
 * 迁移后归属判定完全基于服务端 userId：修复前「伪造 username 建出的存量会话」，
 * 迁移后归属仍是那个 username 对应的真实用户 —— 攻击者以自己身份登录也通不过校验。
 */
function sessionOwnerId(session) {
  if (!session || !session.meta) return null;
  if (session.meta.userId) return String(session.meta.userId);
  const u = session.meta.username ? db.findUserByUsername(session.meta.username) : null;
  if (!u) return null;
  session.meta.userId = String(u.id);
  try { db.saveSession(session); } catch { /* 迁移落库失败不影响本次校验 */ }
  return String(u.id);
}

/** 会话是否归属当前登录用户（C-1 归属校验统一入口） */
function ownsSession(session, user) {
  if (!session || !user) return false;
  const ownerId = sessionOwnerId(session);
  return !!ownerId && String(user.id) === ownerId;
}

/** 任务是否归属当前登录用户（C-2；userId 优先，存量任务回退 sessionUsername） */
function ownsTask(task, user) {
  if (!task || !user) return false;
  if (task.userId) return String(task.userId) === String(user.id);
  return !!task.sessionUsername && task.sessionUsername === user.username;
}

function isAdminUser(user) {
  return !!(user && user.role === 'admin');
}

/**
 * 任务对外视图（C-2 裁剪）：剥离服务器绝对路径；演示账号口令仅任务所有者/管理员可见。
 * 防止批量枚举 taskId 拿到他人交付物的后台口令（审计 C-2）。
 */
/**
 * AI 需求理解总结 → { text }。
 * 分节与字段由 AI 按本次需求实际内容自适应决定（文档类不该出现「给谁用/技术说明/页面清单」），
 * 不套固定模板；内容只取自 answerJson 用户原话（+ 可选的需求书骨架）。
 *
 * @returns {{ view: object|null, error: object|null }}
 *   · view 非空            = AI 生成成功
 *   · error 非空           = 本轮「本应由 AI 生成但失败」（连接中断/超时/返回不可用）
 *                            → 前端必须**就地报错并给重试入口，不得展示任何兜底内容**
 *   · view、error 皆为 null = 本来就不需要 AI（未配 Key）→ 走固定格式属正常路径
 */
async function aiSummaryView(session, caller, skeletonText) {
  // 无可用 Key = 生成不了 AI 摘要 → **显式报错**（绝不返回 {view:null,error:null} 让前端静默回退固定格式兜底）
  if (!caller) {
    console.log('[summaryView] 无可用 LLM Key → 报错');
    return { view: null, error: { code: 'NO_LLM_KEY', message: '未配置可用的模型 Key，请先绑定后再试' } };
  }
  try {
    // 素材：用户按问题逐条给出的回答（带问题文本；存量无 q 时只给答案内容）
    const lines = [];
    for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
      for (const [k, v] of Object.entries(session.answerJson?.[sec] || {})) {
        if (!v) continue;
        const ans = v.raw
          || (Array.isArray(v.labels) && v.labels.length ? v.labels.join('、') : '')
          || (Array.isArray(v.value) && v.value.length ? v.value.join('、') : '')
          || '';
        if (!ans || ans === 'undefined' || /^custom$/i.test(String(v.label || ''))) continue;
        lines.push(v.q ? `${v.q} → ${ans}` : `· ${ans}`);
      }
    }
    const out = await caller([
      `用户${session.answerJson?.meta?.nickname || ''}刚和你聊完一个需求，项目「${session.answerJson?.meta?.project_name || '未命名'}」。`,
      '',
      '【用户逐条表达的内容】（问题 → 用户回答；没有问题的行是用户自己说的话）',
      lines.join('\n').slice(0, 3000),
      '',
      '【已确定的项目背景】（属于流程信息，不要写进总结正文）',
      `类型：${session.answerJson?.meta?.type_name || session.meta?.type || '-'}；迭代自：${session.meta?.iterateOf ? '已有项目（本轮是改版）' : '全新项目'}`,
      skeletonText ? `\n【已生成的需求书骨架（仅供你理解，格式固定）】\n${String(skeletonText).slice(0, 2000)}` : '',
      '',
      '请你**真正理解这个需求**后，写一段「需求理解总结」给用户看，让他一眼确认「你要做的是不是我以为的那个」。',
      '写作要求（务必遵守）：',
      '1. **写成连贯的整篇内容**，像一份需求复述：可以分 2-4 个小标题，但每节是用**自然语言段落**讲述，',
      '   **禁止**使用「字段：值」「XX：YY」这种清单式罗列，也不要逐条复述我的回答。',
      '2. **做归纳与判断，不要照抄**：把零散的回答串成一份说得通的需求，说清「这东西是干什么的、给谁用、核心要做什么、有什么约束/偏好」。',
      '3. 不同项目自然不同：写文档类需求就不要提「页面/技术架构/服务器」之类；做网站或工具才谈这些。',
      '4. 严格基于我说的内容推断，**不要编造**我没提过的功能。',
      '5. 用第二人称「你」来称呼用户，400-600 字，段间空行；小标题用「## 标题」标注。',
      '6. 只输出正文，不要任何解释、不要代码块包裹。',
    ].join('\n'), { maxTokens: 1600, temperature: 0.5, timeout: 60000 });
    const text = typeof out === 'string' ? out : (out?.text || '');
    const clean = String(text).trim().replace(/^```[a-z]*\n?|\n?```$/g, '');
    if (clean.length < 60) {
      console.log('[summaryView] AI 返回过短：', clean.slice(0, 100));
      return { view: null, error: { code: 'LLM_BAD_RESPONSE', message: '模型返回内容不完整' } };
    }
    console.log(`[summaryView] AI 生成成功：${clean.length} 字`);
    return { view: { text: clean }, error: null };
  } catch (e) {
    console.log('[summaryView] AI 生成失败：', e?.message || String(e));
    return { view: null, error: { code: 'LLM_UNAVAILABLE', message: e?.message || String(e) } };
  }
}

function taskView(task, user) {
  if (!task) return task;
  const out = { ...task };
  // 不对外暴露服务器绝对路径；存量任务（无 packageName）用 basename 兜底补上，
  // 保证前端「项目文件」区块仍能显示文件名并下载。
  if (!out.packageName && task.packagePath) out.packageName = path.basename(task.packagePath);
  delete out.packagePath;
  if (!(ownsTask(task, user) || isAdminUser(user))) delete out.credentials;
  return out;
}

// F 主线：按会话归属用户解析 LLM caller
// D5 定盘：用户端仅用该用户自己的 BYOK，无 Key → null 走规则版（不消耗平台兜底 Key）
// nodeKey：工作流节点级注入（'chat' 对话人设 / 'prd' 需求书润色）——提示词覆盖 + skill 挂载
// ⚠️ C-1：归属一律走 resolveOwnerId（服务端判定），不再按客户端传入的 username 取 Key
function callerFor(meta, nodeKey) {
  try {
    const caller = llm.makeCaller(resolveOwnerId(meta), { byokOnly: true });
    if (!caller || !nodeKey) return caller;
    const wf = build.getWorkflowConfig(meta?.type || 'site');
    const x = build.llmNodeExtras(nodeKey, wf, meta?.output);
    // B13：知识库跟在 Skill 之后追加（Skill 定「怎么做」，知识库给「依据什么」）
    const append = [
      x.skillText,
      x.knowledgeText
        ? `## 参考资料（知识库）\n请据此作答、不要编造；若与上面的领域知识包冲突，以领域知识包为准。\n${x.knowledgeText}`
        : '',
    ].filter(Boolean).join('\n\n');
    if (!x.override && !append) return caller;
    const wrapped = (prompt, opts = {}) => caller(prompt, {
      ...opts,
      ...(x.override ? { systemPrompt: x.override } : {}),
      ...(append ? { systemAppend: append } : {}),
    });
    wrapped.config = caller.config;
    return wrapped;
  } catch {
    return null;
  }
}

/**
 * 项目重名检查（同一用户维度）—— true = 该用户名下已存在同名项目。
 *
 * 为什么必须拦：项目身份在「版本号」体系里用的是 **项目名 + 用户** 而不是 taskId
 * （`db.countTasksByName` / `version.cjs` 的 `buildVersionMap` 都按这个 key 分组），
 * 所以两个**不同**的项目一旦同名，就会被当成「同一个项目的不同版本」：
 * 版本号互相顶掉、项目列表里看起来像同一个项目的两版，用户视角就是「数据混在一起」。
 * 与其事后区分，不如在创建时不允许同名（用户 2026-10-06 定盘）。
 *
 * 归属判定与 `/api/my/tasks` 同口径：优先 task.userId（权威），存量任务回退 sessionUsername。
 */
function projectNameTaken(name, user) {
  const n = String(name || '').trim();
  if (!n || !user) return false;
  return db.loadTasks().some((t) => {
    if (String(t.projectName || '') !== n) return false;
    if (t.userId) return String(t.userId) === String(user.id);
    return String(t.sessionUsername || '') === String(user.username || '');
  });
}

/** 工单评论按 ticket_id 分组（列表页一次性取回再分组，避免逐条查询） */
function groupCommentsByTicket() {
  const map = new Map();
  for (const c of db.listAllTicketComments()) {
    if (!map.has(c.ticket_id)) map.set(c.ticket_id, []);
    map.get(c.ticket_id).push(c);
  }
  return map;
}

/** 是否有「用户尚未查看的管理员回复」：最后一条评论来自 admin，且晚于用户上次查看时间 */
function hasUnreadReply(ticket, comments) {
  const list = Array.isArray(comments) ? comments : [];
  if (!list.length) return false;
  const last = list[list.length - 1];
  if (!last || last.author_role !== 'admin') return false;
  const seen = ticket && ticket.user_read_at ? String(ticket.user_read_at) : '';
  return !seen || String(last.created_at || '') > seen;
}

function getSessionSafe(sessionId) {
  if (sessions.has(sessionId)) return sessions.get(sessionId);
  const s = db.loadSession(sessionId);
  if (s) sessions.set(sessionId, s);
  return s || null;
}

/**
 * 原项目摘要（继续迭代用）：把上一版的 PRD 压成几行，让 AI 知道「这个项目现在长什么样」，
 * 才有可能只改该改的地方。仅作提示词上下文，不参与生成结构。
 */
function summarizePrdForIterate(task) {
  const prd = task && task.prd;
  if (!prd) return null;
  const nameOf = (x) => (x && (x.name || x.title || x.file || x.id)) || '';
  const pages = (prd.pages || []).map(nameOf).filter(Boolean).slice(0, 12);
  const feats = (prd.features || []).map(nameOf).filter(Boolean).slice(0, 12);
  const lines = [`项目：${task.projectName || '未命名'}`];
  if (pages.length) lines.push(`现有页面：${pages.join('、')}`);
  if (feats.length) lines.push(`现有功能：${feats.join('、')}`);
  const desc = prd.project?.desc || prd.project?.description;
  if (desc) lines.push(`一句话简介：${String(desc).slice(0, 120)}`);
  return lines.join('\n');
}

// readBody / sendJson 已收编到 server/http-kit.cjs
// （readBody 现在带请求体大小上限 8MB；sendJson 保持原契约）

// CORS：开发模式默认允许前端 dev server（5175 app / 5180 console）跨端口访问；
// 部署到服务器时用 JAI_CORS_ORIGINS 追加（逗号分隔，如 https://erp.example.com,https://center.example.com）
// M-⑦（2026-10-07）：**生产模式不再默认信任 localhost** —— 生产必须由 JAI_CORS_ORIGINS 显式声明，
// 否则本机页面/开发工具会被当作可信来源（虽用 Bearer token 不用 Cookie，风险有限，但属该清理的默认值）。
const IS_PROD = process.env.NODE_ENV === 'production' || process.env.JAI_PROD === '1';
const DEV_CORS_ORIGINS = [
  'http://localhost:5175', 'http://localhost:5180', 'http://127.0.0.1:5175', 'http://127.0.0.1:5180',
];
const CORS_ORIGINS = new Set([
  ...(IS_PROD ? [] : DEV_CORS_ORIGINS),
  ...(process.env.JAI_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
// M-⑥（2026-10-11）：token 滑动续期经响应头下发 → 跨域读取必须显式暴露该头，否则前端拿不到。
const EXPOSED_HEADERS = 'X-Renewed-Token';
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  }
}
// M-A（2026-10-11 复审）：生产若仍信任 localhost，说明 `NODE_ENV`/`JAI_PROD` 没设（部署模板曾遗漏）→ 启动即告警
if (IS_PROD === false) {
  const devTrusted = [...CORS_ORIGINS].filter((o) => /localhost|127\.0\.0\.1/.test(o));
  if (devTrusted.length) {
    console.warn(`[安全] 当前非生产模式，CORS 信任本机来源：${devTrusted.join(', ')}`
      + ' —— 若这是生产部署，请在服务环境里设置 NODE_ENV=production（或 JAI_PROD=1）。');
  }
}

// ---- 极简 TTL 内存缓存（P-3）----
// 用途：**全局**只读、变更极少、读取频繁的配置（品牌 / 菜单）。
// TTL 兜底 + 写入口显式失效（见 /admin/brand、/admin/menus 的 POST 路由）。
// ⚠️ 不要用于随用户变化的接口 —— 如 /api/meta 按 audience/分组过滤，缓存会串号。
const TTL_MS = 10_000;
const ttlStore = new Map();
function ttlCached(key, producer, ttlMs = TTL_MS) {
  const hit = ttlStore.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttlMs) return hit.value;
  const value = producer();
  ttlStore.set(key, { at: now, value });
  return value;
}
function invalidateTtl(prefix) {
  for (const k of [...ttlStore.keys()]) {
    if (k === prefix || k.startsWith(`${prefix}:`)) ttlStore.delete(k);
  }
}

/**
 * M4-05 · 登录守卫（**双拦**：中台 + 用户端共用 /auth/login 与 /auth/login-code）。
 * 锁定态 → 拒绝登录，且**返回「授权到期」而不是「密码错误」**（设计说明 §5.2）。
 * ⚠️ 服务继续运行、不锁库、不删数据；续期后立即恢复。
 */
function licenseLockResponse(res) {
  const st = license.status();
  if (st.state !== 'locked') return false;
  sendJson(res, {
    error: st.message || '授权已到期，请联系管理员续期',
    code: 'LICENSE_LOCKED',
    expiresAt: st.expiresAtText || null,
  }, 403);
  return true;
}

/**
 * M4-05 · 宽限只读门禁：宽限期内**能登录、能看、不能新建 / 生成**。
 * 用于用户端的创建与生成类写接口（会话 / 对话 / PRD / 构建）。
 */
function licenseWriteBlocked(res) {
  const st = license.status();
  if (st.state === 'locked') {
    sendJson(res, { error: st.message || '授权已到期，请联系管理员续期', code: 'LICENSE_LOCKED' }, 403);
    return true;
  }
  if (st.state === 'grace') {
    sendJson(res, {
      error: '授权已到期（宽限期）：当前可登录查看，但不能新建项目或生成内容，请联系管理员续期',
      code: 'LICENSE_GRACE_READONLY',
      expiresAt: st.expiresAtText || null,
    }, 403);
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);
  // 预检
  if (req.method === 'OPTIONS') return res.end();

  const url = req.url || '/';
  // 健康检查
  if (url === '/health' && req.method === 'GET') {
    return sendJson(res, { ok: true, service: 'jai-work-server', time: new Date().toISOString() });
  }

  const pathname = url.split('?')[0];
  const apiPrefix = '/api';

  // 请求级追踪 id（R-3）：5xx 响应会回传它，日志里也带它 → 用户报错可精确定位到那一条。
  const traceId = logger.traceId();
  req.traceId = traceId;

  try {
    // 非 /api 一律 404（静态文件由各前端 dev server / 部署服务器负责）
    if (!pathname.startsWith(apiPrefix)) {
      return sendJson(res, { error: `未知路径 ${pathname}` }, 404);
    }
    const p = pathname.slice(apiPrefix.length) || '/';

    // GET /api/meta
    if (p === '/meta' && req.method === 'GET') {
      // 应用类型卡片文案：内置 + 中台工作流模块的覆盖值（中台改文案 → 用户端卡片实时更新）
      // 注意：迭代工作流（继续迭代）不是「新建项目」入口，必须从向导首屏隐藏——
      // 它只由「我的项目 → 项目详情 → 继续迭代」触发，否则用户新建时会看到一张无从下手的卡片。
      // v3：按 status + audience 过滤 —— 草稿/禁用不下发；未登录只下发 public，登录后按角色/用户匹配。
      return sendJson(res, {
        appTypes: admin.appTypesWithOverrides(auth.optionalUser(req)).filter((x) => x.key !== build.ITERATE_MODE),
        // 2026-10-02 决定：行业模板体系废弃 —— 具体场景改由「自建工作流」承载（工作流直接出现在首屏卡片）。
        // 恒返回空对象：用户端向导第 2 步按 `length > 0` 判定，无选项即自动跳过；
        // 保留该字段只为兼容前端读取（`meta.templates[key]`），后续做「工作流分组」时一并清理。
        templates: {},
        // v3：产出物形态清单（id → 名称），供用户端展示「将交付」并让用户选一种（见 §2.4）
        artifacts: artifacts.selectable().map((a) => ({ id: a.id, label: a.label, kind: a.kind })),
      });
    }

    // GET /api/license/status（授权状态：供中台横幅 / 登录页提示；无需登录 —— 登录页也要显示到期原因）
    if (p === '/license/status' && req.method === 'GET') {
      return sendJson(res, { ok: true, license: license.publicStatus() });
    }

    // ---- 套餐动作权限守卫（2026-10-14，统一入口）----
    // 按「路径 → 菜单 + method/末段 → 动作」拦截写请求（POST/DELETE）。
    // 未挂套餐的实例（独立部署）一律放行；未登记的路径不拦 —— 绝不误伤既有接口。
    if ((req.method === 'POST' || req.method === 'DELETE') && !perms.guardWrite(req, res, p)) return;

    // ---- V2-M4-12 · 中台宽限只读（设计说明 §5.4.1 缺口 1）----
    // 宽限期内中台只读：保留查看与导出，拦截全部 POST / DELETE。
    // ⚠️ 不锁中台登录（与「能登录、能看」口径一致）；锁定态行为不变（登录已被 licenseLockResponse 拦）。
    // ⚠️ 放行 `/admin/agent/*` —— 它是终端下发配置与授权的**恢复链路**，
    //    拦了会导致「续期后无法恢复」（宽限期死锁），因此必须放行。
    if ((req.method === 'POST' || req.method === 'DELETE')
        && p.startsWith('/admin/') && !p.startsWith('/admin/agent/')) {
      if (licenseWriteBlocked(res)) return;
    }

    // GET /api/auth/me（token 校验，返回当前用户 + 账号语言偏好）
    if (p === '/auth/me' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const lang = db.getUserLang(a.user.id) || 'zh';
      const prefs = db.getUserPrefs(a.user.id);
      return sendJson(res, { ok: true, user: { ...db.publicUser(a.user), lang, prefs } });
    }

    // GET /api/admin/agent/status —— 实例 Agent 状态（是否接入终端 / 已应用配置版本 / 实际启用菜单）
    if (p === '/admin/agent/status' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      // perms：套餐下发的动作权限 + 三类配额（含当前用量），供中台按权限渲染按钮 / 展示配额
      return sendJson(res, { ok: true, agent: agent.status(), configSource: agent.configSource(), perms: perms.status() });
    }

    // POST /api/admin/agent/sync —— 立即与终端同步一次（不等心跳周期）
    if (p === '/admin/agent/sync' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const st = await agent.syncNow();
      return sendJson(res, { ok: true, agent: st });
    }

    // GET /api/events SSE 推送（工单新消息/新工单/状态变化）
    // ⚠️ EventSource 不能自定义请求头 → token 走 query（?token=xxx），仅本端点如此
    // ⚠️ 必须写在 405 守卫之前（GET 前置硬规范）
    if (p === '/events' && req.method === 'GET') {
      if (!sse.enabled()) return sendJson(res, { error: 'SSE 已关闭' }, 501);
      if (!req.headers.authorization) {
        const tk = new URL(req.url, 'http://localhost').searchParams.get('token') || '';
        if (tk) req.headers.authorization = `Bearer ${tk}`;
      }
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      return sse.handle(req, res, a.user);
    }
    // GET /api/admin/announcements 公告列表（中台，含撤回记录）
    if (p === '/admin/announcements' && req.method === 'GET') {
      const a = guard(req, res, 'menu:announcements');
      if (!a.ok) return;
      return sendJson(res, { ok: true, announcements: announce.listForAdmin() });
    }
    // GET /api/announcements 我的公告（用户端消息中心；撤回不可见）
    if (p === '/announcements' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const list = announce.listForUser(a.user);
      return sendJson(res, { ok: true, announcements: list, unread: list.filter((x) => !x.read).length });
    }

    // POST /api/me/avatar 更换头像（登录；body: { dataUrl } base64 图片 ≤2MB → 落 uploads + users.avatar）
    // 注意：此处在全局 readBody 之前，需自行读取 body
    if (p === '/me/avatar' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const meBody = await readBody(req);
      const up = admin.uploadBrandImage(meBody.dataUrl, 'avatar');
      if (!up.ok) return sendJson(res, { error: up.error }, up.status || 400);
      db.saveUser({ ...a.user, avatar: up.url });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
    }

    // POST /api/me/username 修改用户名（登录；body: { username }）
    // 2026-10-05 字段合并：用户名即展示名（原 nickname 已移除）。用户名同时是登录名与归属依据，
    // 因此改名必须校验：2-20 字、字符集、**全局唯一**（跨用户端/中台两表查重）。
    if (p === '/me/username' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const meBody = await readBody(req);
      const next = String(meBody.username || '').trim();
      if (next.length < 2 || next.length > 20) return sendJson(res, { error: '用户名需 2-20 个字符' }, 400);
      if (!/^[\w\u4e00-\u9fa5.@-]+$/.test(next)) return sendJson(res, { error: '用户名含不支持的字符（可用中英文、数字、. _ - @）' }, 400);
      if (next !== a.user.username) {
        // 按所属端查重（2026-10-15 三端独立：对端同名账号不再挤占本端）
        const isConsole = a.user.role === 'admin';
        const dup = isConsole ? db.findConsoleAccountByUsername(next) : db.findUserByUsername(next);
        if (dup && String(dup.id) !== String(a.user.id)) return sendJson(res, { error: '该用户名已被占用' }, 409);
      }
      db.saveUser({ ...a.user, username: next });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
    }

    // POST /api/me/background 自定义界面背景（登录；body: { dataUrl?, opacity?, barOpacity?, versOpacity?, detailOpacity?, none? })
    //   none=true：明确不使用背景图（存哨兵 'none'，优先级高于平台默认）
    //   dataUrl 字段存在：有值=上传新图，空串/null=清除背景（回平台默认）；字段不存在=背景不动
    //   opacity / barOpacity / versOpacity / detailOpacity 字段存在：0-100 数字/字符串（钳位存储），null=恢复默认；字段不存在=不动
    //     · opacity       = 背景图本身的不透明度
    //     · barOpacity    = 首页「我的项目」栏底色不透明度
    //     · versOpacity   = 首页「版本」栏底色不透明度（两者空 = 100 即不透明）
    //     · detailOpacity = 首页右栏「版本详情 / 新建表单」底色不透明度（同上）
    if (p === '/me/background' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const meBody = await readBody(req);
      let url = a.user.background || null;
      if (meBody.none === true) {
        url = 'none';
      } else if (Object.prototype.hasOwnProperty.call(meBody, 'dataUrl')) {
        url = null;
        if (meBody.dataUrl && meBody.dataUrl !== 'none') {
          const up = admin.uploadBrandImage(meBody.dataUrl, 'userbg');
          if (!up.ok) return sendJson(res, { error: up.error }, up.status || 400);
          url = up.url;
        }
      }
      // 三个透明度字段走同一套解析：不存在=不动；null/''=清回默认；数字=钳位 0-100 存字符串
      const readPct = (key) => {
        if (!Object.prototype.hasOwnProperty.call(meBody, key)) return { has: false, val: undefined };
        const raw = meBody[key];
        if (raw == null || raw === '') return { has: true, val: null };
        const n = Math.round(Number(raw));
        if (!Number.isFinite(n)) return { has: true, bad: true };
        return { has: true, val: String(Math.min(100, Math.max(0, n))) };
      };
      const opR = readPct('opacity');
      const barR = readPct('barOpacity');
      const versR = readPct('versOpacity');
      const detR = readPct('detailOpacity');
      if (opR.bad || barR.bad || versR.bad || detR.bad) return sendJson(res, { error: '透明度格式不正确（0-100）' }, 400);
      db.saveUser({
        ...a.user,
        background: url,
        bg_opacity: opR.has ? opR.val : (a.user.bg_opacity || null),
        bar_opacity: barR.has ? barR.val : (a.user.bar_opacity || null),
        vers_opacity: versR.has ? versR.val : (a.user.vers_opacity || null),
        detail_opacity: detR.has ? detR.val : (a.user.detail_opacity || null),
      });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
    }

    // ---- 中台管理 API（admin token）----
    // GET /api/admin/tasks 任务总览
    if (p === '/admin/tasks' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, tasks: admin.listTasks() });
    }
    // GET /api/admin/tasks/:id 详情
    const adminTaskGet = /^\/admin\/tasks\/([^/]+)$/.exec(p);
    if (adminTaskGet && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const detail = admin.taskDetail(adminTaskGet[1]);
      if (!detail) return sendJson(res, { error: '任务不存在' }, 404);
      return sendJson(res, { ok: true, task: detail });
    }
    // GET /api/admin/users 用户列表
    if (p === '/admin/users' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      // 空间占用（用户管理页「空间余量」列）：一次遍历 + 30s 缓存，避免逐个用户算
      const usage = gc.usageByOwner();
      const quotaBytes = gc.getConfig().quotaMb * 1024 * 1024; // 0 = 不限
      // 用户列表只显示用户端用户（role=admin 是中台账号，归账号管理页管）
      return sendJson(res, {
        ok: true,
        users: db.listEndUsers().map((u) => ({
          ...db.publicUser(u),
          usedBytes: usage.byUserId.get(String(u.id)) || usage.byUsername.get(String(u.username)) || 0,
          quotaBytes,
        })),
      });
    }
    // 注（2026-10-02 移除）：原 GET /api/admin/templates（模板库总览）随脚手架机制移除
    // GET /api/admin/industry-templates 行业模板（B4：向导第 2 步「你要做什么」的选项，可增删改）
    if (p === '/admin/industry-templates' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      return sendJson(res, admin.listIndustryTemplates());
    }
    // GET /api/admin/knowledge 知识库列表（B13；含条目数与挂载情况）
    if (p === '/admin/knowledge' && req.method === 'GET') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      return sendJson(res, admin.listKnowledge());
    }
    // GET /api/admin/knowledge/:id/docs 条目列表
    const kbDocsGet = /^\/admin\/knowledge\/([^/]+)\/docs$/.exec(p);
    if (kbDocsGet && req.method === 'GET') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.listKnowledgeDocs(decodeURIComponent(kbDocsGet[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 中台 B 系列（B1 邀请码 / B2 统计 / B3 模型 / B5 监控 / B12 敏感词）----
    // GET /api/admin/invites 邀请码列表
    if (p === '/admin/invites' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, invites: adminB.listInvites() });
    }
    // GET /api/admin/stats 用量统计
    if (p === '/admin/stats' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, stats: adminB.getStats() });
    }
    // GET /api/admin/models 模型列表
    if (p === '/admin/models' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, models: db.listModels().map(adminB.modelPublic) });
    }
    // GET /api/admin/monitor 任务监控（运行中任务 + 最近失败）
    if (p === '/admin/monitor' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, monitor: adminB.getMonitor() });
    }
    // GET /api/admin/words 敏感词列表
    if (p === '/admin/words' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, words: db.listWords() });
    }
    // GET /api/admin/workflow-groups 工作流分组列表（含各组工作流数）——须在 405 守卫之前
    if (p === '/admin/workflow-groups' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      return sendJson(res, admin.listWorkflowGroups());
    }

    // GET /api/admin/skill-groups Skill 分组列表（含各组 Skill 数）——须在 405 守卫之前
    if (p === '/admin/skill-groups' && req.method === 'GET') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      return sendJson(res, admin.listSkillGroups());
    }

    // GET /api/admin/knowledge-groups 知识库分组列表（含各组知识库数）——须在 405 守卫之前
    if (p === '/admin/knowledge-groups' && req.method === 'GET') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      return sendJson(res, admin.listKnowledgeGroups());
    }

    // GET /api/admin/word-groups 分组列表（含组内词条计数）
    if (p === '/admin/word-groups' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, groups: db.listWordGroups() });
    }

    // GET /api/admin/user-groups 用户分组列表（含成员计数，树形在前端构建）
    if (p === '/admin/user-groups' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, groups: db.listUserGroups() });
    }

    // ---- AI 测试通道（2026-10-09；GET 路由必须挂在 405 守卫之前）----
    // 列表/详情都补 `workflowName`（工作流显示名，跟随中台改名）—— 前端只显示 key 的话用户认不出是哪个工作流
    const withWfName = (r) => ({
      ...r,
      workflowName: r.workflow ? (admin.modeMeta(r.workflow)?.name || r.workflow) : null,
    });
    // GET /api/admin/ai-runs 测试任务列表（可选 ?workflow=xxx 只看某工作流）
    if (p === '/admin/ai-runs' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const only = (new URL(req.url, 'http://localhost').searchParams.get('workflow') || '').trim();
      const runs = db.listAiRuns()
        .filter((r) => !only || r.workflow === decodeURIComponent(only))
        .map(withWfName);
      return sendJson(res, { ok: true, runs });
    }
    // GET /api/admin/clarify-slots 需求澄清槽位目录（A/D 方案配置用：全部槽位 + 按交付形态的建议预设）
    if (p === '/admin/clarify-slots' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, ...clarifySlotCatalog() });
    }
    // GET /api/admin/ai-runs/settings 测试通道设置（用户端 AI 断线重试次数）
    // ⚠️ 必须排在下方 `/:id` 正则之前，否则 "settings" 会被当成任务 id
    if (p === '/admin/ai-runs/settings' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, retryMax: aiTest.getRetryMax() });
    }
    // GET /api/admin/ai-runs/:id 测试任务详情（含逐行日志）
    const aiRunGet = /^\/admin\/ai-runs\/([^/]+)$/.exec(p);
    if (aiRunGet && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const run = db.loadAiRun(decodeURIComponent(aiRunGet[1]));
      if (!run) return sendJson(res, { error: '任务不存在' }, 404);
      return sendJson(res, { ok: true, run: withWfName(run) });
    }

    // ---- 账号管理（中台登录账号，menu=accounts）----
    // GET /api/admin/console-accounts 中台账号列表
    if (p === '/admin/console-accounts' && req.method === 'GET') {
      const a = guard(req, res, 'menu:accounts');
      if (!a.ok) return;
      return sendJson(res, { ok: true, accounts: admin.listConsoleAccounts(), menus: admin.CONSOLE_MENUS });
    }

    // GET /api/admin/storage 产物空间策略（清理周期 + 单用户配额；中台「账号管理 → 空间设置」）
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/admin/storage' && req.method === 'GET') {
      const a = guard(req, res, 'menu:accounts');
      if (!a.ok) return;
      return sendJson(res, admin.getStorageSettings());
    }

    // ---- 品牌管理（menu=brand；读取公开，保存/上传需权限）----
    // GET /api/brand 品牌配置（公开：两端前端未登录也要读登录页背景/标题）
    if (p === '/brand' && req.method === 'GET') {
      // P-3：公开高频接口（两端前端每次加载都请求），变更极少 → 10s TTL 缓存（保存后立即失效）
      return sendJson(res, ttlCached('brand', () => admin.getBrand()));
    }
    // GET /api/uploads/:file 品牌图片等上传文件（公开静态）
    const uploadGet = /^\/uploads\/([a-z0-9_.-]+)$/i.exec(p);
    if (uploadGet && req.method === 'GET') {
      const file = uploadGet[1];
      // 安全 N-1：工单附件为私密内容，与品牌图片共用本目录 → 需携带服务端签名，否则一律当作不存在
      // （未登录枚举文件名者拿不到签名；返回 404 而非 403，不泄露文件是否存在）
      const isTicket = file.startsWith('ticket-');
      if (isTicket) {
        const sig = new URL(req.url, 'http://localhost').searchParams.get('sig') || '';
        if (!keyvault.verifyName(file, sig)) return sendJson(res, { error: '文件不存在' }, 404);
      }
      const fp = admin.readUpload(file);
      if (!fp) return sendJson(res, { error: '文件不存在' }, 404);
      const ext = path.extname(fp).toLowerCase();
      const MIME = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
        '.webp': 'image/webp', '.svg': 'image/svg+xml',
        // 工单附件（2026-10-04）：文档类扩展名
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.ppt': 'application/vnd.ms-powerpoint',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
        '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip',
      };
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      // 安全 P0 · H-2：禁止浏览器按内容嗅探类型（防止上传文件被当 HTML/脚本执行）
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // 非图片一律作为附件下载（docx / xlsx 等不在浏览器内联渲染）
      if (!/^\.(png|jpg|jpeg|gif|webp|svg)$/.test(ext)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
      // 历史遗留的 SVG 仍可访问，但用 CSP 掐掉脚本与外链加载（顶层直接打开时脚本不会执行）
      if (ext === '.svg') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
      }
      // 工单附件不缓存（避免私密内容被中间代理/CDN 落盘）；品牌图片仍可缓存
      res.setHeader('Cache-Control', isTicket ? 'private, no-store' : 'public, max-age=3600');
      res.end(fs.readFileSync(fp));
      return;
    }

    // GET /api/menus 菜单配置（登录即可读：前端据此构建侧栏菜单的名称与顺序）
    if (p === '/menus' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      // P-3：全局配置、变更极少 → 10s TTL 缓存（保存后立即失效）
      return sendJson(res, ttlCached('menus', () => admin.getMenuConfig()));
    }

    // GET /api/my/tasks（登录用户自己的任务：session.meta.username 匹配）
    if (p === '/my/tasks' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      // 2026-10-07 性能优化：
      // ① 归属过滤下推到 SQL（原为 loadTasks() 全表 JSON.parse 后 JS 过滤）—— 只 parse 命中行；
      // ② 会话批量取（原为每条任务 loadSession 一次 = N+1）。
      // 归属口径统一为 ownsTask（task.userId 优先，存量任务回退 task.sessionUsername）——
      // startBuild 两个字段都会写，故正常任务必命中其一。
      const mineTasks = db.loadTasksByOwner(a.user.id, a.user.username);
      // V2.2（2026-10-17）：终端推送来的任务（session_id 为 `zhong_` 统一下发格式）**没有归属用户**，
      // 但口径是「与实例自建无差别」→ 登录用户都应能看到。故并入列表（按 taskId 去重）。
      const seenIds = new Set(mineTasks.map((t) => String(t.taskId)));
      for (const t of db.loadTasks()) {
        const sid = String((t && t.sessionId) || '');
        if (sid.startsWith('zhong_') && !seenIds.has(String(t.taskId))) { mineTasks.push(t); seenIds.add(String(t.taskId)); }
      }
      const sessMap = db.loadSessionsByIds(mineTasks.map((t) => t.sessionId));
      const entries = mineTasks
        .map((t) => ({ t, s: t.sessionId ? (sessMap.get(String(t.sessionId)) || null) : null }))
        // ⚠️ 终端推送的任务同样跳过 ownsTask（无归属用户），否则又被滤掉
        .filter(({ t }) => String(t.sessionId || '').startsWith('zhong_') || ownsTask(t, a.user));
      // 版本号与中台任务总览同口径：改造前的历史任务没有 t.version，按「同名同用户 + 创建时间升序」补算
      const versionOf = buildVersionMap(entries.map(({ t, s }) => ({ t, session: s })));
      // 存量任务（本改造前建的）没有 t.flow —— 按工作流 mode 反查形态兜底；
      // 新任务已在 startBuild 落库时写入 flow。缓存避免列表逐条读工作流配置。
      const flowCache = new Map();
      const flowFor = (mode) => {
        const k = String(mode || '');
        if (!flowCache.has(k)) flowCache.set(k, build.flowOf(k) || 'full');
        return flowCache.get(k);
      };
      // 按版本占用（交付 zip + 源码目录；同项目共享的 workdir 按路径去重，只算一次）——
      // 供首页左栏「项目总占用」与中栏「每个版本占用」显示，与头像菜单「空间使用」同口径。
      const usageMap = gc.taskUsageByOwner(a.user.id, a.user.username);
      const mine = entries
        .map(({ t, s }) => ({
          taskId: t.taskId,
          sessionId: t.sessionId || null,
          projectName: t.projectName || '未命名',
          description: s?.meta?.description || t.description || '',
          // 「继续迭代」要用：同类型 / 同模板 / 同名再走一遍对话，产出下一版（问答型 type = 工作流 mode）
          type: t.mode || s?.meta?.type || null,
          // 类型名实时化（2026-10-07）：优先取工作流当前配置名 —— 中台改名后，历史项目标签跟着更新，
          // 而不是显示创建时的名字快照（用户报「中台改名，用户端还是旧名」）。
          typeName: (() => {
            try {
              // 中台配置里的显示名（meta.name）就是用户端卡片标题 —— 与 /api/meta 同源
              const ov = build.getWorkflowConfig(t.mode || s?.meta?.type)?.meta || {};
              return ov.name || ov.type_name || t.typeName || s?.meta?.type_name || s?.meta?.type || null;
            } catch { return t.typeName || s?.meta?.type_name || s?.meta?.type || null; }
          })(),
          templateId: s?.meta?.template_id || null,
          status: t.status,
          // 失败原因（用户端版本详情展示，2026-10-10 用户要求）：error 是可读详情，errorCode 用于按码给引导
          error: t.error || null,
          errorCode: t.errorCode || null,
          createdAt: t.startedAt || t.createdAt || null,
          acceptedAt: t.acceptedAt || null,
          previewUrl: t.previewUrl || null,
          // C-2：不对外暴露服务器绝对路径（下载统一走 /api/build/:id/download）；packageName 供前端显示
          packageName: t.packageName || (t.packagePath ? path.basename(t.packagePath) : null),
          // 继续迭代弹窗要判断「交付物是否跟随原项目格式」——需要 artifact（产出物 id）
          artifact: t.artifact || null,
          // 问答型标识（flow='answer'）：前端据此显示「进入问答」而非开发进度/交付物；
          // 单次任务型（flow='result'）据此走「增加版本=单次任务型流程」
          flow: t.flow || flowFor(t.mode),
          // 工作流 key（问答型「开启新一轮对话」建新版本要用；构建型=任务的工作流）
          mode: t.mode || null,
          version: t.version || versionOf.get(t.taskId) || null,
          sizeBytes: usageMap.get(String(t.taskId)) || 0, // 该版本占用（字节）；前端 fmtSize 格式化
          comments: Array.isArray(t.comments) ? t.comments : [],
          note: t.note || null,
          error: t.error || null,
        }))
        .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt) || ''));
      // isLatest：同名项目里创建时间最新的那一条。
      // 为什么需要：一卡 = 一个版本（此处不做聚合），同名项目会有多张卡，
      // 而**新建版本的内容是从空开始的**（问答型迭代后 qaMessages 为空、构建型要重跑），
      // 用户点开旧版本会以为「消息/产物没保存」。前端据此打「最新」标，避免点错。
      // 注：mine 已按 createdAt 倒序，故每组第一条即最新。
      const latestByProject = new Map();
      for (const x of mine) {
        if (!latestByProject.has(x.projectName)) latestByProject.set(x.projectName, x.taskId);
      }
      const withLatest = mine.map((x) => ({
        ...x,
        isLatest: latestByProject.get(x.projectName) === x.taskId,
      }));
      logger.info('myTasks', {
        traceId, userId: a.user.id, username: a.user.username,
        count: withLatest.length, projects: withLatest.map((x) => x.projectName).join(','),
      });
      return sendJson(res, { ok: true, tasks: withLatest, pinnedProjects: pinnedProjectsOf(a.user) });
    }

    // GET /api/build/:id（前端轮询）
    // C-2（安全 P0）：需登录 + 归属校验 + 对外裁剪（剥离 packagePath；credentials 仅本人/管理员）。
    // 修复前无鉴权直出 task，taskId 熵低可枚举 → 批量拿到他人交付物的演示后台口令（审计 C-2）。
    const buildGetMatch = /^\/build\/([^/]+)$/.exec(p);
    if (buildGetMatch && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildGetMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权查看该任务' }, 403);
      }
      return sendJson(res, { ok: true, task: taskView(task, a.user) });
    }

    // GET /api/build/session/:sessionId（按会话查任务）
    const taskBySess = /^\/build\/session\/([^/]+)$/.exec(p);
    if (taskBySess && req.method === 'GET') {
      const a = guard(req, res, 'auth'); // C-2
      if (!a.ok) return;
      const task = build.getTaskBySession(taskBySess[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权查看该任务' }, 403);
      }
      return sendJson(res, { ok: true, task: taskView(task, a.user) });
    }

    // GET /api/build/:id/repo（项目的仓库版本线：2026-10-25 仓库化）
    // 返回该版本所属项目的全部版本（tag / commit / 提交说明 / 与上一版的差异文件）。
    // 归属校验同 download：仅本人或管理员可见（仓库里是完整源码历史）。
    const buildRepoMatch = /^\/build\/([^/]+)\/repo$/.exec(p);
    if (buildRepoMatch && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildRepoMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权查看该项目的版本记录' }, 403);
      }
      try {
        const versions = await projectRepo.listVersions(task.projectId);
        // 逐版算「与上一版相比改了哪些文件」——版本线按十进制计数排序，故上一版即前一个 tag
        const withDiff = [];
        for (let i = 0; i < versions.length; i++) {
          const prev = versions[i - 1];
          let diff = { added: [], modified: [], removed: [], changed: 0 };
          if (prev) {
            try { diff = await projectRepo.diffTags(task.projectId, prev.tag, versions[i].tag); } catch { /* 忽略 */ }
          }
          withDiff.push({
            tag: versions[i].tag,
            commit: versions[i].oid,
            message: versions[i].message,
            committedAt: versions[i].timestamp ? new Date(versions[i].timestamp).toISOString() : null,
            diff,
          });
        }
        return sendJson(res, {
          ok: true,
          projectId: task.projectId,
          projectName: task.projectName,
          currentVersion: task.version || null,
          versions: withDiff,
        });
      } catch (e) {
        return sendJson(res, { error: `读取仓库版本失败：${e.message}` }, 500);
      }
    }

    // GET /api/build/:id/preview（产物「在线运行」：签发预览票据）
    // 2026-10-27 交付主流程调整：默认入口从「一个 zip」改成「先跑起来看，满意再打包下载」。
    //   返回 { url }，指向**独立端口**的预览服务 —— 端口不同即 origin 不同，
    //   生成代码（AI 写的 JS）够不到主站的 localStorage / token。
    //   票据 6h 有效、只读；?version=v1.1.0 可预览任意历史版本（默认当前任务版本）。
    //   runtime=node 的项目不支持：静态托管跑不了 server.js（要跑得靠容器沙箱）。
    const buildPrevMatch = /^\/build\/([^/]+)\/preview$/.exec(p);
    if (buildPrevMatch && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildPrevMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权运行该项目的产物' }, 403);
      }
      if (task.runtime === 'node') {
        return sendJson(res, { error: '带后端的项目暂不支持在线运行，请打包后按 DEPLOY.md 本地启动' }, 400);
      }
      const q = new URL(req.url, 'http://localhost').searchParams;
      const version = String(q.get('version') || task.version || '').trim();
      if (!task.projectId || !version) {
        return sendJson(res, { error: '该任务没有可运行的静态产物（早于仓库化改造的历史任务）' }, 400);
      }
      try {
        const dir = await preview.materialize(task.projectId, version);
        if (!dir) return sendJson(res, { error: `版本 ${version} 的产物在项目仓库中不存在` }, 404);
        const port = await preview.start();
        // 主机名沿用浏览器当前访问的主机（本机 localhost / 实例 IP），端口换成预览端口。
        // 生产挂在域名 + 反代后面时用 JAI_PREVIEW_PUBLIC_URL 覆盖成 https 地址 ——
        // 否则 https 页面里嵌 http iframe 会被浏览器当混合内容拦掉。
        const hostHeader = String(req.headers.host || '').replace(/:\d+$/, '');
        const base = String(process.env.JAI_PREVIEW_PUBLIC_URL || '').trim()
          || `http://${hostHeader || '127.0.0.1'}:${port}`;
        const tk = preview.issueTicket({ projectId: task.projectId, version });
        return sendJson(res, { ok: true, url: `${base.replace(/\/+$/, '')}/v/${tk}/home.html`, version, port });
      } catch (e) {
        return sendJson(res, { error: `准备预览失败：${e.message}` }, 500);
      }
    }

    // GET /api/build/:id/download（下载「项目文件」压缩包；需登录 + 归属校验）
    // 产物包内含演示账号等敏感信息，故区别于状态查询接口：强制鉴权 + 归属校验，
    // 仅任务归属用户本人或平台管理员可下载（防越权枚举 taskId 拿包）。
    const buildDlMatch = /^\/build\/([^/]+)\/download$/.exec(p);
    if (buildDlMatch && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildDlMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权下载该项目的文件' }, 403);
      }
      // 2026-10-27：交付包带 72h TTL（gc.cjs）→ 缺失时从项目仓库的 tag 现场重建再给。
      // 这就是「先预览、满意再打包下载」里「打包」的落点：用户点下载那一刻才保证有包。
      const pkg = await build.rebuildPackage(task).catch((e) => ({ ok: false, error: e.message }));
      if (!pkg.ok) return sendJson(res, { error: pkg.error || '项目文件不存在或已被清理' }, 404);
      const fileName = pkg.fileName || path.basename(pkg.path);
      const buf = fs.readFileSync(pkg.path);
      // 非 ASCII 文件名：RFC 5987 用 filename* 传 UTF-8，另给 ASCII 回退
      const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      res.end(buf);
      return;
    }

    // GET /api/auth/captcha（登录图形验证码：返回 id + 内联 SVG，5 分钟有效、一次性）
    // JAI_CAPTCHA_DEV=1 时附带 devText（QA/体验用；生产环境不要设置）
    if (p === '/auth/captcha' && req.method === 'GET') {
      const c = captcha.generate();
      const payload = { ok: true, id: c.id, svg: c.svg };
      if (process.env.JAI_CAPTCHA_DEV === '1') payload.devText = c.text;
      return sendJson(res, payload);
    }

    // GET /api/admin/modes 工作模式列表（5 模式：文案 + 生效配置 + 更新时间）
    // GET /api/admin/skills Skill 仓库列表
    // DELETE /api/admin/skills/:id 删除 skill
    // 注意：必须挂在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范，B 类坑）
    if (p === '/admin/modes' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      return sendJson(res, admin.listModes());
    }
    // GET /api/admin/artifacts 产出物形态清单（工作流编辑器「产出物形态」勾选框）
    if (p === '/admin/artifacts' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      return sendJson(res, admin.listArtifacts());
    }
    if (p === '/admin/skills' && req.method === 'GET') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      return sendJson(res, admin.listSkills());
    }
    const delSkill = /^\/admin\/skills\/([^/]+)$/.exec(p);
    if (delSkill && req.method === 'DELETE') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.deleteSkill(decodeURIComponent(delSkill[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // DELETE /api/admin/industry-templates/:id 删除行业模板（B4）
    const delIndTpl = /^\/admin\/industry-templates\/([^/]+)$/.exec(p);
    if (delIndTpl && req.method === 'DELETE') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.deleteIndustryTemplate(decodeURIComponent(delIndTpl[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // DELETE /api/admin/knowledge/docs/:docId 删除知识库条目（B13）—— 须在 /knowledge/:id 之前匹配
    const delKbDoc = /^\/admin\/knowledge\/docs\/([^/]+)$/.exec(p);
    if (delKbDoc && req.method === 'DELETE') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.deleteKnowledgeDoc(decodeURIComponent(delKbDoc[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // DELETE /api/admin/knowledge/:id 删除知识库（B13，级联删条目）
    const delKb = /^\/admin\/knowledge\/([^/]+)$/.exec(p);
    if (delKb && req.method === 'DELETE') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.deleteKnowledgeBase(decodeURIComponent(delKb[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // ⚠️ 锁定/解锁/改绑邮箱等 POST 路由已移至下方全局 readBody 之后（body TDZ 教训 58f2647）
    // DELETE /api/admin/modes/:mode 删除工作流（「继续迭代」由 API 层拒绝；锁定行在 API 层拒绝）
    const delMode = /^\/admin\/modes\/([^/]+)$/.exec(p);
    if (delMode && req.method === 'DELETE') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.deleteMode(decodeURIComponent(delMode[1]));
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // 兼容旧路由（v1 类型级配置 → 已迁移到 /admin/modes，保留读取别名避免前端旧缓存 404）
    if (p === '/admin/workflows' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      return sendJson(res, admin.listModes());
    }

    // GET /api/admin/mail 邮件服务配置（授权码脱敏；供中台「邮件服务」页回显）
    // 必须挂在下方 405 守卫之前（项目硬规范）
    if (p === '/admin/mail' && req.method === 'GET') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      return sendJson(res, admin.getMailConfig());
    }
    // GET /api/admin/mail-templates 邮件模板清单（「邮件服务」页回显）
    if (p === '/admin/mail-templates' && req.method === 'GET') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      return sendJson(res, admin.listMailTemplates());
    }

    // DELETE /api/my/tasks/:taskId 删除我的项目（物理删除：任务 + 会话 + 交付包文件，不可恢复）
    // DELETE 路由必须挂在下方全局 405 守卫之前（项目硬规范）
    const delMyTask = /^\/my\/tasks\/([^/]+)$/.exec(p);
    if (delMyTask && req.method === 'DELETE') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(delMyTask[1]);
      if (!task) return sendJson(res, { error: '项目不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权删除该项目' }, 403);
      }
      const r = build.deleteProject(delMyTask[1]);
      // 该项目名下已无任何版本 → 一并清掉置顶残留（否则重建同名项目会莫名又置顶）
      if (r.ok && task.projectName) {
        const still = db.loadTasksByOwner(a.user.id, a.user.username).some((x) => x.projectName === task.projectName);
        if (!still) setPinnedProject(a.user, task.projectName, false);
      }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // GET /api/build/:id/preview-file?path=：文件类产物预览（md/txt/json → 文本；pdf → base64；其余 → binary 引导下载）
    // C-2：需登录 + 归属校验；path 防穿越（必须位于该任务 workdir/src 下）
    // ⚠️ 必须挂在下方 405 守卫之前（项目硬规范，GET 路由统一）
    const pvfMatch = /^\/build\/([^/]+)\/preview-file$/.exec(p);
    if (pvfMatch && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(pvfMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权查看该任务' }, 403);
      }
      const rel = String(new URL(req.url, 'http://localhost').searchParams.get('path') || '').replace(/\\/g, '/');
      const workdir = task.c3Result?.workdir;
      if (!workdir || !rel || rel.includes('..') || rel.startsWith('/')) {
        return sendJson(res, { error: '文件不存在' }, 404);
      }
      const srcDir = path.join(workdir, 'src');
      const target = path.join(srcDir, ...rel.split('/'));
      if (!target.startsWith(srcDir) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return sendJson(res, { error: '文件不存在' }, 404);
      }
      const ext = path.extname(target).toLowerCase();
      const TEXT_EXT = ['.md', '.txt', '.json', '.csv', '.log', '.yaml', '.yml', '.html', '.css', '.js'];
      if (TEXT_EXT.includes(ext)) {
        return sendJson(res, { ok: true, path: rel, kind: 'text', content: fs.readFileSync(target, 'utf8') });
      }
      if (ext === '.pdf') {
        return sendJson(res, { ok: true, path: rel, kind: 'pdf', base64: fs.readFileSync(target).toString('base64') });
      }
      return sendJson(res, { ok: true, path: rel, kind: 'binary' });
    }

    // DELETE /api/build/:id/comment/:cid：删除一条版本评论（⚠️ 必须在 405 守卫前，项目硬规范）
    const cmDel = /^\/build\/([^/]+)\/comment\/([^/]+)$/.exec(p);
    if (cmDel && req.method === 'DELETE') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(cmDel[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权操作该任务' }, 403);
      }
      task.comments = (Array.isArray(task.comments) ? task.comments : []).filter((c) => c.id !== cmDel[2]);
      build.saveTask(task); // 落库 + 同步缓存（避免 getTask 副本导致同进程读到旧数据）
      return sendJson(res, { ok: true, comments: task.comments });
    }

    // ---- 工单（tickets）----
    // GET /api/support-agents?type=xxx 可用客服名单（用户端提交工单时选择；按类型过滤）
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/support-agents' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const type = String((req.url.split('?')[1] || '').replace(/^.*type=([^&]*).*$/, '$1') || '').trim();
      const agents = db.listSupportAgents(/^[a-z_]+$/.test(type) ? type : null);
      return sendJson(res, { ok: true, agents });
    }

    // GET /api/tickets 我的工单（服务端按登录用户强制过滤，不信任前端传参）
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范，B 类坑）
    if (p === '/tickets' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const byTicket = groupCommentsByTicket();
      // 评论作者头像（管理员上传过头像时，用户端工单聊天显示真实头像）
      const avatarOf = (uid) => {
        const cu = uid ? db.findUserById(String(uid)) : null;
        return cu ? db.publicUser(cu).avatarUrl : null;
      };
      return sendJson(res, {
        ok: true,
        tickets: db.listTicketsByUser(a.user.id).map((tk) => {
          // N-1：附件 URL 在此统一补签名（存量数据无签名 → 动态补，前端 href 直链即可访问）
          const comments = (byTicket.get(tk.id) || []).map((c) => ({
            ...c, avatarUrl: avatarOf(c.author_id), attachments: ticket.signAttachments(c.attachments),
          }));
          const sup = tk.support_id ? db.findUserById(String(tk.support_id)) : null;
          return {
            ...tk,
            attachments: ticket.signAttachments(tk.attachments),
            supportName: sup ? (sup.nickname || sup.username) : null,
            supportAvatarUrl: sup ? (db.publicUser(sup).avatarUrl || null) : null,
            comments,
            unread: hasUnreadReply(tk, comments),
          };
        }),
      });
    }
    // GET /api/tickets/:id 工单详情（仅本人或管理员）
    const ticketGetM = /^\/tickets\/([^/]+)$/.exec(p);
    if (ticketGetM && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const tk = db.getTicket(decodeURIComponent(ticketGetM[1]));
      if (!tk) return sendJson(res, { error: '工单不存在' }, 404);
      if (tk.user_id !== a.user.id && !isAdminUser(a.user)) return sendJson(res, { error: '无权查看该工单' }, 403);
      const comments = db.listTicketComments(tk.id).map((c) => ({
        ...c,
        avatarUrl: c.author_id ? (db.publicUser(db.findUserById(String(c.author_id))) || {}).avatarUrl || null : null,
        attachments: ticket.signAttachments(c.attachments), // N-1：附件 URL 补签名
      }));
      // 本人查看即标记已读（顶栏「有新回复」橙点的依据）
      if (tk.user_id === a.user.id) db.saveTicket({ ...tk, user_read_at: new Date().toISOString() });
      // 所选客服（昵称/头像）：用户端详情展示「本次由谁跟进」
      const supD = tk.support_id ? db.findUserById(String(tk.support_id)) : null;
      return sendJson(res, {
        ok: true,
        ticket: {
          ...tk,
          attachments: ticket.signAttachments(tk.attachments), // N-1：附件 URL 补签名
          supportName: supD ? (supD.nickname || supD.username) : null,
          supportAvatarUrl: supD ? (db.publicUser(supD).avatarUrl || null) : null,
          comments,
        },
      });
    }
    // GET /api/admin/tickets/settings 工单设置（自动处理开关 + 汇总邮箱）
    if (p === '/admin/tickets/settings' && req.method === 'GET') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      return sendJson(res, { ok: true, ...ticket.getSettings() });
    }
    // GET /api/admin/tickets/pending-count 待处理数（左侧菜单数字提醒）——必须在 405 守卫之前（硬规范）
    if (p === '/admin/tickets/pending-count' && req.method === 'GET') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      // 未读数同样按可见范围（只看指派给自己的）——否则徽章数字与列表内容对不上
      return sendJson(res, { ok: true, count: ticket.countUnread(a.user.id) });
    }
    // GET /api/admin/tickets/autoreply 当前登录后台账号的自动回复配置（按账号独立设置）——必须在 405 守卫之前
    if (p === '/admin/tickets/autoreply' && req.method === 'GET') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      return sendJson(res, { ok: true, ...ticket.getAutoreply(a.user.id) });
    }
    // GET /api/admin/tickets 中台工单列表（全量下发、前端筛选；与 users / words 列表同风格）
    if (p === '/admin/tickets' && req.method === 'GET') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const byTicket = groupCommentsByTicket();
      // 评论作者头像（按 author_id 反查）—— 中台对话里显示管理员头像用
      const avatarOf = (uid) => {
        const cu = uid ? db.findUserById(String(uid)) : null;
        return cu ? db.publicUser(cu).avatarUrl : null;
      };
      // 附上提交者显示名（工单表只存 user_id；工单量小，逐个查即可）
      // 数据隔离（2026-10-05）：只下发**指派给当前账号**的工单（未指派的例外——防无客服时的黑洞）
      const tickets = ticket.listTicketsForAdmin(a.user.id).map((tk) => {
        const u = db.findUserById(tk.user_id);
        // N-1：附件 URL 在此统一补签名（中台与用户端同一套签名 URL）
        const comments = (byTicket.get(tk.id) || []).map((c) => ({
          ...c, avatarUrl: avatarOf(c.author_id), attachments: ticket.signAttachments(c.attachments),
        }));
        // 指派客服（用户下单时选定 / 服务端自动分配）——中台列表与详情据此显示「归谁」
        const supM = tk.support_id ? db.findConsoleAccount(String(tk.support_id)) : null;
        return {
          ...tk,
          attachments: ticket.signAttachments(tk.attachments), // N-1：附件 URL 补签名
          supportName: supM ? (supM.nickname || supM.username) : null,
          supportAvatarUrl: supM ? (supM.avatar || null) : null,
          username: u ? u.username : null,
          avatarUrl: u ? db.publicUser(u).avatarUrl : null, // 中台对话里展示用户真实头像
          comments,
          unread: ticket.isUnreadForAdmin(tk, comments), // 未读（用户有新消息未看）
        };
      });
      return sendJson(res, { ok: true, tickets });
    }

    // GET /api/qa/messages?taskId=xxx —— 问答型项目的历史对话。
    // 为什么需要：问答消息挂在 task.qaMessages（问答型不建 session），
    // 原先 /api/qa 只把它当 LLM 上下文、返回里不带历史 → 问答页每次打开都是空白，
    // 用户会以为「聊天记录没保存」。现在打开问答页由前端主动拉一次。
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/qa/messages' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const taskId = String(new URL(req.url, 'http://localhost').searchParams.get('taskId') || '').trim();
      const task = build.getTask(taskId);
      if (!task) return sendJson(res, { error: '项目不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) return sendJson(res, { error: '无权操作该项目' }, 403);
      if (task.flow !== 'answer') return sendJson(res, { error: '该项目不是问答型' }, 400);
      return sendJson(res, { ok: true, messages: task.qaMessages || [] });
    }

    // GET /api/project-name-check?name=xxx —— 向导第 3 步起名时实时校验重名（同用户维度）
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/project-name-check' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const name = String(new URL(req.url, 'http://localhost').searchParams.get('name') || '').trim();
      return sendJson(res, { ok: true, taken: projectNameTaken(name, a.user) });
    }

    // GET /api/me/storage —— 当前用户的空间占用（R-2 配额的可视化；头像菜单展示进度条）。
    // quotaBytes = 0 表示不限；ttlHours 供前端提示「超过 N 小时的产物会自动清理」。
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/me/storage' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const cfg = gc.getConfig();
      return sendJson(res, {
        ok: true,
        usedBytes: gc.userUsageBytes(a.user.id, a.user.username),
        quotaBytes: cfg.quotaMb * 1024 * 1024, // 0 = 不限
        ttlHours: cfg.ttlHours,
      });
    }

    // GET /api/admin/workflow-market —— V2.2 · 工作流市场货架列表。
    // 数据源在**终端内容库**（market_visible = 1 的工作流），本实例只透传 + 归一化，
    // 不落库不缓存 → 终端上/下架对用户端刷新即生效。见 docs/03-功能设计/18-工作流市场功能设计.md
    // ⚠️ 必须写在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范）
    if (p === '/admin/workflow-market' && req.method === 'GET') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = await admin.listWorkflowMarket();
      return sendJson(res, r, r.ok ? 200 : (r.status || 502));
    }

    if (req.method !== 'POST') return sendJson(res, { error: `不支持的请求方法 ${req.method}` }, 405);
    const body = await readBody(req);

    // ---- 工单（tickets）----
    // POST /api/tickets/polish AI 润色内容 { content }（用提交者自己的 BYOK Key；无 Key 明确报错，不静默降级）
    if (p === '/tickets/polish' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = await ticket.polishTicket(a.user, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/my/projects/pin 置顶 / 取消置顶项目 { name, pinned }
    // 置顶作用于整个项目（同名项目的全部版本一起置顶），按用户隔离存 kv；幂等。
    if (p === '/my/projects/pin' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = setPinnedProject(a.user, body.name, !!body.pinned);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/me/lang 保存账号语言偏好（中台：记住最后选择的语言；AI 生成按它输出）
    if (p === '/me/lang' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = db.setUserLang(a.user.id, body.lang);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/me/prefs 保存账号通用偏好（如工单「按回车发送」；合并写入，记账号）
    if (p === '/me/prefs' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = db.setUserPrefs(a.user.id, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/tickets/upload 上传工单附件 { name, dataUrl }（登录；返回可公开访问的 URL）
    if (p === '/tickets/upload' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = ticket.uploadAttachment(body.dataUrl, body.name);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/tickets 提交工单 { type, content, attachments? }（标题已移除，服务端按内容自动截取）
    if (p === '/tickets' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = ticket.submitTicket(a.user, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/tickets/:id/read 用户查看工单 → 记为已读（清「有新回复」）
    const ticketReadM = /^\/tickets\/([^/]+)\/read$/.exec(p);
    if (ticketReadM && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = ticket.markReadByUser(a.user, decodeURIComponent(ticketReadM[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/tickets/:id/comment 追加回复（仅本人）
    const ticketCommentM = /^\/tickets\/([^/]+)\/comment$/.exec(p);
    if (ticketCommentM && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = ticket.addComment(a.user, decodeURIComponent(ticketCommentM[1]), body, false);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/tickets/:id/read 中台打开工单 → 记为已读（清未读）
    const adminTicketReadM = /^\/admin\/tickets\/([^/]+)\/read$/.exec(p);
    if (adminTicketReadM && req.method === 'POST') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const r = ticket.markReadByAdmin(decodeURIComponent(adminTicketReadM[1]), a.user.id);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/tickets/:id/auto-process 手动触发「提需求」工单的 AI 自动建工作流（幂等：已处理返回 400）
    const ticketAutoM = /^\/admin\/tickets\/([^/]+)\/auto-process$/.exec(p);
    if (ticketAutoM && req.method === 'POST') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const tkA = db.getTicket(decodeURIComponent(ticketAutoM[1]));
      if (!tkA) return sendJson(res, { error: '工单不存在' }, 404);
      if (tkA.type !== 'workflow') return sendJson(res, { error: '仅「提需求」类型的工单支持 AI 自动处理' }, 400);
      const r = await ticket.autoProcessTicket(tkA.id);
      return sendJson(res, r && r.ok ? r : { ok: false, error: (r && r.error) || 'AI 自动处理未成功（详情见工单备注）' }, r && r.ok ? 200 : ((r && r.status) || 400));
    }

    // POST /api/admin/tickets/:id/status 中台改状态 { status, note }
    const ticketStatusM = /^\/admin\/tickets\/([^/]+)\/status$/.exec(p);
    if (ticketStatusM && req.method === 'POST') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const tkS = db.getTicket(decodeURIComponent(ticketStatusM[1]));
      if (!tkS) return sendJson(res, { error: '工单不存在' }, 404);
      if (!ticket.visibleToAdmin(tkS, a.user.id)) return sendJson(res, { error: '该工单不属于你，无权操作' }, 403);
      const r = ticket.updateTicketStatus(a.user, decodeURIComponent(ticketStatusM[1]), body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/tickets/:id/comment 中台回复
    const adminTicketCommentM = /^\/admin\/tickets\/([^/]+)\/comment$/.exec(p);
    if (adminTicketCommentM && req.method === 'POST') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const tkC = db.getTicket(decodeURIComponent(adminTicketCommentM[1]));
      if (!tkC) return sendJson(res, { error: '工单不存在' }, 404);
      if (!ticket.visibleToAdmin(tkC, a.user.id)) return sendJson(res, { error: '该工单不属于你，无权操作' }, 403);
      const r = ticket.addComment(a.user, decodeURIComponent(adminTicketCommentM[1]), body, true);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/announcements 发布/编辑公告 { id?, title, contentHtml, scope, groupIds?, userIds? }
    if (p === '/admin/announcements' && req.method === 'POST') {
      const a = guard(req, res, 'menu:announcements');
      if (!a.ok) return;
      const r = announce.publish(a.user, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/announcements/:id/retract 撤回公告
    const annRetractM = /^\/admin\/announcements\/([^/]+)\/retract$/.exec(p);
    if (annRetractM && req.method === 'POST') {
      const a = guard(req, res, 'menu:announcements');
      if (!a.ok) return;
      const r = announce.retract(decodeURIComponent(annRetractM[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/announcements/read-all 一键已读（用户端）
    if (p === '/announcements/read-all' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      return sendJson(res, announce.markAllRead(a.user));
    }
    // POST /api/announcements/:id/read 标记公告已读（用户端）
    const annReadM = /^\/announcements\/([^/]+)\/read$/.exec(p);
    if (annReadM && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = announce.markRead(decodeURIComponent(annReadM[1]), a.user.id);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/tickets/settings 保存工单设置 { autoWorkflow: bool, notifyEmail: string }
    if (p === '/admin/tickets/settings' && req.method === 'POST') {
      const a = guard(req, res, 'menu:tickets');
      if (!a.ok) return;
      const r = ticket.saveSettings(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/storage 保存产物空间策略 { ttlHours, quotaMb }（改完立即生效，无需重启）
    if (p === '/admin/storage' && req.method === 'POST') {
      const a = guard(req, res, 'menu:accounts');
      if (!a.ok) return;
      const r = admin.saveStorageSettings(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // GET pending-count / autoreply 已上移至 405 守卫之前（GET 前置硬规范）
    // POST /api/admin/tickets/autoreply 保存当前登录后台账号的自动回复 { enabled, mode, content }
    if (p === '/admin/tickets/autoreply' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = ticket.saveAutoreply(a.user.id, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/mail-templates/:key 保存邮件模板 {subject, body}
    const mailTplKey = /^\/admin\/mail-templates\/([^/]+)$/.exec(p);
    if (mailTplKey && req.method === 'POST') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      const r = admin.saveMailTemplate(decodeURIComponent(mailTplKey[1]), body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/mail-templates/:key/reset 恢复默认
    const mailTplReset = /^\/admin\/mail-templates\/([^/]+)\/reset$/.exec(p);
    if (mailTplReset && req.method === 'POST') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      const r = admin.resetMailTemplate(decodeURIComponent(mailTplReset[1]), body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/skills/:id/lock 锁定 / :id/unlock 解锁（解锁双重验证：管理员密码 + 发到其邮箱的验证码）
    const skillLock = /^\/admin\/skills\/([^/]+)\/(lock|unlock)$/.exec(p);
    if (skillLock) {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const id = decodeURIComponent(skillLock[1]);
      if (skillLock[2] === 'lock') {
        const r = db.setSkillLocked(id, true);
        return sendJson(res, r, r.ok ? 200 : r.status || 400);
      }
      const v = admin.verifyUnlockCredentials(a.user, body);
      if (!v.ok) return sendJson(res, v, v.status || 400);
      const r = db.setSkillLocked(id, false);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode/lock 锁定 / :mode/unlock 解锁（解锁双重验证：管理员密码 + 邮箱验证码）
    const modeLock = /^\/admin\/modes\/([^/]+)\/(lock|unlock)$/.exec(p);
    if (modeLock) {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.setModeLocked(decodeURIComponent(modeLock[1]), a.user, body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/unlock/code 解锁验证码发送（发到当前登录管理员绑定的邮箱）
    if (p === '/admin/unlock/code') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = await admin.sendUnlockCode(a.user);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/ai-group/code 加入「AI 测试组」验证码发送（发到**被加入账号**的邮箱，用途桶 aigroup）
    // body：{ user_ids:[...] } 已有账号（批量逐个发）| { email } 代开账号（新账号邮箱）
    if (p === '/admin/ai-group/code') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      if (!rateLimit(req, res, { bucket: 'aigroup', key: a.user.id, limit: 10, windowMs: 60_000, label: '操作' })) return;
      const r = await admin.sendAiGroupCode(body);
      return sendJson(res, r.ok ? r : { error: r.error }, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/users/:id/email/code 改绑邮箱第一步：发验证码到新邮箱
    const emailCodeRoute = /^\/admin\/users\/([^/]+)\/email\/code$/.exec(p);
    if (emailCodeRoute) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = await admin.requestEmailChange(emailCodeRoute[1], body.email);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/users/:id/email 改绑邮箱第二步：校验验证码 + 保存
    const emailSet = /^\/admin\/users\/([^/]+)\/email$/.exec(p);
    if (emailSet) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = admin.confirmEmailChange(emailSet[1], body.email, body.code);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    /**
     * 按端寻址账号（2026-10-15 · 三端账号独立管理）：
     * 终端 / 中台（console_accounts）/ 用户端（users）三套账号完全独立 ——
     * 同名、同邮箱可在各自端口分别存在，登录只认本端表。
     * @param {string} scope 'console' 中台 | 'app' 用户端（缺省 app：用户面是默认入口）
     * @param {string} loginId 用户名或邮箱
     */
    const findAccountForLogin = (scope, loginId) => (
      scope === 'console'
        ? (db.findConsoleAccountByUsername(loginId) || db.findConsoleAccountByEmail(loginId))
        : (db.findUserByUsername(loginId) || db.findUserByEmail(loginId))
    );

    /**
     * 「加入 AI 测试组」双重安全校验（2026-10-11）：图形验证码 + 邮箱验证码。
     * 邮箱验证码发到**被加入账号**的邮箱（批量时每个账号各一个，**全部通过**才放行）。
     * 仅「把用户端账号加入 AI 测试组」（`db.AI_TEST_GROUP_ID`）需要；
     * **移出** AI 测试组、以及任何其他分组的调整一律不校验（不受影响）。
     * @param {object} body 请求体（含 captchaId / captcha）
     * @param {Array<{email:string, code:string}>} items 目标账号邮箱 + 各自验证码
     */
    const verifyAiGroupJoin = (body, items) => {
      const cap = captcha.verify(body.captchaId, body.captcha);
      if (!cap.ok) return { ok: false, status: 400, error: cap.error };
      const vc = emailCode.verifyCodes(items, 'aigroup');
      if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
      return { ok: true };
    };

    // POST /api/auth/login（用户名或邮箱 + 密码 + 图形验证码 → token）
    if (p === '/auth/login') {
      if (licenseLockResponse(res)) return; // M4-05：授权锁定 → 拒绝登录（返回到期原因，非密码错误）
      if (!rateLimit(req, res, { bucket: 'login', limit: 10, windowMs: 60_000, label: '登录尝试' })) return;
      const cap = captcha.verify(body.captchaId, body.captcha);
      if (!cap.ok) return sendJson(res, { error: cap.error }, 401);
      const loginId = String(body.username || '').trim();
      const password = String(body.password || '');
      const scope = body.scope === 'console' ? 'console' : 'app';
      // 按端查表：对端存在同名/同邮箱账号也走统一错误（不泄露对端账号存在性）
      const user = findAccountForLogin(scope, loginId);
      if (!user || !auth.verifyPassword(password, user.password_hash)) {
        return sendJson(res, { error: '用户名/邮箱或密码不正确' }, 401);
      }
      if (user.status !== 'active') return sendJson(res, { error: '账号已停用，请联系管理员' }, 403);
      // 记录最后登录时间（基于更新后的用户签发 token）
      const stamped = (scope === 'console' ? db.saveConsoleAccount({ ...user, last_login_at: new Date().toISOString() }) : db.saveUser({ ...user, last_login_at: new Date().toISOString() })) || user;
      const loggedIn = (scope === 'console' ? db.findConsoleAccount(user.id) : db.findEndUser(user.id)) || stamped;
      const token = auth.createToken(loggedIn, scope);
      const lang = db.getUserLang(loggedIn.id) || 'zh';
      const prefs = db.getUserPrefs(loggedIn.id);
      return sendJson(res, { ok: true, token, user: { ...db.publicUser(loggedIn), lang, prefs } });
    }

    // POST /api/auth/login-code（邮箱 + 邮箱验证码登录；**不校验图形验证码**——邮箱码本身即凭证）
    // 与密码登录走同一套后续：记 last_login_at → 签发 token → 下发 lang/prefs
    if (p === '/auth/login-code') {
      if (licenseLockResponse(res)) return; // M4-05：双拦（邮箱验证码登录同样受授权限制）
      if (!rateLimit(req, res, { bucket: 'login', limit: 10, windowMs: 60_000, label: '登录尝试' })) return;
      const mail = String(body.email || '').trim().toLowerCase();
      if (!emailCode.EMAIL_RE.test(mail)) return sendJson(res, { error: '请填写正确的邮箱地址' }, 400);
      const scope = body.scope === 'console' ? 'console' : 'app';
      const user = findAccountForLogin(scope, mail);
      if (!user) return sendJson(res, { error: '该邮箱未注册' }, 404);
      if (user.status !== 'active') return sendJson(res, { error: '账号已停用，请联系管理员' }, 403);
      // 先做非消费性检查，最后才验码（避免因前面的校验失败白费一条码）
      const vc = emailCode.verifyCode(mail, body.code, 'login');
      if (!vc.ok) return sendJson(res, { error: vc.error }, vc.status || 400);
      const stamped = (scope === 'console' ? db.saveConsoleAccount({ ...user, last_login_at: new Date().toISOString() }) : db.saveUser({ ...user, last_login_at: new Date().toISOString() })) || user;
      const loggedIn = (scope === 'console' ? db.findConsoleAccount(user.id) : db.findEndUser(user.id)) || stamped;
      const token = auth.createToken(loggedIn, scope);
      const lang = db.getUserLang(loggedIn.id) || 'zh';
      const prefs = db.getUserPrefs(loggedIn.id);
      return sendJson(res, { ok: true, token, user: { ...db.publicUser(loggedIn), lang, prefs } });
    }

    // POST /api/auth/register（邀请码 + 邮箱验证码注册：新用户 byok_required=1，登录后强制绑定 API Key）
    if (p === '/auth/register') {
      if (licenseLockResponse(res)) return; // M4-05：锁定态下不允许注册新账号
      if (!perms.requireQuota(res, 'users')) return; // 套餐配额：用户数量上限（自助注册同样受限）
      if (!rateLimit(req, res, { bucket: 'register', limit: 5, windowMs: 10 * 60_000, label: '注册请求' })) return;
      // 协议勾选强校验：中台配置了任一协议内容时，必须 agreed=true
      const brandNow = db.getBrandSettings();
      const hasLegal = String(brandNow.user_agreement || '').trim() || String(brandNow.privacy_policy || '').trim();
      if (hasLegal && body.agreed !== true) {
        return sendJson(res, { error: '请先阅读并同意《用户协议》与《个人信息保护政策》' }, 400);
      }
      const r = auth.registerUser(body);
      if (!r.ok) return sendJson(res, { error: r.error }, r.status || 400);
      const token = auth.createToken(r.user, 'app');
      return sendJson(res, { ok: true, token, user: db.publicUser(r.user) });
    }

    // POST /api/auth/reset-password（忘记密码：邮箱 + 邮箱验证码 + 新密码；未登录场景）
    if (p === '/auth/reset-password') {
      if (!rateLimit(req, res, { bucket: 'resetpwd', limit: 5, windowMs: 10 * 60_000, label: '重置密码' })) return;
      const r = auth.resetPasswordByEmail(body.email, body.code, body.password, body.scope === 'console' ? 'console' : 'app');
      return sendJson(res, r.ok ? { ok: true } : { error: r.error }, r.ok ? 200 : r.status || 400);
    }

    // POST /api/auth/email-code（邮箱验证码：60s 重发冷却，10 分钟有效；未配 SMTP 时开发模式返回 devCode）
    // purpose: register（注册，缺省）| login（邮箱验证码登录）| reset（重置密码）—— 三者分桶存储、互不通用
    if (p === '/auth/email-code') {
      if (!rateLimit(req, res, { bucket: 'mailcode', limit: 5, windowMs: 10 * 60_000, label: '获取验证码' })) return;
      const r = await emailCode.sendCode(String(body.email || ''), body.purpose);
      return sendJson(res, r.ok ? r : { error: r.error }, r.ok ? 200 : r.status || 400);
    }

    // POST /api/byok/verify（登录用户验证并绑定自己的 API Key）
    if (p === '/byok/verify') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      if (!rateLimit(req, res, { bucket: 'byok', key: a.user.id, limit: 10, windowMs: 60_000, label: '操作' })) return;
      const r = await byok.verifyKey(body);
      if (!r.ok) return sendJson(res, { ok: false, error: r.error }, r.status === 502 ? 502 : 400);
      const updated = byok.saveUserKey(a.user, body, r);
      return sendJson(res, { ok: true, user: db.publicUser(updated) });
    }

    // POST /api/admin/menus 保存菜单配置（{items: [{key, label, sort}]}）
    if (p === '/admin/menus') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = admin.saveMenuConfig(body);
      if (r.ok) invalidateTtl('menus'); // P-3：配置变了 → 立即失效缓存
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 工作流 v2（menu=workflows）：模式列表 + 节点配置（提示词/skill），保存即对下一次构建生效 ----
    // GET /api/admin/modes 见上方全局 405 守卫之前
    // POST /api/admin/modes 新建自定义工作流 {key, name, desc?, baseMode?}（细分领域模式）
    if (p === '/admin/modes' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.createMode(body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflows/draft AI 生成工作流草稿 {prompt, withSkills}（走平台兜底 Key；只返回草稿，不落库）
    if (p === '/admin/workflows/draft' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      body.lang = db.getUserLang(a.user.id) || 'zh'; // 兜底语言（产出语言优先跟随输入内容的语言，见 admin-api#langLine）
      const r = await admin.draftWorkflow(body.prompt, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflows/draft-batch 批量生成工作流清单 {goal, duty, requirement}
    // （平台兜底 Key；AI 接口缺失时返回模拟清单 mocked:true；只回清单，不落库）
    if (p === '/admin/workflows/draft-batch' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      body.lang = db.getUserLang(a.user.id) || 'zh'; // 兜底语言（产出语言优先跟随输入内容的语言，见 admin-api#langLine）
      const r = await admin.draftWorkflowsBatch(body, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflows/create-batch 批量创建工作流 {items:[{name,desc,flow}], audience:{scope:'group',groupIds:[]}}
    // （逐条复用 createMode；可见范围按分组必选；部分失败不阻断，返回 created/failed 明细）
    if (p === '/admin/workflows/create-batch' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.createModesBatch(body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflows/optimize AI 优化现有工作流 {mode, goals[], note}（平台兜底 Key；只回草稿，不落库）
    if (p === '/admin/workflows/optimize' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      body.lang = db.getUserLang(a.user.id) || 'zh'; // 兜底语言（产出语言优先跟随输入内容的语言，见 admin-api#langLine）
      const r = await admin.optimizeWorkflow(body.mode, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode/copy 复制工作流（副本为新自定义工作流，初始 status=draft：草稿态、不发布、用户端不可见）
    const copyModeM = /^\/admin\/modes\/([^/]+)\/copy$/.exec(p);
    if (copyModeM && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.copyMode(decodeURIComponent(copyModeM[1]));
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode/cover 工作流封面：{dataUrl} 上传并设置 / {cover:''} 清除（用户端「新工作」卡片封面）
    // ⚠️ 补注册（2026-10-06）：此前 admin-api 已实现 setWorkflowCover、前端也在调，但漏了这条路由 → 前端收到「未知接口」
    const coverModeM = /^\/admin\/modes\/([^/]+)\/cover$/.exec(p);
    if (coverModeM && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.setWorkflowCover(decodeURIComponent(coverModeM[1]), body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflow-groups 新建 / 改名（带 id）工作流分组 {id?, name}
    if (p === '/admin/workflow-groups') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.saveWorkflowGroup(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflow-groups/:id/delete 删除分组（组内工作流回「未分组」；系统组拒绝）
    const wgDel = /^\/admin\/workflow-groups\/([^/]+)\/delete$/.exec(p);
    if (wgDel) {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.deleteWorkflowGroupApi(decodeURIComponent(wgDel[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/batch-group 批量移动工作流到分组 {modes:[], wfGroupId}（空 = 未分组；上限 200）
    if (p === '/admin/modes/batch-group') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.batchMoveWorkflowsToGroup(body && body.modes, body && body.wfGroupId);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/modes/:mode/group 把工作流移动到分组 {wfGroupId}（空 = 未分组）
    const modeGroup = /^\/admin\/modes\/([^/]+)\/group$/.exec(p);
    if (modeGroup && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.moveWorkflowToGroup(decodeURIComponent(modeGroup[1]), body && body.wfGroupId);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）
    const moveModeM = /^\/admin\/modes\/([^/]+)\/move$/.exec(p);
    if (moveModeM && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.moveMode(decodeURIComponent(moveModeM[1]), body.dir);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode 保存模式 {meta?, config?}（文案 + 节点配置）
    const saveModeM = /^\/admin\/modes\/([^/]+)$/.exec(p);
    if (saveModeM && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.saveMode(decodeURIComponent(saveModeM[1]), body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflows/upload-to-terminal —— V2.2 · 把工作流（含它挂载的 Skill 与知识库）
    // 打包**出站**上传到终端。⚠️ 需同时通过：菜单守卫（admin/workflows）+ 单功能 uploadToTerminal
    //（套餐功能位，见 perms.FEATURE_GUARDS）；未接终端时 Agent 不可用 → 502。
    if (p === '/admin/workflows/upload-to-terminal' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = await admin.uploadWorkflowToTerminal(body && body.mode);
      return sendJson(res, r, r.ok ? 200 : (r.status || 400));
    }
    // POST /api/admin/workflow-market/:id/download —— V2.2 · 从市场下载一份工作流到本实例。
    // 终端侧幂等写 assignment + 记 `download` 动作日志（不是「分发」）→ 心跳（≤60s）落地为本地 tasks，
    // 落地后**全量可改**（本地副本，与终端再无绑定，除非再次下载覆盖）。
    const mkDl = /^\/admin\/workflow-market\/([^/]+)\/download$/.exec(p);
    if (mkDl && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = await admin.downloadFromMarket(decodeURIComponent(mkDl[1]));
      return sendJson(res, r, r.ok ? 200 : (r.status || 502));
    }

    // 兼容旧路由：POST /api/admin/workflows {type, config}
    if (p === '/admin/workflows' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      // 套餐配额：工作流数量上限（同一接口承载新增/编辑 → 仅无 id 时视为新增并校验）
      if (!body.id && !perms.requireQuota(res, 'workflows')) return;
      const r = admin.saveMode(body.type, body);
      // 工作流配置变更 → 广播给所有在线用户端（列表/卡片/向导自动刷新，不必手动刷新页面）
      if (r.ok) { console.log('[sse] 工作流变更广播 workflows，在线数:', sse.clientCount ? sse.clientCount() : '-'); sse.toAll({ type: 'workflows' }); }
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflow/test 工作流试跑（中台专用：平台兜底模型跑生成节点）
    if (p === '/admin/workflow/test' && req.method === 'POST') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = await admin.testWorkflow(body.mode, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- Skill 仓库（menu=skills）----
    // POST /api/admin/skills/draft AI 生成 Skill 草稿 {scene}（平台兜底模型，只回草稿不落库）
    if (p === '/admin/skills/draft' && req.method === 'POST') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      body.lang = db.getUserLang(a.user.id) || 'zh'; // 兜底语言（产出语言优先跟随输入内容的语言，见 admin-api#langLine）
      const r = await admin.draftSkill(body.scene, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/skills 新增/更新 skill {id?, name, description?, content, enabled?}
    if (p === '/admin/skills' && req.method === 'POST') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.saveSkill(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- Skill 分组（2026-10-15；menu=skills）----
    // POST /api/admin/skill-groups 新建 / 改名（带 id）Skill 分组 {id?, name}
    if (p === '/admin/skill-groups') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.saveSkillGroup(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/knowledge-groups 新建 / 改名（带 id）知识库分组 {id?, name}
    if (p === '/admin/knowledge-groups') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.saveKnowledgeGroup(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/knowledge-groups/:id/delete 删除分组（组内知识库回「未分组」；系统组拒绝）
    const kbgDel = /^\/admin\/knowledge-groups\/([^/]+)\/delete$/.exec(p);
    if (kbgDel) {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.deleteKnowledgeGroupApi(decodeURIComponent(kbgDel[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/knowledge/batch-group 批量移动知识库到分组 {ids:[], groupId}（空 = 未分组；上限 200）
    if (p === '/admin/knowledge/batch-group') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.batchMoveKnowledgeToGroup(body && body.ids, body && body.groupId);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/skill-groups/:id/delete 删除分组（组内 Skill 回「未分组」；系统组拒绝）
    const skgDel = /^\/admin\/skill-groups\/([^/]+)\/delete$/.exec(p);
    if (skgDel) {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.deleteSkillGroupApi(decodeURIComponent(skgDel[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/skills/batch-group 批量移动 Skill 到分组 {ids:[], groupId}（空 = 未分组；上限 200）
    if (p === '/admin/skills/batch-group') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.batchMoveSkillsToGroup(body && body.ids, body && body.groupId);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/skills/:id/group 把单个 Skill 移动到分组 {groupId}（空 = 未分组）
    const skGroup = /^\/admin\/skills\/([^/]+)\/group$/.exec(p);
    if (skGroup && req.method === 'POST') {
      const a = guard(req, res, 'menu:skills');
      if (!a.ok) return;
      const r = admin.moveSkillToGroup(decodeURIComponent(skGroup[1]), body && body.groupId);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/console/change-password（登录账号自助修改密码：校验原密码 + 强度）
    if (p === '/console/change-password') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = auth.changePassword(a.user.id, String(body.oldPassword || ''), String(body.newPassword || ''), a.payload && a.payload.scope === 'console' ? 'console' : 'app');
      if (!r.ok) return sendJson(res, { error: r.error }, r.status || 400);
      // M3-05：改密即视为「已履行首登改密」→ 清标记
      try { db.setConsoleMustChange(a.user.id, 0); } catch { /* 老库无该列，忽略 */ }
      // 改密会使旧 token 立即失效（口令指纹变化）→ 这里回发新 token，避免用户被强制登出
      let token = null;
      try { token = auth.createToken(r.user, a.payload && a.payload.scope === 'console' ? 'console' : 'app'); } catch { /* 签发失败则退化为「重新登录」 */ }
      return sendJson(res, { ok: true, token });
    }

    // ---- 账号管理（menu=accounts）----
    // POST /api/admin/knowledge 新建/编辑知识库（B13）{id?, name, description?, enabled?}
    if (p === '/admin/knowledge') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.saveKnowledgeBase(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/knowledge/docs/batch-delete 批量删除条目 {kb_id, ids:[]}（ids 必须属于该库，防跨库误删；单次上限 500）
    if (p === '/admin/knowledge/docs/batch-delete' && req.method === 'POST') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.batchDeleteKnowledgeDocs(body.kb_id, body.ids);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/knowledge/docs 新建/编辑条目（B13）{id?, kb_id, title, content, sort_order?}
    if (p === '/admin/knowledge/docs') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.saveKnowledgeDoc(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/knowledge/import md 导入（B13）{kb_id, text, preview?} —— preview=true 只解析不入库
    if (p === '/admin/knowledge/import') {
      const a = guard(req, res, 'menu:knowledge');
      if (!a.ok) return;
      const r = admin.importKnowledgeMd(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/industry-templates 新增/编辑行业模板（B4）{id?, mode, name, desc?, sort_order?, enabled?}
    if (p === '/admin/industry-templates') {
      const a = guard(req, res, 'menu:workflows');
      if (!a.ok) return;
      const r = admin.saveIndustryTemplate(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/console-accounts 新增中台账号 {username, password, nickname?, permissions?}
    if (p === '/admin/console-accounts') {
      const a = guard(req, res, 'menu:accounts');
      if (!a.ok) return;
      if (!perms.requireQuota(res, 'consoleAccounts')) return; // 套餐配额：中台账号数量上限
      const r = admin.createConsoleAccount(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/console-accounts/:id 编辑中台账号 {nickname?, permissions?}
    const acctUpd = /^\/admin\/console-accounts\/([^/]+)$/.exec(p);
    if (acctUpd) {
      const a = guard(req, res, 'menu:accounts');
      if (!a.ok) return;
      const r = admin.updateConsoleAccount(acctUpd[1], body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 品牌管理（menu=brand）----
    // POST /api/admin/brand 保存品牌配置 {settings: {key: value}}
    if (p === '/admin/brand') {
      const a = guard(req, res, 'menu:brand');
      if (!a.ok) return;
      const r = admin.saveBrand(body);
      if (r.ok) invalidateTtl('brand'); // P-3：配置变了 → 立即失效缓存
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/brand/upload 上传品牌图片 {dataUrl}
    if (p === '/admin/brand/upload') {
      const a = guard(req, res, 'menu:brand');
      if (!a.ok) return;
      const r = admin.uploadBrandImage(body.dataUrl);
      if (r.ok) invalidateTtl('brand'); // 上传后品牌图 URL 变了 → 失效
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 邮件服务（menu=mail）----
    // POST /api/admin/mail 保存邮件服务配置 {settings: {mail_host, mail_user, mail_pass, ...}}
    if (p === '/admin/mail') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      const r = admin.saveMailConfig(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/mail/test 发送测试邮件 {to, settings?}（settings 为页面上未保存的表单值）
    if (p === '/admin/mail/test') {
      const a = guard(req, res, 'menu:mail');
      if (!a.ok) return;
      const r = await admin.testMail(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/users 代开账号（仅 admin）
    if (p === '/admin/users') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      if (!perms.requireQuota(res, 'users')) return; // 套餐配额：用户数量上限（只拦新增，不追溯存量）
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      // 2026-10-05 字段合并：昵称已移除，用户名即展示名（不再接收 nickname 入参）
      const email = String(body.email || '').trim().toLowerCase();
      if (!username || password.length < 6) {
        return sendJson(res, { error: '用户名必填，密码至少 6 位' }, 400);
      }
      if (!emailCode.EMAIL_RE.test(email)) return sendJson(res, { error: '请填写正确的邮箱地址（必填）' }, 400);
      if (db.findUserByUsername(username)) return sendJson(res, { error: '用户名已存在' }, 409);
      if (db.findUserByEmail(email)) return sendJson(res, { error: '该邮箱已被其他账号使用' }, 409);
      // 所属分组（15-用户分组与工作流授权）：传了必须是存在的分组；不传默认未分组
      // 中台账号（role=admin）归「账号管理」管，不参与用户分组，强制不带
      let groupId = null;
      if (body.role !== 'admin' && body.group_id) {
        const g = db.findUserGroupById(body.group_id);
        if (!g) return sendJson(res, { error: '所属分组不存在' }, 400);
        groupId = g.id;
      }
      // 加入「AI 测试组」需双重校验（图形验证码 + 发到**新账号邮箱**的邮箱验证码）；其他分组不受影响
      if (groupId === db.AI_TEST_GROUP_ID) {
        const v = verifyAiGroupJoin(body, [{ email, code: body.emailCode }]);
        if (!v.ok) return sendJson(res, { error: v.error }, v.status);
      }
      const user = {
        id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        username,
        email,
        password_hash: auth.hashPassword(password),
        role: body.role === 'admin' ? 'admin' : 'user',
        status: 'active',
        created_at: new Date().toISOString(),
        // 用户端 AI 调用只走 BYOK（byokOnly，不消耗平台兜底 Key），无 Key 即不可用
        // → 普通用户强制绑定（登录后弹绑定门禁）；中台账号（admin）不登录用户端，无需绑定
        byok_required: body.role === 'admin' ? 0 : 1,
        group_id: groupId,
      };
      db.saveUser(user);
      return sendJson(res, { ok: true, user: db.publicUser(user) });
    }
    // POST /api/admin/users/batch-group 批量调整所属分组（{ user_ids: [], group_id }，空 = 移入未分组）
    // 中台账号（role=admin）不参与分组，批量时自动跳过
    if (p === '/admin/users/batch-group') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const ids = Array.isArray(body.user_ids) ? body.user_ids.map(String).filter(Boolean) : [];
      if (!ids.length) return sendJson(res, { error: '请先勾选要调整的用户' }, 400);
      let groupId = db.UNGROUPED_USER_GROUP_ID;
      if (body.group_id) {
        const g = db.findUserGroupById(body.group_id);
        if (!g) return sendJson(res, { error: '所属分组不存在' }, 400);
        groupId = g.id;
      }
      // 目标 = AI 测试组 → 双重校验：图形验证码 + **每个账号各自**的邮箱验证码（全对才放行）
      if (groupId === db.AI_TEST_GROUP_ID) {
        const codes = (body.codes && typeof body.codes === 'object') ? body.codes : {};
        const items = [];
        for (const id of ids) {
          const u = db.findEndUser(id);
          if (!u) return sendJson(res, { error: '账号不存在' }, 404);
          if (!u.email) return sendJson(res, { error: `账号「${u.username}」未绑定邮箱，无法加入 AI 测试组` }, 400);
          items.push({ email: u.email, code: codes[id] });
        }
        const v = verifyAiGroupJoin(body, items);
        if (!v.ok) return sendJson(res, { error: v.error }, v.status);
      }
      let moved = 0;
      for (const id of ids.slice(0, 500)) {
        const target = db.findEndUser(id); // 用户端用户入口（中台账号天然取不到 → 自动跳过）
        db.saveUser({ ...target, group_id: groupId });
        moved++;
      }
      return sendJson(res, { ok: true, moved, group_id: groupId });
    }
    // POST /api/admin/users/:id/toggle 启停（仅 admin）
    const userToggle = /^\/admin\/users\/([^/]+)\/toggle$/.exec(p);
    if (userToggle) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const target = db.findEndUser(userToggle[1]);
      if (!target) return sendJson(res, { error: '用户不存在' }, 404);
      if (target.id === a.user.id) return sendJson(res, { error: '不能停用当前登录的账号自己' }, 400);
      if (target.username === 'admin' && a.user.username === 'admin') {
        return sendJson(res, { error: '不能停用主管理员账号' }, 400);
      }
      const next = body.status === 'disabled' ? 'disabled' : 'active';
      db.saveUser({ ...target, status: next });
      return sendJson(res, { ok: true, user: db.publicUser({ ...target, status: next }) });
    }
    // POST /api/admin/users/:id/group 调整所属分组（{ group_id }，空 = 移入未分组；调岗场景）
    const userGroupSet = /^\/admin\/users\/([^/]+)\/group$/.exec(p);
    if (userGroupSet) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const target = db.findEndUser(userGroupSet[1]);
      if (!target) return sendJson(res, { error: '用户不存在' }, 404);
      let groupId = db.UNGROUPED_USER_GROUP_ID;
      if (body.group_id) {
        const g = db.findUserGroupById(body.group_id);
        if (!g) return sendJson(res, { error: '所属分组不存在' }, 400);
        groupId = g.id;
      }
      // 目标 = AI 测试组 → 双重校验（邮箱验证码发到**该账号**邮箱）；移出 / 其他分组一律不校验
      if (groupId === db.AI_TEST_GROUP_ID) {
        if (!target.email) return sendJson(res, { error: '该账号未绑定邮箱，无法加入 AI 测试组' }, 400);
        const v = verifyAiGroupJoin(body, [{ email: target.email, code: body.emailCode }]);
        if (!v.ok) return sendJson(res, { error: v.error }, v.status);
      }
      db.saveUser({ ...target, group_id: groupId });
      return sendJson(res, { ok: true, user: db.publicUser({ ...target, group_id: groupId }) });
    }
    // POST /api/admin/tasks/:id/retry 失败重试（仅 admin）
    const taskRetry = /^\/admin\/tasks\/([^/]+)\/retry$/.exec(p);
    if (taskRetry) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = await admin.retryTask(taskRetry[1]);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/tasks/:id/ignore 忽略任务（从任务总览隐藏，**不改任务状态**；仅 admin）
    const taskIgnore = /^\/admin\/tasks\/([^/]+)\/ignore$/.exec(p);
    if (taskIgnore) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = admin.ignoreTask(decodeURIComponent(taskIgnore[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- B1 邀请码 ----
    // POST /api/admin/invites 生成邀请码（{ count?, note?, code? }）
    if (p === '/admin/invites') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const count = Math.min(Math.max(parseInt(body.count, 10) || 1, 1), 50);
      // 套餐配额：邀请码数量上限（本批 count 个也计入，避免「一次批量冲过上限」）
      {
        const lim = perms.limitOf('invites');
        const cur = perms.usageOf('invites');
        if (lim > 0 && cur + count > lim) {
          return sendJson(res, {
            code: 'QUOTA_EXCEEDED',
            error: `已达当前套餐上限：邀请码最多 ${lim} 个（现有 ${cur} 个，本批 ${count} 个）。请先清理，或联系平台管理员升级套餐。`,
          }, 403);
        }
      }
      const note = body.note ? String(body.note).trim() : null;
      // 绑定用户分组（可选）：传了就必须存在，否则 400 —— 避免「填了却没生效」的静默失败
      let groupId = null;
      if (body.groupId !== undefined && body.groupId !== null && String(body.groupId).trim() !== '') {
        groupId = String(body.groupId).trim();
        if (!db.findUserGroupById(groupId)) return sendJson(res, { error: '所选用户分组不存在' }, 400);
      }
      const out = [];
      if (body.code && String(body.code).trim()) {
        const row = adminB.createInvite(note, String(body.code).trim(), groupId);
        out.push({ code: row.code, note: row.note, group_id: groupId, status: 'unused' });
      } else {
        for (let i = 0; i < count; i += 1) {
          const row = adminB.createInvite(note, undefined, groupId);
          out.push({ code: row.code, note: row.note, group_id: groupId, status: 'unused' });
        }
      }
      return sendJson(res, { ok: true, invites: out });
    }
    // POST /api/admin/invites/:code/delete 删除邀请码
    const inviteDel = /^\/admin\/invites\/([^/]+)\/delete$/.exec(p);
    if (inviteDel) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      adminB.removeInvite(decodeURIComponent(inviteDel[1]));
      return sendJson(res, { ok: true });
    }

    // ---- B1 补：重置密码 ----
    // POST /api/admin/users/:id/reset-password（{ password }）
    const userReset = /^\/admin\/users\/([^/]+)\/reset-password$/.exec(p);
    if (userReset) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const target = db.findEndUser(userReset[1]);
      if (!target) return sendJson(res, { error: '用户不存在' }, 404);
      const newPwd = String(body.password || '');
      if (newPwd.length < 6) return sendJson(res, { error: '新密码至少 6 位' }, 400);
      db.saveUser({ ...target, password_hash: auth.hashPassword(newPwd) });
      return sendJson(res, { ok: true });
    }

    // ---- B3 模型管理 ----
    // POST /api/admin/models/verify 保存前真调一次模型接口验证（对齐用户端 BYOK 验证体验）
    if (p === '/admin/models/verify' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      let apiKey = body.api_key;
      // 编辑场景 Key 留空 = 沿用已存 Key 验证
      if ((!apiKey || !apiKey.trim()) && body.id) {
        const row = db.findModel(body.id);
        if (!row) return sendJson(res, { ok: false, error: '模型不存在' }, 404);
        apiKey = row.api_key;
      }
      const r = await byok.verifyKey({
        provider: body.provider, model: body.model, apiKey, apiBase: body.api_base,
      });
      if (!r.ok) return sendJson(res, { ok: false, error: r.error }, r.status === 502 ? 502 : 400);
      return sendJson(res, { ok: true });
    }
    // POST /api/admin/models 新增/编辑模型
    if (p === '/admin/models') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = adminB.saveModel(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/models/:id/status 启停
    const modelStatus = /^\/admin\/models\/([^/]+)\/status$/.exec(p);
    if (modelStatus) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const row = db.findModel(modelStatus[1]);
      if (!row) return sendJson(res, { error: '模型不存在' }, 404);
      const m = db.saveModel({ ...row, status: body.status === 'disabled' ? 'disabled' : 'active', id: row.id });
      return sendJson(res, { ok: true, model: adminB.modelPublic(m) });
    }
    // POST /api/admin/models/:id/default 设为默认
    const modelDefault = /^\/admin\/models\/([^/]+)\/default$/.exec(p);
    if (modelDefault) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const m = db.setDefaultModel(modelDefault[1], body.isDefault !== false);
      if (!m) return sendJson(res, { error: '模型不存在' }, 404);
      return sendJson(res, { ok: true, model: adminB.modelPublic(m) });
    }
    // POST /api/admin/models/:id/delete 删除
    const modelDel = /^\/admin\/models\/([^/]+)\/delete$/.exec(p);
    if (modelDel) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      db.deleteModel(modelDel[1]);
      return sendJson(res, { ok: true });
    }

    // ---- B12 敏感词 ----
    // POST /api/admin/words 新增词条
    if (p === '/admin/words') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = adminB.saveWord(body);
      contentGuard.invalidate(); // 词库变更 → 清缓存，输入侧与产物侧检查立即用新词表
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/words/import 批量导入（body: {rows:[{word,level,category,note}], mode:'overwrite'|'skip'}）
    if (p === '/admin/words/import') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = adminB.importWords(body.rows, body.mode);
      contentGuard.invalidate();
      return sendJson(res, { ok: true, ...r });
    }
    // POST /api/admin/words/:id 更新（level/category/enabled/note）
    const wordUpd = /^\/admin\/words\/([^/]+)$/.exec(p);
    if (wordUpd) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const w = db.updateWord(wordUpd[1], body);
      if (!w) return sendJson(res, { error: '词条不存在' }, 404);
      contentGuard.invalidate();
      return sendJson(res, { ok: true, word: w });
    }
    // POST /api/admin/words/:id/delete 删除
    const wordDel = /^\/admin\/words\/([^/]+)\/delete$/.exec(p);
    if (wordDel) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      db.deleteWord(wordDel[1]);
      contentGuard.invalidate();
      return sendJson(res, { ok: true });
    }

    // ---- 敏感词分组 ----
    // POST /api/admin/word-groups 新建分组（{ name }）
    if (p === '/admin/word-groups') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.saveWordGroup(body.name);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/word-groups/:id 改名（{ name }；系统组拒绝）
    const groupUpd = /^\/admin\/word-groups\/([^/]+)$/.exec(p);
    if (groupUpd) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.updateWordGroup(groupUpd[1], body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/word-groups/:id/delete 删除（组内词条移入「未分组」；系统组拒绝）
    const groupDel = /^\/admin\/word-groups\/([^/]+)\/delete$/.exec(p);
    if (groupDel) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.deleteWordGroup(groupDel[1]);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/admin/user-groups 用户分组 CRUD（15-用户分组与工作流授权；guard 口径同 /admin/users）
    if (p === '/admin/user-groups') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.saveUserGroup(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    const userGroupUpd = /^\/admin\/user-groups\/([^/]+)$/.exec(p);
    if (userGroupUpd) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.updateUserGroup(userGroupUpd[1], body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    const userGroupDel = /^\/admin\/user-groups\/([^/]+)\/delete$/.exec(p);
    if (userGroupDel) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = db.deleteUserGroup(userGroupDel[1]);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- AI 测试通道（2026-10-09）----
    // POST /api/admin/ai-runs 起一个测试任务：以 AI 测试组里的真实账号身份跑用户端完整流程
    if (p === '/admin/ai-runs' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = aiTest.startRun({
        userId: body.userId, workflow: body.workflow, instruction: body.instruction, createdBy: a.user.id,
      });
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/ai-runs/delete 批量删除测试记录（只删中台操作记录，**不影响用户端项目/任务**）
    if (p === '/admin/ai-runs/delete' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const ids = Array.isArray(body.ids) ? body.ids.filter(Boolean) : [];
      if (!ids.length) return sendJson(res, { ok: false, error: '请选择要删除的记录' }, 400);
      return sendJson(res, { ok: true, deleted: db.deleteAiRuns(ids) });
    }
    // POST /api/admin/ai-runs/settings 保存测试通道设置（{ retryMax }；0 = 不重试，上限 10）
    // ⚠️ 必须排在下方 `/admin/ai-runs/:id/stop` 正则之前
    if (p === '/admin/ai-runs/settings' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = aiTest.setRetryMax(body.retryMax);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/ai-runs/optimize 用 AI 优化测试指令（平台兜底模型；只回文本不落库）
    // ⚠️ 必须排在下方 `/admin/ai-runs/:id/stop` 正则之前（两者方法不同不会误命中，但顺序上先精确匹配更稳）
    if (p === '/admin/ai-runs/optimize' && req.method === 'POST') {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = await admin.optimizeAiInstruction(body.instruction, body.workflow);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/ai-runs/:id/stop 停止测试任务（标记 stopped + 尝试停掉在跑的构建）
    const aiRunStop = /^\/admin\/ai-runs\/([^/]+)\/stop$/.exec(p);
    if (aiRunStop) {
      const a = guard(req, res, 'admin');
      if (!a.ok) return;
      const r = await aiTest.stopRun(decodeURIComponent(aiRunStop[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/wizard/parse-doc 上传文档解析（{ name, dataBase64 } → 抽取文本）
    if (p === '/wizard/parse-doc') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const name = String(body.name || '');
      let buf;
      try {
        buf = Buffer.from(String(body.dataBase64 || ''), 'base64');
      } catch (e) {
        return sendJson(res, { error: '文件内容解码失败' }, 400);
      }
      const r = await docParse.parseDoc(name, buf);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/session
    if (p === '/session') {
      if (licenseWriteBlocked(res)) return; // M4-05：宽限期只读（不能新建会话/项目）
      // C-1（安全 P0）：必须登录；归属由服务端从 token 写入，**忽略客户端传入的同名字段**。
      // 修复前该接口无鉴权且采信 meta.username → 未登录即可借用他人 BYOK Key（审计 C-1）。
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const meta = { ...(body.meta || {}) };
      meta.userId = String(a.user.id);
      meta.username = a.user.username;
      // 项目重名拦截（权威校验；前端向导另有实时提示，此处兜底防绕过）。
      // 「继续迭代」豁免：迭代本就要沿用原项目名，产出的下一版仍属于同一个项目。
      // 「单次任务型增加版本」（flow=result 且带 iterateOf）同理 —— 也沿用原项目名续版，一并豁免。
      // 带 iterateOf 时必须校验归属（防拿别人的 taskId 续版 → 越权占用他人项目名）。
      const contTask = meta.iterateOf ? db.loadTask(String(meta.iterateOf)) : null;
      const ownContinuation = !!(contTask && (ownsTask(contTask, a.user) || isAdminUser(a.user)));
      if (meta.type !== build.ITERATE_MODE && !ownContinuation && projectNameTaken(meta.project_name, a.user)) {
        return sendJson(res, {
          error: `已存在同名项目「${String(meta.project_name).trim()}」，请换一个名字`,
          code: 'PROJECT_NAME_TAKEN',
        }, 409);
      }
      // AI 出题模式（input.kind='ai'）：注入工作流的出题配置——题目由挂载的 Skill/知识库驱动生成；
      // 只传 ids（出题时按需加载内容），避免知识库全文随 session 反复落库膨胀
      if (meta.type && meta.type !== build.ITERATE_MODE) {
        // 前端「随便聊聊」卡的 type 是 brainstorm，对应的工作流 key 是 chat——查配置必须用工作流 key
        const wfKey = meta.type === 'brainstorm' ? build.CHAT_MODE : meta.type;
        const wfCfg = build.getWorkflowConfig(wfKey);
        meta.inputKind = wfCfg?.input?.kind || 'ai';
        meta.chatSkills = Array.isArray(wfCfg?.nodeSkills?.chat) ? wfCfg.nodeSkills.chat : [];
        meta.chatKnowledge = Array.isArray(wfCfg?.nodeKnowledge?.chat) ? wfCfg.nodeKnowledge.chat : [];
        // v4 工作形态（T27）：形态与节点开关**快照进会话**——之后中台改配置不影响已建会话的走向
        meta.flow = build.flowOf(wfKey);
        meta.disabledNodes = Array.isArray(wfCfg?.disabledNodes) ? wfCfg.disabledNodes : [];
      }
      // 继续迭代：从原任务取上下文（原项目名 / 类型 / 答案基线 / 原项目摘要），
      // 让本轮只问「改什么」，且产物形态跟随原项目而不是固定 site
      if (meta.type === build.ITERATE_MODE) {
        const orig = meta.iterateOf ? db.loadTask(String(meta.iterateOf)) : null;
        // C-1：迭代必须基于「自己的」项目，禁止拿别人的 taskId 迭代（否则等于读到别人的方案基线）
        if (orig && !ownsTask(orig, a.user) && !isAdminUser(a.user)) {
          return sendJson(res, { error: '无权基于该项目继续迭代' }, 403);
        }
        if (orig) {
          meta.project_name = meta.project_name || orig.projectName || '';
          // 「随便聊聊」的前端卡 key 是 brainstorm，其工作流 key 是 chat——两者都要归一到 chat
          const rawMode = orig.mode || orig.answerJson?.meta?.type || 'site';
          const origMode = rawMode === 'brainstorm' ? build.CHAT_MODE : rawMode;
          // 关键：迭代的 baseMode = 原项目类型（决定页面清单与送 C2 的类型）
          meta.baseMode = build.isBuiltinMode(origMode) ? origMode : build.resolveBaseMode(origMode);
          // 答案基线：本轮只补「改什么」，原 func/user/tech 直接带过来，收敛出的仍是完整需求。
          // 多级回退：任务自带 answerJson → 原会话的 answerJson（部分任务不存 answerJson，
          // 少了这一步基线会断裂 → C2 必填校验失败 → 需求书生成失败）
          const origAj = orig.answerJson
            || (orig.sessionId ? db.loadSession(orig.sessionId)?.answerJson : null)
            || null;
          meta.iterateBase = origAj
            ? { func: origAj.func, user: origAj.user, tech: origAj.tech }
            : null;
          meta.iterateNote = summarizePrdForIterate(orig);
          meta.type_name = meta.type_name || orig.answerJson?.meta?.type_name || origMode;
          // 交付物跟随原项目（2026-10-02）：原项目交付什么格式，本轮就交付什么；
          // 运行时（静态站 / 带后端应用）同样继承。非法/暂缓形态由 pickArtifact 兜底回退。
          const origArtifact = String(orig.artifact || '').trim();
          if (origArtifact) meta.output = origArtifact;
          if (orig.runtime === 'node' || orig.runtime === 'static') meta.inheritRuntime = orig.runtime;
          meta.inheritArtifact = true;
        }
      }
      if (!meta.baseMode) meta.baseMode = build.resolveBaseMode(meta.type); // 自定义模式（中台新建）派生自哪个基础模式 → 决定出题
      const session = createSession(meta);
      // v4 工作形态（T27）：createSession 只拷贝白名单字段，flow / disabledNodes 必须在此补进会话快照
      // —— 快照的意义是「之后中台改配置不影响已建会话的走向」。
      session.meta.flow = meta.flow || 'full';
      session.meta.disabledNodes = Array.isArray(meta.disabledNodes) ? meta.disabledNodes : [];
      sessions.set(session.id, session);
      db.saveSession(session);
      // 单次任务型（flow=result，T27.4）：**不做需求问答** —— 把用户提供的说明 / 上传素材直接当作需求，
      // 建会话即收敛（done=true、answerJson 就绪），用户端随后依次走「生成需求书 → 确认 → 开工」。
      // 注：F2 是 C2 白名单里的「核心功能」槽位，把用户输入并入它可确保内容真的进 PRD（不进则需求为空）。
      if (meta.flow === 'result') {
        const parts = [];
        if (meta.description) parts.push(String(meta.description).trim());
        if (meta.doc_text) parts.push(`【素材内容】\n${String(meta.doc_text).slice(0, 4000)}`);
        session.answers.func.F2 = {
          label: 'custom',
          raw: parts.join('\n\n').slice(0, 5000)
            || `按「${meta.type_name || meta.type}」工作流的既定规范，处理用户提交的内容。`,
        };
        session.done = true;
        session.answerJson = buildAnswerJson(session);
        db.saveSession(session);
        return sendJson(res, { sessionId: session.id, kind: 'done', direct: true, answerJson: session.answerJson, progress: { total: 0, done: 0 } });
      }
      const first = await nextStep(session, [], callerFor(session.meta, 'chat'));
      return sendJson(res, { sessionId: session.id, ...first });
    }

    // POST /api/qa 问答型（flow=answer，T27.6/T27.7）：用户提问 → 依据该工作流挂载的知识库作答
    // 与「需求对话」的区别：那是立项阶段的澄清（AI 问 / 用户答，一次性）；这里是使用阶段的问答（用户问 / AI 答，持续）。
    // 不走构建链路、不建项目：每次提问就是一次 LLM 调用（generate 节点的提示词 + 知识库作为系统提示）。
    if (p === '/qa' && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      // 2026-10-05：问答项目化——带 taskId 时历史取自项目（task.qaMessages），问答逐条落库；
      // 不带 taskId 的一次性调用保持兼容（历史仍由前端传入）
      let mode = String(body.mode || '').trim();
      let task = null;
      const qaTaskId = String(body.taskId || '').trim();
      if (qaTaskId) {
        task = build.getTask(qaTaskId);
        if (!task) return sendJson(res, { error: '项目不存在' }, 404);
        if (!ownsTask(task, a.user) && !isAdminUser(a.user)) return sendJson(res, { error: '无权操作该项目' }, 403);
        if (task.flow !== 'answer') return sendJson(res, { error: '该项目不是问答型' }, 400);
        mode = task.mode;
      }
      if (!mode || !build.allModes().some((x) => x.mode === mode)) return sendJson(res, { error: '未知工作流' }, 400);
      if (build.flowOf(mode) !== 'answer') return sendJson(res, { error: '该工作流不是问答型' }, 400);
      const q = String(body.question || '').trim().slice(0, 2000);
      if (!q) return sendJson(res, { error: '请输入问题' }, 400);
      // ★ meta 必须带 userId（服务端从 token 取，客户端不可伪造）——BYOK 靠它取当前用户的 Key
      const caller = callerFor({ type: mode, userId: a.user.id }, 'generate');
      if (!caller) return sendJson(res, { error: '还没有可用的模型 Key —— 请先在「我的账号」里配置你自己的 API Key' }, 503);
      const hist = (task
        ? (task.qaMessages || []).slice(-8)
        : (Array.isArray(body.history) ? body.history : []).slice(-8))
        .map((m) => `${m && m.role === 'user' ? '用户' : '助手'}：${String((m && m.content) || '').slice(0, 600)}`)
        .filter(Boolean).join('\n');
      // 用户在「告诉我你想做什么」页填的需求背景（有值才拼）
      const descBg = String(body.description || '').trim().slice(0, 1000);
      const prompt = [
        // 语言要求：用平台统一判定口径（llm.langRuleLine —— 检测结论直接写进提示词，最稳）
        // ⚠️ 踩过的坑：只说「跟随输入」不够，且**对话历史的语言也会带跑模型**
        //    （历史全是英文 → 中文提问也回英文），故 hist 段必须显式声明「语言只看本次提问」。
        llm.langRuleLine(q),
        '',
        descBg ? `## 用户背景（提问前填写的需求，供你理解场景；语言与你无关）\n${descBg}\n` : '',
        hist ? `以下是本次对话的上下文（仅供内容参考，不必复述；\n**回答语言只由下一条「用户提问」决定，不要延续上下文所用的语言**）：\n${hist}\n` : '',
        `用户提问：${q}`,
        '',
        '要求：只依据上面的参考资料回答，不要编造；资料里没有的内容，直接说明暂时无法确认，并提示用户可以点「转人工」联系客服。'
          + '回答口语、简洁，像客服说话。',
      ].filter(Boolean).join('\n');
      try {
        const ans = await caller(prompt, { maxTokens: 1024, temperature: 0.3, timeout: 90000 });
        const answer = String(ans || '').trim();
        // 问答项目化：问/答逐条落库（挂 task.qaMessages，与版本评论同模式）
        if (task) {
          const now = new Date().toISOString();
          task.qaMessages = [...(task.qaMessages || []),
            { role: 'user', content: q, ts: now },
            { role: 'assistant', content: answer, ts: new Date(Date.now() + 1).toISOString() }];
          build.saveTask(task); // 落库 + 同步缓存（避免 getTask 副本导致同进程读到旧数据）
        }
        return sendJson(res, { ok: true, answer });
      } catch (e) {
        return sendJson(res, { ok: false, error: `回答失败：${e.message}` }, 502);
      }
    }

    // POST /api/qa/project：问答型「创建项目」（向导确认后调用；继续迭代传 iterateOf → 版本号递增）
    if (p === '/qa/project' && req.method === 'POST') {
      if (licenseWriteBlocked(res)) return; // V2-M4-12：宽限期只读（问答型项目同样不能新建）
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const r = build.createQaTask({
        user: a.user,
        mode: String(body.mode || '').trim(),
        projectName: body.project_name || body.projectName || '',
        description: body.description || '',
        typeName: body.type_name || body.typeName || '',
        iterateOf: body.iterateOf || null,
      });
      if (!r.ok) return sendJson(res, { error: r.error }, 400);
      return sendJson(res, { ok: true, taskId: r.task.taskId, version: r.task.version });
    }

    // POST /api/chat
    if (p === '/chat') {
      if (licenseWriteBlocked(res)) return; // M4-05：宽限期只读
      const a = guard(req, res, 'auth'); // C-1：必须登录 + 会话归属校验
      if (!a.ok) return;
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在或已过期，请重新开始' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      const result = await handleAnswer(session, body.answer || {}, callerFor(session.meta, 'chat'));
      // 收敛即产出「AI 需求理解总结」：摘要页首次渲染就用 AI 自定义分节，不再是固定模板
      if (result && result.kind === 'done') {
        const r = await aiSummaryView(session, callerFor(session.meta, 'chat'), '');
        if (r.view) result.summaryView = r.view;
        // 模型连接中断、且本轮没有任何可用的 AI 摘要 → 把错误交给前端就地提示 + 重试。
        // 绝不下发固定格式兜底：否则用户会把规则拼装误当成「AI 理解了我的需求」。
        if (r.error && !result.summaryView) result.summaryError = r.error;
      }
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/chat/undo
    if (p === '/chat/undo') {
      const a = guard(req, res, 'auth'); // C-1
      if (!a.ok) return;
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      const result = undo(session);
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/prd
    if (p === '/prd') {
      if (licenseWriteBlocked(res)) return; // M4-05：宽限期只读（不能生成 PRD）
      const a = guard(req, res, 'auth'); // C-1
      if (!a.ok) return;
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      if (!session.answerJson) return sendJson(res, { error: '对话尚未收敛，不能生成需求书' }, 400);
      // 单次任务型（result）：不产出需求书（2026-10-07 定盘）。C2 只认 site/portal/tool，
      // 结果型会被映射成 site → 生成「页面清单 + 数据表」的站点式 PRD，污染文档产物。
      // 这里做防御性短接：即使有入口调用也不产出站点需求书。
      if (build.flowOf(session.meta?.type || '') === 'result') {
        return sendJson(res, {
          ok: false, skip: true,
          error: '单次任务型不需要需求书：提交材料后直接开工即可',
        }, 400);
      }
      // C2 白名单只认 site/portal/tool：doc/chat/中台新建的自定义模式在边界映射为最近的可生成类型
      // （answerJson.meta.type 保留原值存库，仅送入 C2 的副本做别名）
      const aj = { ...session.answerJson };
      const c2Type = build.c2TypeOf(session.meta?.type, session.meta?.baseMode);
      if (aj.meta && c2Type !== aj.meta.type) aj.meta = { ...aj.meta, type: c2Type, prd_type_alias: aj.meta.type };
      // 存量修复：「不需要模板」时 template_id 为 null 会被 C2 必填校验拒绝 → 落 'none'
      if (!aj.meta?.template_id) aj.meta = { ...aj.meta, template_id: 'none' };
      let result = c2.buildPrd(aj);
      // P4：M8 LLM 润色（仅润色 features desc，失败静默用骨架预置描述，不阻断 PRD）
      if (result.ok) {
        try {
          const pre = c2.prepareAnswerJson(aj);
          const polished = await c2.polishPrd(result.prd, result.userFacingText, {
            normalized: pre.normalized,
            crop: pre.crop,
            calc: pre.calc,
            llmCaller: callerFor(aj.meta, 'prd') || undefined,
          });
          if (polished && polished.polished) {
            result.prd = polished.prd;
            result.userFacingText = polished.userFacingText;
          }
        } catch { /* 润色失败不阻断 PRD 生成 */ }
      }
      // AI 出题模式：需求书由 AI **真正总结**——按「对话」节点挂载的 Skill（格式规范）+ 知识库，
      // 以用户原话为唯一内容来源重写全文（不是模板拼装）；optN 之类的选项编号替换为业务含义。
      // 失败保留润色文本（AI 出题失败另有「重新连接 AI」交互兜底）。
      // AI 真正做「需求理解总结」：**所有会话类型**（首轮 / 迭代 / 自定义工作流）都走这里——
      // 摘要分节由 AI 按本次需求的实际内容自适应决定，不套固定模板（文档类项目不该出现「给谁用 / 技术说明」）。
      if (result.ok) {
        const aiCaller = callerFor(session.meta, 'chat');
        // 无可用 Key → AI 摘要生成不了：**显式标记 aiError**，前端就地报错 + 重连（不静默降级）
        if (!aiCaller) {
          console.warn('[prd] 无可用 LLM caller（该用户未绑定 Key？）→ 标记 aiError');
          result.aiError = { code: 'NO_LLM_KEY', message: '未配置可用的模型 Key，请先绑定后再试' };
        }
        // 用户原话（最可靠的内容依据）：两处 AI 生成共用
        const raws = [];
        for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
          for (const [k, v] of Object.entries(session.answerJson?.[sec] || {})) {
            if (v && (v.raw || (Array.isArray(v.value) && v.value.length))) {
              raws.push(`${v.label || k}：${Array.isArray(v.value) ? v.value.join('、') : ''}`.trim());
            }
          }
        }
        if (aiCaller) {
          // ① 需求摘要分节（结构化，供摘要页直接渲染）
          try {
            const out = await aiCaller([
              // 语言要求：与「问答型」同源（llm.langRuleLine）—— 样本 = 用户原话（项目名 + 已答内容）
              llm.langRuleLine([session.answerJson?.meta?.project_name || '', ...raws].join('\n')),
              '',
              `用户${session.answerJson?.meta?.nickname || ''}刚完成一轮需求梳理，项目「${session.answerJson?.meta?.project_name || '未命名'}」（类型：${session.answerJson?.meta?.type_name || session.meta?.type || '-'}）。`,
              '',
              '需求书骨架（格式固定，仅作查漏参考）：',
              String(result.userFacingText || '').slice(0, 2500),
              '',
              '用户原话（最可靠依据）：',
              raws.join('\n').slice(0, 3000),
              '',
              '请你**真正理解这个需求**后，为用户写一份「需求理解总结」，让用户一眼确认「你要做的是不是我以为的那个」。',
              '硬要求：',
              '1. **分节与字段由你按本次需求的实际内容决定**——不同项目完全不同：',
              '   · 写文档类需求时，不要出现「给谁用 / 使用规模 / 技术说明 / 页面清单」这类网站字段；',
              '   · 做网站/工具类需求时，才写目标用户、页面/功能、技术约束等；',
              '   · 任何不适用的字段一律不写，不要为了凑结构硬塞。',
              '2. 内容只能来自上面两段材料，禁止编造用户没说过的功能或需求。',
              '3. 每个字段的值用用户自己的话或其忠实概括，简短具体。',
              '4. 严格输出 JSON（不要任何解释文字、不要 Markdown 代码块）：',
              '{"sections":[{"title":"分节标题","items":[{"label":"字段名","value":"字段值"}]}]}',
              '   分节 2-5 个、每节字段 2-8 个，title 简短。',
            ].join('\n'), { maxTokens: 1500, temperature: 0.4, timeout: 60000 });
            const text = typeof out === 'string' ? out : (out?.text || '');
            const m = String(text).match(/\{[\s\S]*\}/);
            if (m) {
              const data = JSON.parse(m[0]);
              const sections = (Array.isArray(data.sections) ? data.sections : [])
                .map((sec) => ({
                  title: String(sec?.title || '').trim(),
                  items: (Array.isArray(sec?.items) ? sec.items : [])
                    .map((it) => ({ label: String(it?.label || '').trim(), value: String(it?.value ?? '').trim() }))
                    .filter((it) => it.label && it.value),
                }))
                .filter((sec) => sec.title && sec.items.length);
              if (sections.length) {
                result.summaryView = { sections };
              } else {
                console.warn('[prd] AI 需求总结为空 → 标记 aiError');
                result.aiError = result.aiError || { code: 'LLM_BAD_RESPONSE', message: '模型返回内容不完整' };
              }
            } else {
              console.warn('[prd] AI 需求总结非 JSON → 标记 aiError');
              result.aiError = result.aiError || { code: 'LLM_BAD_RESPONSE', message: '模型返回内容不完整' };
            }
          } catch (e) {
            console.warn('[prd] AI 需求总结失败：', e && e.message);
            result.aiError = { code: 'LLM_UNAVAILABLE', message: (e && e.message) || '模型连接失败' };
          }
        }
      }
      // ② 需求书正文重写（按挂载 Skill 的格式规范）
      // 模型连接中断时**不再静默保留骨架**：标记 aiError 交给前端就地提示 + 重试。
      // 否则用户会把规则拼装的骨架误当成 AI 重写后的需求书，一路确认/构建全跟着跑偏。
      if (result.ok) {
        const aiCaller2 = callerFor(session.meta, 'chat');
        // 无可用 Key → 正文重写不了：**显式标记 aiError**（不静默保留规则骨架兜底）
        if (!aiCaller2) {
          console.warn('[prd] 无可用 LLM caller → 标记 aiError');
          result.aiError = { code: 'NO_LLM_KEY', message: '未配置可用的模型 Key，请先绑定后再试' };
        }
        if (aiCaller2) {
          try {
            const raws2 = [];
            for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
              for (const [k, v] of Object.entries(session.answerJson?.[sec] || {})) {
                if (v && (v.raw || (Array.isArray(v.value) && v.value.length))) {
                  raws2.push(`${v.label || k}：${Array.isArray(v.value) ? v.value.join('、') : ''}`.trim());
                }
              }
            }
            const fmt = await aiCaller2([
              // 语言要求：与「问答型」同源 —— 样本 = 用户原话（下面第 4 条只是弱提示，这里给显式判定）
              llm.langRuleLine([session.answerJson?.meta?.project_name || '', ...raws2].join('\n')),
              '',
              `用户${session.answerJson?.meta?.nickname || ''}刚和 AI 聊完需求，项目「${session.answerJson?.meta?.project_name || '未命名'}」。`,
              '',
              '下面是初步生成的需求书骨架（格式固定，可能不贴合业务，仅作查漏参考）：',
              result.userFacingText,
              '',
              '收集到的用户原话（最可靠的内容依据）：',
              raws2.join('\n').slice(0, 3000),
              '',
              '请按你在系统提示中收到的格式规范，把这份需求书**重写**为贴合业务的最终版需求书：',
              '1. 分节结构与呈现方式遵循格式规范；没有规范时按业务逻辑自行组织分节；',
              '2. 内容只能来自需求书骨架与用户原话，禁止编造任何功能；',
              '3. 把 opt1/opt2 之类的选项编号替换为其对应的业务含义（从用户原话还原）；',
              '4. 保留对用户有价值的提示（如验收方式、交付说明）；**语言与用户原话一致**、直接输出正文，不要解释。',
              '5. 输出格式：只允许用「一、二、…」或「1. 2.」分节 + 普通换行，禁止使用 ** 加粗、## 标题、--- 分隔线等 Markdown 符号。',
            ].join('\n'), { maxTokens: 1200, temperature: 0.5, timeout: 45000 });
            if (typeof fmt === 'string' && fmt.trim().length > 100) {
              result.userFacingText = fmt.trim();
              console.log('[prd] AI 正文重写生效，长度', result.userFacingText.length);
            } else {
              console.warn('[prd] AI 正文重写返回过短：', typeof fmt, fmt ? String(fmt).length : 0);
              result.aiError = { code: 'LLM_BAD_RESPONSE', message: '模型返回内容不完整' };
            }
          } catch (e) {
            console.warn('[prd] AI 正文重写失败：', e && e.message);
            result.aiError = { code: 'LLM_UNAVAILABLE', message: (e && e.message) || '模型连接失败' };
          }
        }
      }
      if (result.ok && body.edits && typeof body.edits.name === 'string' && body.edits.name.trim()) {
        const edited = c2.m7.applyEdits(result.prd, { name: body.edits.name.trim() });
        if (edited.ok) {
          result.userFacingText = c2.m7.patchUserText(result.userFacingText, edited.prd);
          result.prd = edited.prd;
        }
      }
      session.prdResult = result;
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/build/:id/comment：版本评论（多条追加，存 task JSON；显示=用户名+时间+内容）
    const cmMatch = /^\/build\/([^/]+)\/comment$/.exec(p);
    if (cmMatch && req.method === 'POST') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(cmMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权操作该任务' }, 403);
      }
      const text = String(body.text ?? '').trim().slice(0, 200);
      if (!text) return sendJson(res, { error: '评论内容不能为空' }, 400);
      task.comments = Array.isArray(task.comments) ? task.comments : [];
      const c = { id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, user: a.user.username, avatar: a.user.avatarUrl || null, text, createdAt: new Date().toISOString() };
      task.comments.push(c);
      build.saveTask(task); // 落库 + 同步缓存（避免 getTask 副本导致同进程读到旧数据）
      return sendJson(res, { ok: true, comment: c });
    }


    // POST /api/summary/regenerate
    // 步骤 3（确认需求摘要）断线重试：重新调模型生成「AI 需求理解总结」。
    // 摘要首次生成发生在 /api/chat 收敛时；若模型断开，收敛响应会带 summaryError，
    // 前端在当前页就地报错，由用户点「重新连接」触发本接口 —— 全程不展示固定格式兜底。
    // 统一返回 200 + ok 字段（鉴权类仍走 404/403），便于前端据 errorCode 区分断线原因。
    if (p === '/summary/regenerate') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      if (!session.answerJson) {
        return sendJson(res, { ok: false, errorCode: 'NOT_CONVERGED', error: '对话尚未收敛，无法生成摘要' }, 200);
      }
      const caller = callerFor(session.meta, 'chat');
      if (!caller) {
        return sendJson(res, { ok: false, errorCode: 'NO_LLM_KEY', error: '未配置可用的模型 Key，请先绑定' }, 200);
      }
      const r = await aiSummaryView(session, caller, '');
      if (r.view) return sendJson(res, { ok: true, summaryView: r.view }, 200);
      const err = r.error || { code: 'LLM_UNAVAILABLE', message: '模型连接失败' };
      return sendJson(res, { ok: false, errorCode: err.code, error: err.message }, 200);
    }

    // POST /api/prd/confirm
    if (p === '/prd/confirm') {
      const a = guard(req, res, 'auth'); // C-1
      if (!a.ok) return;
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      if (!session.prdResult || !session.prdResult.ok) {
        return sendJson(res, { error: '需求书未生成或生成失败，请先返回确认' }, 400);
      }
      const locked = c2.m7.confirm({
        prd: session.prdResult.prd,
        answerJson: session.answerJson,
        currentStatus: c2.STATUS.PRD_READY,
      });
      if (locked.ok && locked.lockedPrd) session.prdResult.prd = locked.lockedPrd;
      db.saveSession(session);
      return sendJson(res, locked);
    }

    // POST /api/my/tasks/:taskId/retry（失败任务**重新发起**：用原始需求重跑，非「继续迭代」）
    // 需登录 + 归属校验；**仅 FAILED 状态**可重试（成功返回新 taskId，前端重拉列表定位新版本）
    const myRetryMatch = /^\/my\/tasks\/([^/]+)\/retry$/.exec(p);
    if (myRetryMatch) {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(myRetryMatch[1]) || db.loadTask(myRetryMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权操作该项目' }, 403);
      }
      if (task.status !== 'FAILED') return sendJson(res, { error: '仅失败的任务可以重试' }, 400);
      const r = await admin.retryTask(myRetryMatch[1]);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/my/tasks/:taskId/description（改项目描述；需登录 + 归属校验）
    // 存量项目（改造前创建）的 description 在建会话时被丢掉了，这里给一条补录/修改的路径。
    const myDescMatch = /^\/my\/tasks\/([^/]+)\/description$/.exec(p);
    if (myDescMatch) {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(myDescMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权修改该项目' }, 403);
      }
      const desc = String(body.description || '').trim().slice(0, PROJECT_DESC_MAX);
      // 无会话任务（问答型：不走会话/PRD 链路，description 自身就存在 task 上，见 createQaTask）
      // —— 2026-10-07 修：原实现只认 session.meta.description，问答型点「编辑项目描述」必被 400
      //    「该项目没有可编辑的会话」，而右栏问答面板正好带着这个编辑入口 → 用户点了就是死路。
      //    注意必须走 build.saveTask（落库 + 同步缓存），直接 db.saveTask 会让同进程读到旧描述。
      if (!task.sessionId) {
        task.description = desc;
        build.saveTask(task);
        return sendJson(res, { ok: true, description: desc });
      }
      const session = getSessionSafe(task.sessionId) || db.loadSession(task.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      session.meta = session.meta || {};
      session.meta.description = desc;
      sessions.set(session.id, session);
      db.saveSession(session);
      return sendJson(res, { ok: true, description: session.meta.description });
    }

    // POST /api/build
    if (p === '/build') {
      if (licenseWriteBlocked(res)) return; // M4-05：宽限期只读（不能启动构建/生成）
      const a = guard(req, res, 'auth'); // C-1：必须登录 + 会话归属校验
      if (!a.ok) return;
      if (!rateLimit(req, res, { bucket: 'build', limit: 20, windowMs: 60_000, label: '构建请求' })) return;
      // R-2：单用户产物配额 —— 防一个人把磁盘刷满（超限 429；超过 TTL 的产物会自动清理）
      const quota = gc.checkQuota(a.user.id, a.user.username);
      if (!quota.ok) {
        const mb = (n) => Math.round(n / 1048576);
        return sendJson(res, {
          error: `你的产物占用已达上限（${mb(quota.usedBytes)}MB / ${mb(quota.quotaBytes)}MB）。`
            + `超过 ${gc.getConfig().ttlHours} 小时的产物会自动清理，请稍后再试，或先删除不再需要的项目。`,
          code: 'QUOTA_EXCEEDED',
        }, 429);
      }
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      if (!ownsSession(session, a.user)) return sendJson(res, { error: '无权操作该会话' }, 403);
      const r = await build.startBuild({
        sessionId: body.sessionId,
        getSession: (sid) => getSessionSafe(sid),
      });
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/build/:id/stop
    // C-2：需登录 + 归属校验（修复前任何人可中断他人构建 = 拒绝服务）
    const buildStopMatch = /^\/build\/([^/]+)\/stop$/.exec(p);
    if (buildStopMatch) {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildStopMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权停止该任务' }, 403);
      }
      const r = build.stopBuild(buildStopMatch[1]);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/build/:id/accept
    // C-2：需登录 + 归属校验（修复前任何人可伪造验收）
    const buildAcceptMatch = /^\/build\/([^/]+)\/accept$/.exec(p);
    if (buildAcceptMatch) {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const task = build.getTask(buildAcceptMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      if (!ownsTask(task, a.user) && !isAdminUser(a.user)) {
        return sendJson(res, { error: '无权验收该任务' }, 403);
      }
      const r = build.acceptBuild(buildAcceptMatch[1]);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    return sendJson(res, { error: `未知接口 ${p}` }, 404);
  } catch (err) {
    // 统一错误响应：4xx 回显业务错误；5xx 只回通用文案 + traceId（内部细节只进日志）
    return errorResponse(res, err, traceId);
  }
});

// 直接运行时监听；被 require（QA 测试 listen(0) 随机端口）时不自动监听
if (require.main === module) {
  /**
   * 监听地址（安全复审 2026-10-11 M-B）。
   * 背景：Node 默认绑 `0.0.0.0` → 若云安全组误放行 3101，即可**绕过 Nginx**（限流、TLS、安全响应头、
   * body 上限）直连后端；且模板设了 `JAI_TRUST_PROXY=1`，直连者可伪造 `X-Real-IP`/`X-Forwarded-For`
   * 绕过全部按 IP 的限流（登录爆破、发码轰炸）。
   * 默认策略：**生产绑回环**（由 Nginx 反代访问，与部署手册「3101 仅内网」一致）；
   *           需要「单端口 IP 直访」等直连形态时显式设 `JAI_BIND=0.0.0.0`。
   */
  const BIND = String(process.env.JAI_BIND || (IS_PROD ? '127.0.0.1' : '0.0.0.0')).trim();
  const isLoopback = BIND === '127.0.0.1' || BIND === 'localhost' || BIND === '::1';
  server.listen(PORT, BIND, () => {
    logger.info('server started', { port: PORT, bind: BIND, url: `http://localhost:${PORT}` });

    // T62（2026-10-11）：**启动自检** —— 把「超过阈值仍无进展」的运行态任务标为 FAILED(STALLED)。
    // 场景：3101 被重启后留下 BUILDING 孤儿任务 → 用户端删不掉（运行态拦截）、中台不能重试（仅 FAILED）。
    // 自检后这些任务变 FAILED → 用户可重试 / 删除。不 await，失败也不阻断服务启动。
    build.sweepStalledTasks({ logger }).catch((e) => {
      logger.error('sweepStalledTasks failed', { err: String((e && e.message) || e) });
    });

    // V2.0 M3：实例 Agent（出站心跳 + 期望态对账）。未配置 JAI_TERMINAL_URL → 直接返回，独立部署零影响。
    try { agent.start(); } catch (e) {
      logger.error('agent start failed', { err: String((e && e.message) || e) });
    }

    // 产物预览服务（2026-10-27）：独立端口 + 只读托管 + 票据鉴权。
    // 起来失败不阻断主服务（用户仍可下载交付包，只是不能在线运行）。
    preview.start().catch((e) => {
      logger.error('预览服务启动失败（不影响主服务）', {
        err: String((e && e.message) || e), basePort: process.env.JAI_PREVIEW_PORT || 3103,
      });
    });
    // 预览缓存定时清理：材料化目录会随版本累积，每小时扫一遍超过 2 小时的
    setInterval(() => {
      try { preview.sweep(); } catch { /* 清理失败不影响主流程 */ }
    }, 3600 * 1000).unref?.();
  });
  if (!isLoopback) {
    logger.warn('服务监听在非回环地址', {
      bind: BIND,
      hint: '确认云安全组/防火墙**未**放行该端口，否则可绕过 Nginx 直连后端（限流/TLS/安全头均失效）',
    });
    // 同时用 console 打一遍：运维看 systemd 日志时更容易注意到（logger 是单行 JSON）
    console.warn(`[安全] 3101 监听 ${BIND}（非回环）。请确认安全组未放行 3101；如需直连请显式设置 JAI_BIND。`);
  }

  // R-2：产物定时清理（默认 TTL 72h）。isActive 让正在构建的任务免于被清。
  gc.startGc({ isActive: (taskId) => build.tasks.has(taskId) });

  // 优雅退出：停掉所有孤儿沙箱（SIGINT = Ctrl+C；SIGTERM = systemd stop / kill）
  const shutdown = (sig) => {
    logger.warn('shutting down', { signal: sig });
    try { preview.stop(); } catch { /* 退出路径不阻断 */ }
    for (const t of build.tasks.values()) {
      if (t.c3Result?.pidHandle) {
        try { build.stopBuild(t.taskId); } catch { /* 退出路径不阻断 */ }
      }
    }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // ---- 可靠性兜底：不让单个异常 / 未处理的 Promise 拒绝拖垮整个服务 ----
  // 1) unhandledRejection：**只记录、不退出**。
  //    Node 默认会把它升级为 uncaughtException 并终止进程；而本项目大量使用 async
  //    （LLM 调用 / 构建编排 / 邮件 / SSE 推送），任何漏 catch 的异步路径都会直接打死 3101，
  //    导致所有在线用户断线。注册本 handler 后进程继续服务，问题以日志形式暴露。
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled rejection (ignored, process continues)', {
      reason: reason instanceof Error ? (reason.stack || reason.message) : String(reason),
    });
  });
  // 2) uncaughtException：进程状态可能已不可信 → 记录后**延迟退出**，
  //    交给 systemd（Restart=on-failure）拉起。延迟 1s 是给在途请求一点收尾窗口。
  process.on('uncaughtException', (err) => {
    logger.error('uncaught exception, exiting in 1s (systemd will restart)', { err });
    setTimeout(() => process.exit(1), 1000).unref();
  });
}

module.exports = { server, sessions, getSessionSafe };
