/**
 * pickai.work · 中台管理 API（给 pickai.work 业务中台 console 用，全部需 admin token）
 * 路由（由 index.cjs 挂载，prefix /api/admin）：
 *   GET  /admin/tasks              任务总览（全量，含用户名/项目名/状态/预览/zip）
 *   GET  /admin/tasks/:id          单个任务详情（含 prd 摘要）
 *   POST /admin/tasks/:id/retry    失败任务重试（原 prd+answerJson 重跑，停旧启新）
 *   GET  /admin/users              用户列表
 *   POST /admin/users              中台代开账号 {username, password, role?}（2026-10-05 起昵称字段已移除，用户名即展示名）
 *   POST /admin/users/:id/toggle   启用/停用 {status: active|disabled}
 *   （2026-10-02 移除：GET /admin/templates 模板库总览 —— 随脚手架机制移除）
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const build = require('./build-orchestrator.cjs');
const qb = require('./question-bank.cjs');
const c1 = require('./c1-mock.cjs'); // 需求澄清槽位目录（AI 生成工作流时按场景给 clarify.skip 建议，2026-10-10）
const kbMd = require('./kb-md.cjs'); // B13：知识库 md 解析（严格按制作规范，零依赖）
const c5 = require('../engines/c5-generate/src/index');
const llm = require('./llm.cjs');
const emailCode = require('./email-code.cjs');
const mailTpl = require('./mail-template.cjs');
const { buildVersionMap } = require('./version.cjs'); // 版本号列表补算（与打包命名同口径，见 server/version.cjs）
const artifacts = require('../engines/artifacts/index'); // v3 产出物注册表（中台勾选框数据源）
const gc = require('./gc.cjs'); // 产物空间策略（清理周期 / 单用户配额；中台「空间设置」）
const logger = require('./logger.cjs');

// 注（2026-10-02 移除）：原 SCAFFOLDS_ROOT（scaffolds/ 目录）已随脚手架机制移除。
const { UPLOADS_DIR, BG_DIR } = require('./paths.cjs');
// V2.0 M3-04：实例 Agent（读终端下发的「启用菜单清单」）。agent 不反向依赖本模块 → 无循环。
// ⚠️ 为兼容「未接终端」的独立部署，这里**只读**；agent 未启用时 effectiveMenuKeys() 返回 null = 全量。
const agent = require('./agent.cjs');

/** 中台菜单白名单（与 console 前端 menus.js 对齐） */
// 注：2026-10-02 移除 'templates'（模板库页随脚手架机制一并移除）
const CONSOLE_MENUS = ['stats', 'tasks', 'users', 'tickets', 'invites', 'accounts', 'models', 'words', 'workflows', 'aiTest', 'skills', 'knowledge', 'announcements', 'brand', 'mail'];

/**
 * M3-04 · 生效菜单 = 白名单 ∩ 终端下发的启用清单。
 * · 未接终端（清单为 null）→ 全量白名单（兼容既有独立部署，行为零变化）；
 * · 已接管 → 只保留终端勾选项；**清单外的项（含实例不认识的）一律忽略**，不渲染空入口。
 */
function effectiveConsoleMenus() {
  let keys = null;
  try { keys = agent.effectiveMenuKeys(); } catch { keys = null; }
  if (!keys) return CONSOLE_MENUS;
  const set = new Set(keys.map(String));
  return CONSOLE_MENUS.filter((k) => set.has(k));
}

/** 品牌配置 key 白名单 */
const BRAND_KEYS = [
  'console_page_title', 'console_browser_title', 'console_slogan', 'console_logo', 'console_login_bg',
  'app_page_title', 'app_browser_title', 'app_slogan', 'app_logo', 'app_login_bg', 'app_default_bg', 'app_default_bg_opacity',
  'footer_copyright', 'footer_icp', // 登录页底部版权信息 + 备案号（中台/用户端共用一对）
  'user_agreement', 'privacy_policy', // 注册协议：用户端注册勾选《用户协议》《个人信息保护政策》正文
];

/** 邮件服务配置 key 白名单（存 mail_settings 表，字段名与 email-code.cjs 对齐） */
const MAIL_KEYS = [
  'mail_enabled', 'mail_host', 'mail_port', 'mail_user', 'mail_pass',
  'mail_from', 'mail_from_name', 'mail_secure',
  // 邮件品牌样式（2026-10-02）：站点访问地址（拼图片绝对链接）+ 顶部 Banner + 底部 Logo
  'mail_site_url', 'mail_banner_url', 'mail_logo_mode', 'mail_logo_url',
  // 默认发送语言（2026-10-11 多语言邮件）：zh / en；收件人语言不可识别时用它选模板语言版本
  'mail_lang',
];

/** 常用邮箱服务商预设（中台「邮件服务」页下拉用） */
const MAIL_PRESETS = [
  { key: 'qq', name: 'QQ 邮箱', host: 'smtp.qq.com', port: 465, secure: '1', hint: '邮箱设置 → 账户 → 开启 SMTP 服务，会得到 16 位授权码（不是登录密码）' },
  { key: 'qqex', name: '腾讯企业邮', host: 'smtp.exmail.qq.com', port: 465, secure: '1', hint: '邮箱设置 → 客户端设置 → 开启 SMTP；密码填登录密码或客户端专用密码' },
  { key: '163', name: '163 邮箱', host: 'smtp.163.com', port: 465, secure: '1', hint: '设置 → POP3/SMTP/IMAP → 开启 SMTP 服务，授权码即密码' },
  { key: 'aliyun', name: '阿里云邮件推送', host: 'smtpdm.aliyun.com', port: 465, secure: '1', hint: '需先在阿里云控制台配置发信地址，并给域名配好 SPF/DKIM 解析' },
  { key: 'gmail', name: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: '1', hint: '需开启两步验证后生成「应用专用密码」' },
  { key: 'custom', name: '自定义 SMTP', host: '', port: 465, secure: '1', hint: '填服务商提供的 SMTP 服务器地址，建议使用 SSL 加密端口 465' },
];

/** admin 权限守卫：从 req 解析用户并校验 role=admin */
function requireAdmin(req) {
  const a = auth.requireAuth(req);
  if (!a.ok) return { ok: false, status: 401, error: a.error };
  if (a.user.role !== 'admin') return { ok: false, status: 403, error: '需要管理员权限' };
  return { ok: true, user: a.user };
}

/** 菜单级权限守卫：admin 且（终端已启用 且 账号权限允许） */
function requireMenu(req, menuKey) {
  const a = requireAdmin(req);
  if (!a.ok) return a;
  // M3-04：终端接管时，启用清单优先级最高 —— 实例侧**改不了**（即便账号权限里有，也不放行）
  if (!effectiveConsoleMenus().includes(menuKey)) {
    return { ok: false, status: 403, error: `该功能未在终端平台启用（${menuKey}）` };
  }
  let perms = null;
  try { perms = a.user.menu_permissions ? JSON.parse(a.user.menu_permissions) : null; } catch { perms = null; }
  if (perms && Array.isArray(perms) && !perms.includes(menuKey)) {
    return { ok: false, status: 403, error: `当前账号没有「${menuKey}」菜单的访问权限` };
  }
  return a;
}

/**
 * 任务「类型」= 任务**自身的工作流 mode**（中台「工作流」配置里的那个名字）。列表 / 详情共用。
 *
 * ⚠️ 2026-10-11 二次修正：**删掉「同项目非首版一律改写成『继续迭代』」的旧口径**（两处都错）：
 *   · **多余**：真正的「继续迭代」任务，其 mode 本就是 `iterate`（用户端点「继续迭代」→ `startIterate` 传
 *     `type: 'iterate'`）→ 直接显示 `iterate` 即「继续迭代」，无需按版本序号改写；
 *   · **误导**：**重试**（T55：就地重启同一任务，mode 不变）、**同项目重名再建**、以及问答型 / 单次任务型
 *     的**新建版本**（T56），它们的 mode 仍是**原工作流** —— 被强行显示成「继续迭代」是错的。
 *     （用户 2026-10-11 反馈：重试后类型应显示**原来的模式名称**，不是继续迭代。）
 *
 * ⇒ 类型列只认任务自身 mode，**不再按版本序号改写**；「继续迭代」只在任务真的是 iterate 工作流时出现。
 */
const taskTypeOf = (t) => t.mode || t.answerJson?.meta?.type || t.prd?.project?.type || null;

/** 任务总览：tasks 表 join sessions 表 → 用户名 + 项目名 */
function listTasks() {
  // 2026-10-07 性能优化：会话批量取（原为每条任务 loadSession 一次 = N+1）。
  // 中台需看全部任务，故 task 仍全量取；但避免逐条 SQL 往返。
  // ⚠️ **不要**在这里过滤 ignored：忽略只用于「最近失败」提醒（见 admin-b 的 failedRecent），
  //    任务本身仍要在总览列表里显示（2026-10-10 用户澄清：原先误做成「忽略后列表里不见了」）
  const all = db.loadTasks();
  const sessMap = db.loadSessionsByIds(all.map((t) => t.sessionId));
  // 归属用户名兜底链（2026-10-10）：session.meta → task.sessionUsername → 用 task.userId 反查用户。
  // 问答型任务（flow=answer）**不建会话**（sessionId=null），只靠 session 取会显示成「（未登录）」。
  // userId 反查按去重后的 id 批量做，避免 N+1。
  const uidName = new Map();
  for (const id of new Set(all.map((t) => t.userId).filter(Boolean))) {
    const u = db.findUserById(String(id));
    if (u) uidName.set(String(id), u.username);
  }
  const entries = all.map((t) => ({
    t,
    session: t.sessionId ? (sessMap.get(String(t.sessionId)) || null) : null,
  }));
  const versionOf = buildVersionMap(entries);
  // 归属用户名兜底（session → task.sessionUsername → userId 反查）：问答型 sessionId=null 只能走兜底
  const nameOfEntry = ({ t, session }) => session?.meta?.username || t.sessionUsername || uidName.get(String(t.userId)) || null;
  return entries
    .map(({ t, session }) => {
      // 归属用户：**session 取不到时回退任务自带的 sessionUsername / userId**（startBuild 与 createQaTask 都会写），
      // 否则历史/已清理 session 的任务、以及问答型（sessionId=null）任务会显示成「（未登录）」（2026-10-10 用户反馈）
      const username = nameOfEntry({ t, session });
      const nickname = session?.meta?.nickname || null;
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: taskTypeOf(t),
        // 工作形态（full 项目型 / result 单次任务型 / answer 问答型）—— 中台列表「形态」列
        flow: t.flow || build.flowOf(t.mode || ''),
        // 版本号：同名同用户每跑一次任务 +0.1（历史任务按序号补算）
        version: t.version || versionOf.get(t.taskId) || null,
        status: t.status,
        ignored: !!t.ignored, // 已忽略（仅影响「最近失败」提醒，不影响本列表显示）
        username,
        nickname,
        createdAt: t.startedAt || t.createdAt || null,
        finishedAt: t.finishedAt || null,
        previewUrl: t.previewUrl || null,
        packagePath: t.packagePath || null,
        error: t.error || null,
        c3Pages: t.c3Result?.pages?.length ?? 0,
        currentStage: t.stages?.find((s) => s.status === 'running')?.label || null,
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt) || ''));
}

/** 单个任务详情：剥离超大字段后给摘要（读 db 全量，因 build.getTask 会剥离 prd） */
function taskDetail(taskId) {
  const raw = db.loadTask(taskId) || null;
  if (!raw) return null;
  const t = raw;
  const session = t.sessionId ? db.loadSession(t.sessionId) : null;
  // 版本号与类型均与列表同口径（详情是低频操作，直接复用列表结果，避免两处口径分叉）
  const listRow = listTasks().find((x) => x.taskId === taskId);
  const version = t.version || listRow?.version || null;
  return {
    taskId: t.taskId,
    sessionId: t.sessionId,
    projectName: t.projectName || '未命名',
    // 类型 = 工作流模式（与列表同口径：任务自身 mode；不按版本序号改写成「继续迭代」）
    projectType: listRow ? listRow.projectType : taskTypeOf(t),
    version,
    status: t.status,
    username: session?.meta?.username || t.sessionUsername || uidName.get(String(t.userId)) || null,
    nickname: session?.meta?.nickname || null,
    createdAt: t.startedAt || t.createdAt,
    finishedAt: t.finishedAt,
    previewUrl: t.previewUrl,
    packagePath: t.packagePath,
    credentials: t.credentials || null, // 产物含账号体系时的演示账号（admin + 随机 8 位密码）
    error: t.error,
    stages: t.stages || [],
    logs: (t.logs || []).slice(-30),
    testReport: t.testReport || [],
    prdSummary: t.prd?.project
      ? { name: t.prd.project.name, type: t.prd.project.type, pages: t.prd.pages?.length ?? 0, features: t.prd.features?.length ?? 0 }
      : null,
  };
}

/**
 * 中台「忽略」任务（2026-10-09）：只把它从任务总览隐藏，**不改任务状态**（仍显示为失败/已停止）。
 * 场景：失败任务不打算重试，又不想它一直占着「最近失败」提醒。
 */
function ignoreTask(taskId) {
  return db.setTaskIgnored(taskId, true) ? { ok: true } : { ok: false, status: 404, error: '任务不存在' };
}

/**
 * AI 优化测试指令（2026-10-09）：把管理员写的简短指令扩写成一段**可直接作为需求输入**的完整描述。
 * 走**平台兜底模型**（中台侧 AI，不消耗任何用户 BYOK）；只返回文本，不落库。
 */
async function optimizeAiInstruction(instruction, workflow) {
  const text = String(instruction || '').trim().slice(0, 2000);
  if (!text) return { ok: false, status: 400, error: '请先填写测试指令' };
  const caller = llm.makeCaller(null, { byokOnly: false });
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法优化（请先在「模型管理」启用一个）' };
  const prompt = [
    '你是资深测试工程师。请把下面这条平台测试指令，扩写成一段**可直接作为产品需求输入**的完整描述。',
    workflow ? `（被测工作流：${workflow}）` : '',
    '要求：',
    '1. 保留原意与核心诉求，不要发明与原意无关的功能；',
    '2. 补全必要信息：目标用户、核心功能点、内容与结构、风格取向；',
    '3. 只输出**一段自然语言**（2~5 句），不要标题、不要列表、不要任何解释；',
    '4. 输出语言与输入保持一致。',
    `\n【原始指令】\n${text}`,
  ].filter(Boolean).join('\n');
  try {
    const out = String((await caller(prompt, { maxTokens: 600, temperature: 0.5 })) || '').trim();
    if (!out) return { ok: false, status: 502, error: '模型没有返回内容，请重试' };
    return { ok: true, instruction: out };
  } catch (e) {
    return { ok: false, status: 502, error: `优化失败：${e.message}` };
  }
}

/**
 * 失败任务重试 = **重新发起（就地重启同一个任务）**，**不是「继续迭代」**。
 *
 * ⚠️ 2026-10-11 修正：原实现走 `startBuild` → 每次都生成**新 taskId / 新版本**（v+0.1），
 *    用户在中台点「重试」看到版本号一路涨，与「继续迭代」完全一样（用户反馈）。
 *    现改为 `build.restartTask`：**同 taskId / 同版本号**复位后重跑，不新增版本、不继承上一版文件。
 *
 * 项目型（full）需 prd + answerJson；**单次任务型（result）无需求书，仅需 answerJson**。
 * 中台「任务总览」与用户端「版本详情」共用本实现 —— 两端语义一致。
 */
async function retryTask(taskId) {
  const r = await build.restartTask(taskId);
  if (!r.ok) return { ok: false, status: r.error === '任务不存在' ? 404 : 400, error: r.error };
  return { ok: true, taskId: r.taskId, status: r.status };
}

// 注（2026-10-02 移除）：原「模板库总览」（扫描 scaffolds/ 目录）已随脚手架机制移除。

// ---- 账号管理（中台登录账号，role=admin）----

/** 中台账号列表 */
function listConsoleAccounts() {
  return db.listConsoleAccounts().map(db.publicUser);
}

/** 规范化菜单权限：仅保留白名单 key；空数组视为 null（全部权限） */
function normalizePermissions(input) {
  if (input == null) return null;
  if (!Array.isArray(input)) return null;
  const clean = [...new Set(input.map((s) => String(s).trim()).filter((s) => CONSOLE_MENUS.includes(s)))];
  if (clean.length === 0 || clean.length === CONSOLE_MENUS.length) return null;
  return JSON.stringify(clean);
}

/** 工单类型全集（与 db.TICKET_TYPES 同源；客服默认负责全部） */
const SUPPORT_TYPES_ALL = db.TICKET_TYPES;

/** 客服字段归一化：isSupport 布尔；types 白名单数组（勾满 = 全部 → 存 null，将来新增类型自动覆盖） */
function normalizeSupport(body, prev) {
  const isSupport = body.isSupport === undefined ? !!(prev && prev.is_support) : !!body.isSupport;
  let types = prev ? (prev.support_types || null) : null;
  if (body.supportTypes !== undefined) {
    const clean = (Array.isArray(body.supportTypes) ? body.supportTypes : [])
      .map(String).filter((x) => SUPPORT_TYPES_ALL.includes(x));
    types = clean.length && clean.length < SUPPORT_TYPES_ALL.length ? clean : null;
  }
  return { isSupport, types };
}

/** 新增中台账号 {username, password, nickname?, permissions?} */
function createConsoleAccount(body) {
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const nickname = String(body.nickname || username).trim();
  const email = String(body.email || '').trim().toLowerCase();
  if (!username || !/^[\w\u4e00-\u9fa5-]{2,24}$/.test(username)) {
    return { ok: false, status: 400, error: '用户名必填（2-24 位中文/字母/数字/下划线/连字符）' };
  }
  const strong = auth.checkPasswordStrength(password);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  // 邮箱必填（用于解锁双重验证 / 通知）；中台代建不走邮箱验证，但要格式合法且未被占用
  // 查重只查 console_accounts（2026-10-15 · 三端账号独立：同名/同邮箱可在用户端并存）
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址（必填）' };
  if (db.findConsoleAccountByUsername(username)) return { ok: false, status: 409, error: '用户名已存在' };
  if (db.findConsoleAccountByEmail(email)) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  db.saveConsoleAccount({
    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    username,
    email,
    password_hash: auth.hashPassword(password),
    nickname,
    role: 'admin',
    status: 'active',
    created_at: new Date().toISOString(),
    menu_permissions: normalizePermissions(body.permissions),
    // 客服：新建时勾上则默认负责全部类型（未显式传 supportTypes 时）
    ...(() => {
      const sup = normalizeSupport(
        { isSupport: body.isSupport, supportTypes: body.supportTypes === undefined ? SUPPORT_TYPES_ALL : body.supportTypes },
        null,
      );
      return { is_support: sup.isSupport ? 1 : 0, support_types: sup.types };
    })(),
  });
  return { ok: true, user: db.publicUser(db.findConsoleAccountByUsername(username)) };
}

/** 编辑中台账号 {nickname?, permissions?}（不改用户名/密码；密码走重置或自助修改） */
function updateConsoleAccount(id, body) {
  const target = db.findConsoleAccount(String(id));
  if (!target) return { ok: false, status: 404, error: '中台账号不存在' };
  const patch = { ...target };
  if (body.nickname !== undefined) {
    const nickname = String(body.nickname).trim();
    if (!nickname) return { ok: false, status: 400, error: '昵称不能为空' };
    patch.nickname = nickname;
  }
  if (body.permissions !== undefined) {
    patch.menu_permissions = normalizePermissions(body.permissions);
  }
  if (body.isSupport !== undefined || body.supportTypes !== undefined) {
    const sup = normalizeSupport(body, target);
    patch.is_support = sup.isSupport ? 1 : 0;
    patch.support_types = sup.types;
  }
  // 头像：传 dataUrl（base64）→ 落 uploads 目录；传空串 → 清除（回到首字母兜底）
  if (body.avatar !== undefined) {
    const dataUrl = String(body.avatar || '');
    if (!dataUrl) {
      patch.avatar = null;
    } else {
      const up = uploadBrandImage(dataUrl, 'avatar');
      if (!up.ok) return up;
      patch.avatar = up.url;
    }
  }
  db.saveConsoleAccount(patch); // 语义入口：直接写 console_accounts（见 db.saveUser 的 role 分流坑）
  return { ok: true, user: db.publicUser(db.findConsoleAccount(String(id))) };
}

// ---- 品牌管理 ----

/** 读取全部品牌配置（公开） */
function getBrand() {
  return { ok: true, settings: db.getBrandSettings(), keys: BRAND_KEYS };
}

/**
 * 读取邮件服务配置。授权码不回显明文（只给 mail_passSet 布尔），
 * source='db' 表示中台配置生效、'env' 表示环境变量兜底、null 表示未配置（发信走开发模式）。
 */
// ---- 邮件模板（可配置发信主题/正文，多语言 zh/en，渲染套统一 HTML 壳）----
/** 模板清单 + 支持语言 + 当前默认发送语言（中台「邮件服务 → 邮件模板」页） */
function listMailTemplates() {
  return {
    ok: true,
    templates: mailTpl.listMailTemplates(),
    langs: mailTpl.LANGS,
    langLabels: mailTpl.LANG_LABEL,
    defaultLang: mailTpl.defaultLang(),
  };
}
function saveMailTemplate(key, body) {
  const r = mailTpl.saveMailTemplate(String(key || ''), body);
  return r.ok ? listMailTemplates() : r;
}
function resetMailTemplate(key, body) {
  const r = mailTpl.resetMailTemplate(String(key || ''), body || {});
  return r.ok ? listMailTemplates() : r;
}

/**
 * 产物空间策略（中台「账号管理 → 空间设置」）。
 * 清理周期 ttlHours（小时）与单用户配额 quotaMb（0 = 不限）—— 存 kv，**改完立即生效**（gc 运行时读取）。
 */
function getStorageSettings() {
  const c = gc.getConfig();
  return { ok: true, ttlHours: c.ttlHours, quotaMb: c.quotaMb };
}

/** 保存产物空间策略；带范围校验（防误设成 0 导致产物秒删） */
function saveStorageSettings(body) {
  const ttl = Number(body && body.ttlHours);
  const quota = Number(body && body.quotaMb);
  if (!Number.isFinite(ttl) || ttl < 1 || ttl > 8760) {
    return { ok: false, status: 400, error: '清理周期需为 1-8760 小时（1 年）之间的整数' };
  }
  if (!Number.isFinite(quota) || quota < 0 || quota > 1048576) {
    return { ok: false, status: 400, error: '单用户配额需为 0-1048576 MB 之间的整数（0 = 不限）' };
  }
  gc.setConfig({ ttlHours: Math.floor(ttl), quotaMb: Math.floor(quota) });
  return { ...getStorageSettings(), message: '空间设置已保存' };
}

function getMailConfig() {
  const s = db.getMailSettings();
  const passSet = !!String(s.mail_pass || '').trim();
  const clean = { ...s };
  delete clean.mail_pass;
  return {
    ok: true,
    settings: { ...clean, mail_pass: '', mail_passSet: passSet },
    keys: MAIL_KEYS,
    presets: MAIL_PRESETS,
    source: emailCode.smtpSource(),
    configured: emailCode.isSmtpConfigured(),
    envHost: process.env.JAI_SMTP_HOST || null, // 环境变量兜底时的服务器地址（便于排查）
  };
}

/** 保存邮件服务配置 {settings}：仅白名单 key；mail_pass 传空视为「保留原授权码」 */
function saveMailConfig(body) {
  const settings = body && typeof body.settings === 'object' ? body.settings : null;
  if (!settings) return { ok: false, status: 400, error: '缺少 settings 对象' };
  const clean = {};
  for (const [k, v] of Object.entries(settings)) {
    if (!MAIL_KEYS.includes(k)) continue;
    if (k === 'mail_pass' && !String(v == null ? '' : v).trim()) continue; // 空 = 不改
    clean[k] = v == null ? null : String(v);
  }
  db.saveMailSettings(clean);
  return { ...getMailConfig(), message: '邮件服务配置已保存' };
}

/** 发送测试邮件 {to, settings?}：settings 为页面上尚未保存的表单值（可选，密码留空则用已存授权码） */
async function testMail(body) {
  const s = (body && body.settings) || {};
  const override = s.mail_host ? {
    host: s.mail_host,
    port: s.mail_port,
    user: s.mail_user,
    pass: s.mail_pass,
    from: s.mail_from,
    fromName: s.mail_from_name,
    secure: s.mail_secure,
  } : {};
  const r = await emailCode.sendTestMail(body && body.to, override);
  return { ok: !!r.ok, status: r.status, error: r.error, message: r.message };
}

/** 保存品牌配置 {settings: {key: value}}，仅白名单 key 落库 */
function saveBrand(body) {
  const settings = body && typeof body.settings === 'object' ? body.settings : null;
  if (!settings) return { ok: false, status: 400, error: '缺少 settings 对象' };
  const clean = {};
  for (const [k, v] of Object.entries(settings)) {
    if (!BRAND_KEYS.includes(k)) continue; // 未知 key 忽略
    clean[k] = v == null ? null : String(v);
  }
  db.saveBrandSettings(clean);
  return { ok: true, settings: db.getBrandSettings() };
}

/** 上传图片：data URL（base64）→ server/data/uploads/，返回可公开访问的 URL
 *  prefix：文件名前缀（brand-* / avatar-*，用于区分用途） */
function uploadBrandImage(dataUrl, prefix = 'brand') {
  // 安全 P0 · H-2：不再接受 SVG —— SVG 可内嵌 <script>/on*，同源直出即存储型 XSS，
  // 且 SVG 净化难以做全（实体编码/命名空间等绕过手法多），故直接禁用，PNG/JPG 已满足品牌图需求。
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { ok: false, status: 400, error: '仅支持 png / jpg / gif / webp 图片的 base64 上传（出于安全考虑不支持 SVG）' };
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0) return { ok: false, status: 400, error: '图片内容为空' };
  if (buf.length > 2 * 1024 * 1024) return { ok: false, status: 400, error: '图片不能超过 2MB，请压缩后再上传' };
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const file = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return { ok: true, url: `/api/uploads/${file}` };
}

/** 读取上传图片（公开；文件名白名单防穿越）。uploads 无此文件时回退 bg/ 内置默认资源（logo/壁纸，随仓库部署） */
function readUpload(file) {
  // 工单附件（2026-10-04）扩展了文档类扩展名；仍排除 html / js 等可执行内容
  if (!/^[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp|svg|pdf|doc|docx|xls|xlsx|ppt|pptx|txt|md|csv|zip)$/i.test(String(file || ''))) return null;
  const fp = path.join(UPLOADS_DIR, file);
  if (fs.existsSync(fp)) return fp;
  const bg = path.join(BG_DIR, file);
  if (fs.existsSync(bg)) return bg;
  return null;
}

// ---- 菜单配置（调整中台菜单显示名与顺序）----

/** 读取菜单配置（登录用户即可读，前端构建生效菜单）。M3-04：附带终端下发的启用清单与来源。 */
function getMenuConfig() {
  const enabled = effectiveConsoleMenus();
  const all = db.loadMenuSettings();
  const settings = {};
  for (const k of enabled) if (all[k]) settings[k] = all[k]; // 未启用项的显示名/排序不下发
  let source = null;
  try { source = agent.configSource(); } catch { source = null; }
  return { ok: true, settings, enabled, source };
}

/** 保存菜单配置 {items: [{key, label, sort}]}，key 白名单校验；名称限 12 字 */
function saveMenuConfig(body) {
  // M3-04：终端接管后菜单为只读 —— 实例侧修改一律拒绝（避免本地改动被下次心跳默默纠偏）
  try {
    if (agent.configSource() === 'terminal') {
      return { ok: false, status: 403, error: '菜单由终端平台统一管理，请到终端平台调整后自动下发' };
    }
  } catch { /* agent 未启用，按可写处理 */ }
  const items = body && Array.isArray(body.items) ? body.items : null;
  if (!items) return { ok: false, status: 400, error: '缺少 items 数组' };
  const clean = items
    .filter((it) => it && CONSOLE_MENUS.includes(String(it.key)))
    .map((it) => ({
      key: String(it.key),
      label: String(it.label || '').trim().slice(0, 12) || null,
      sort: parseInt(it.sort, 10) || 0,
    }));
  db.saveMenuSettings(clean);
  return { ok: true, settings: db.loadMenuSettings() };
}

// ---- 工作流 v2：模式列表（文案可编辑→同步用户端卡片）+ 节点配置 + Skill 仓库 + 试跑 ----

/** 模式文案：内置基底（question-bank APP_TYPES）+ 中台覆盖值 */
/**
 * V2.2 · 把某工作流（连同它挂载的 Skill 与知识库）**上传到终端**。
 *
 * 「打包引用闭包」：遍历 `config.nodeSkills` / `config.nodeKnowledge` 的 4 个节点，
 * 把引用到的 Skill 与知识库（**含条目**）全量带上 —— 终端保存的是**自包含**的一套内容，
 * 之后分发到别的实例时不会因缺引用而失配（这也是 C1「内容 id 沿用来源 id」的配套）。
 *
 * ⚠️ **出站**请求（实例 → 终端），复用 Agent 的 HMAC 身份；未配 `JAI_TERMINAL_URL` 时 Agent 不可用，
 *    此处会直接返回错误（中台按钮此时已隐藏，正常不会走到）。
 * ⚠️ 引用缺失（Skill / 知识库已被删）**不阻断上传**，但会在返回里列出 → 中台提示管理员。
 */
async function uploadWorkflowToTerminal(mode) {
  const key = build.normalizeModeKey(mode);
  if (!build.isValidModeKey(key) || !db.loadWorkflow(key)) {
    return { ok: false, status: 404, error: '工作流不存在' };
  }
  const cfg = build.getWorkflowConfig(key);
  const meta = modeMeta(key);

  // 1) 收集引用闭包（4 个 LLM 节点 × Skill / 知识库）
  const skillIds = new Set();
  const kbIds = new Set();
  for (const k of build.NODE_KEYS) {
    for (const id of ((cfg.nodeSkills || {})[k] || [])) skillIds.add(String(id));
    for (const id of ((cfg.nodeKnowledge || {})[k] || [])) kbIds.add(String(id));
  }

  // 2) 取本体；缺失的记下来（不阻断）
  const allSkills = db.listSkills();
  const missingSkills = [];
  const skills = [];
  for (const id of skillIds) {
    const s = allSkills.find((x) => x.id === id);
    if (!s) { missingSkills.push(id); continue; }
    skills.push({ id: s.id, name: s.name, description: s.description || '', content: s.content });
  }

  const allKbs = db.listKnowledgeBases();
  const missingKbs = [];
  const knowledgeBases = [];
  for (const id of kbIds) {
    const kb = allKbs.find((x) => x.id === id);
    if (!kb) { missingKbs.push(id); continue; }
    knowledgeBases.push({
      id: kb.id,
      name: kb.name,
      description: kb.description || '',
      docs: db.listKnowledgeDocs(kb.id).map((d) => ({ title: d.title, content: d.content })),
    });
  }

  // 3) 出站上传
  const r = await agent.uploadContent({
    workflow: { id: key, name: meta.name, mode: key, data: cfg },
    skills,
    knowledgeBases,
  });
  if (!r.ok) return { ok: false, status: 502, error: r.error || '上传到终端失败' };

  logger.info('工作流已上传到终端', { mode: key, skills: skills.length, kbs: knowledgeBases.length });
  return {
    ok: true,
    terminal: r.summary || null,
    uploaded: { skills: skills.length, knowledgeBases: knowledgeBases.length },
    missing: { skills: missingSkills, knowledgeBases: missingKbs },
  };
}

/**
 * 工作流市场 · 货架列表（V2.2，2026-10-17）。
 * 数据源在**终端内容库**（`content_workflows.market_visible = 1`），本实例只做透传 + 归一化，
 * 不落库、不缓存 —— 保证「终端上/下架」对用户端**即时生效**（刷新即变）。
 * 不做实例侧可见性过滤：市场是全实例共享货架，能否下载由终端侧的 assignment 决定。
 * @returns {{ ok:boolean, items:Array, error?:string }}
 */
async function listWorkflowMarket() {
  const r = await agent.marketWorkflows();
  if (!r.ok) return { ok: false, status: 502, error: r.error || '读取工作流市场失败' };
  const items = (r.items || []).map((it) => ({
    id: String(it.id || ''),
    name: String(it.name || ''),
    desc: String(it.desc || ''),
    flow: String(it.flow || ''),
    updatedAt: it.updatedAt || null,
    downloaded: !!it.downloaded, // 本实例是否已下载（决定按钮显「下载」还是「已下载」）
  }));
  return { ok: true, items, total: items.length };
}

/**
 * 工作流市场 · 下载一份工作流到本实例（V2.2，2026-10-17）。
 * 终端侧：幂等写 assignment + 记 `download` 动作日志 → 下一轮心跳（≤60s）落地为本地 tasks。
 * 落地后**全量可改**（本地副本，与终端再无绑定关系，除非再次下载覆盖）。
 * @param {string} contentId 终端内容库中的工作流 id
 */
async function downloadFromMarket(contentId) {
  const id = String(contentId || '').trim();
  if (!id) return { ok: false, status: 400, error: '缺少工作流 id' };
  const r = await agent.downloadMarketWorkflow(id);
  if (!r.ok) return { ok: false, status: 502, error: r.error || '下载失败' };
  logger.info('工作流市场下载', { contentId: id, already: !!r.already });
  return { ok: true, already: !!r.already, contentId: r.downloadId || id };
}

function modeMeta(mode) {
  const base = qb.APP_TYPES.find((t) => t.key === mode) || {};
  const ov = build.getWorkflowConfig(mode).meta || {};
  return {
    key: mode,
    name: ov.name || base.name || mode,
    type_name: ov.type_name || base.type_name || base.name || mode,
    desc: ov.desc || base.desc || '',
    cover: ov.cover || null, // 封面图（用户端「新工作」卡片；无 → 默认文件夹占位）
    overridden: Object.keys(ov).length > 0, // 是否被中台改过（与内置文案有差异）
  };
}

/** 工作流分组的显示名（空/未知 → null = 未分组） */
function groupNameOf(groupId) {
  const gid = String(groupId || '').trim();
  if (!gid) return null;
  const g = db.findWorkflowGroupById(gid);
  return g ? g.name : null;
}

/**
 * 工作流分组列表（2026-10-12）：含各组工作流数。
 * 分组是**组织维度**（中台两栏管理 + 用户端标签），**不参与授权** ——
 * 可见性仍逐条由工作流的 audience（公开/分组/个人）决定。
 */
function listWorkflowGroups() {
  const counts = new Map();
  for (const { mode } of build.allModes()) {
    const gid = build.getWorkflowConfig(mode).wfGroupId || '';
    counts.set(gid, (counts.get(gid) || 0) + 1);
  }
  const ungrouped = counts.get('') || 0;
  const groups = db.listWorkflowGroups().map((g) => ({
    ...g,
    count: (counts.get(g.id) || 0) + (g.id === db.UNGROUPED_WF_GROUP_ID ? ungrouped : 0),
  }));
  return { ok: true, groups, total: build.allModes().length };
}

/** 新建（无 id）/ 改名（带 id）工作流分组 */
function saveWorkflowGroup(body) {
  const id = String((body && body.id) || '').trim();
  if (id) return db.updateWorkflowGroup(id, { name: body && body.name });
  return db.saveWorkflowGroup(body && body.name);
}

/** 删除分组：组内工作流自动回到「未分组」（清空 config.groupId），再删组行 */
function deleteWorkflowGroupApi(id) {
  const g = db.findWorkflowGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  let moved = 0;
  for (const { mode } of build.allModes()) {
    const cfg = build.getWorkflowConfig(mode);
    if ((cfg.wfGroupId || '') === g.id) {
      delete cfg.wfGroupId;
      db.saveWorkflow(mode, cfg);
      moved += 1;
    }
  }
  const r = db.deleteWorkflowGroup(g.id);
  return r.ok ? { ok: true, moved } : r;
}

/** 批量移动工作流到分组（对齐用户管理「批量调整分组」；上限 200）：返回 { moved } 实际移动数 */
function batchMoveWorkflowsToGroup(modes, wfGroupId) {
  const list = (Array.isArray(modes) ? modes : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!list.length) return { ok: false, status: 400, error: '请先选择工作流' };
  if (list.length > 200) return { ok: false, status: 400, error: '单次最多移动 200 个' };
  const gid = String(wfGroupId || '').trim();
  if (gid && gid !== db.UNGROUPED_WF_GROUP_ID && !db.findWorkflowGroupById(gid)) {
    return { ok: false, status: 400, error: '目标分组不存在' };
  }
  let moved = 0;
  for (const mode of [...new Set(list)]) {
    if (!build.allModes().some((x) => x.mode === mode)) continue;
    const cfg = build.getWorkflowConfig(mode);
    if (!gid || gid === db.UNGROUPED_WF_GROUP_ID) delete cfg.wfGroupId;
    else cfg.wfGroupId = gid;
    db.saveWorkflow(mode, cfg);
    moved += 1;
  }
  return { ok: true, moved };
}

/** 把某个工作流移动到分组（groupId 空/系统兜底组 → 归未分组） */
function moveWorkflowToGroup(mode, groupId) {
  const m = String(mode || '').trim();
  if (!build.allModes().some((x) => x.mode === m)) return { ok: false, status: 404, error: '工作流不存在' };
  const gid = String(groupId || '').trim();
  if (gid && gid !== db.UNGROUPED_WF_GROUP_ID && !db.findWorkflowGroupById(gid)) {
    return { ok: false, status: 400, error: '目标分组不存在' };
  }
  const cfg = build.getWorkflowConfig(m);
  if (!gid || gid === db.UNGROUPED_WF_GROUP_ID) delete cfg.wfGroupId;
  else cfg.wfGroupId = gid;
  db.saveWorkflow(m, cfg);
  return { ok: true, mode: m, wfGroupId: cfg.wfGroupId || null, wfGroupName: groupNameOf(cfg.wfGroupId) };
}

// ---------------------------------------------------------------------------
// Skill 分组（2026-10-15）
// 与工作流分组同款接口；两点差别：
//   ① Skill 的归属在**独立列** `skills.group_id`（非 JSON 内的字段）；
//   ② 分组**不参与任何授权** —— Skill 是被工作流节点挂载的资源，没有受众概念。
// ---------------------------------------------------------------------------

/** Skill 分组列表（含各组 Skill 数） */
function listSkillGroups() {
  const groups = db.listSkillGroups().map((g) => ({
    id: g.id, name: g.name, count: g.count || 0, system: !!g.system, sort: g.sort,
  }));
  return { ok: true, groups, total: db.listSkills().length };
}

/** 新建（无 id）/ 改名（带 id）Skill 分组 */
function saveSkillGroup(body) {
  const id = String((body && body.id) || '').trim();
  if (id) return db.updateSkillGroup(id, { name: body && body.name });
  return db.saveSkillGroup(body && body.name);
}

/** 删除分组：组内 Skill 自动回到「未分组」（清空 group_id），再删组行 */
function deleteSkillGroupApi(id) {
  const g = db.findSkillGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  let moved = 0;
  for (const sid of db.skillIdsInGroup(g.id)) {
    if (db.setSkillGroup(sid, null).ok) moved += 1;
  }
  const r = db.deleteSkillGroup(g.id);
  return r.ok ? { ok: true, moved } : r;
}

/** 把某个 Skill 移动到分组（groupId 空/系统兜底组 → 归未分组） */
function moveSkillToGroup(id, groupId) {
  return db.setSkillGroup(id, groupId);
}

/** 批量移动 Skill 到分组（上限 200）：返回 { moved } 实际移动数 */
function batchMoveSkillsToGroup(ids, groupId) {
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!list.length) return { ok: false, status: 400, error: '请先选择 Skill' };
  if (list.length > 200) return { ok: false, status: 400, error: '单次最多移动 200 个' };
  const gid = String(groupId || '').trim();
  if (gid && gid !== db.UNGROUPED_SK_GROUP_ID && !db.findSkillGroupById(gid)) {
    return { ok: false, status: 400, error: '目标分组不存在' };
  }
  let moved = 0;
  for (const id of [...new Set(list)]) {
    if (db.setSkillGroup(id, gid).ok) moved += 1;
  }
  return { ok: true, moved };
}

// ---- 知识库分组（2026-10-17：与 Skill 分组同款交互 / 同一套语义）----
function listKnowledgeGroups() {
  const groups = db.listKnowledgeGroups().map((g) => ({
    id: g.id, name: g.name, count: g.count || 0, system: !!g.system, sort: g.sort,
  }));
  return { ok: true, groups, total: db.countKnowledgeBases() };
}

/** 新建（无 id）/ 改名（带 id）知识库分组 */
function saveKnowledgeGroup(body) {
  const id = String((body && body.id) || '').trim();
  if (id) return db.updateKnowledgeGroup(id, { name: body && body.name });
  return db.saveKnowledgeGroup(body && body.name);
}

/** 删除分组：组内知识库自动回到「未分组」（清空 group_id），再删组行 */
function deleteKnowledgeGroupApi(id) {
  const g = db.findKnowledgeGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  let moved = 0;
  for (const kid of db.knowledgeIdsInGroup(g.id)) {
    if (db.setKnowledgeGroup(kid, null).ok) moved += 1;
  }
  const r = db.deleteKnowledgeGroup(g.id);
  if (!r.ok) return r;
  return { ok: true, moved };
}

/**
 * 批量移动知识库到分组（上限 200）：返回 { moved } 实际移动数。
 * ⚠️ 分组**不影响知识库的挂载/授权** —— 工作流按 id 引用知识库，改组只是中台侧的整理动作。
 */
function batchMoveKnowledgeToGroup(ids, groupId) {
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!list.length) return { ok: false, status: 400, error: '请先选择知识库' };
  if (list.length > 200) return { ok: false, status: 400, error: '单次最多移动 200 个' };
  const gid = String(groupId || '').trim();
  if (gid && gid !== db.UNGROUPED_KB_GROUP_ID && !db.findKnowledgeGroupById(gid)) {
    return { ok: false, status: 400, error: '目标分组不存在' };
  }
  let moved = 0;
  for (const id of [...new Set(list)]) {
    if (db.setKnowledgeGroup(id, gid).ok) moved += 1;
  }
  return { ok: true, moved };
}

/** 模式列表：5 个工作模式全量（文案 + 生效配置 + 更新时间） *//**
 * 模式列表：内置 5 个 + 中台新建的自定义模式，**按 sortOrder 升序**。
 * 列表顺序 = 用户端向导卡片顺序（唯一权威源）。
 */
function listModes() {
  const saved = new Map(db.listWorkflows().map((w) => [w.type, w]));
  return {
    ok: true,
    modes: build.allModes().map((m) => {
      const cfg = (saved.get(m.mode) || {}).config || {};
      return {
        mode: m.mode,
        builtin: m.builtin,
        locked: !!cfg.locked,
        sortOrder: m.sortOrder,
        baseMode: build.resolveBaseMode(m.mode),
        pages: build.modePages(m.mode),
        meta: modeMeta(m.mode),
        // 分组（2026-10-12）：groupId 空 = 未分组；groupName 供表格直接展示
        wfGroupId: build.getWorkflowConfig(m.mode).wfGroupId || null,
        wfGroupName: groupNameOf(build.getWorkflowConfig(m.mode).wfGroupId),
        config: build.getWorkflowConfig(m.mode),
        updatedAt: saved.get(m.mode)?.updatedAt || null,
        createdAt: saved.get(m.mode)?.createdAt || null, // 首次落库时间（内置模式未存档过 → null）
      };
    }),
  };
}

/**
 * 新建自定义工作流（细分领域模式）：主流程固定 7 节点不变，差异靠「提示词 + Skill」。
 * 页面清单、出题队列、送 C2 的类型均继承 baseMode；仅项目型网页交付默认挂内置模板 Skill。
 * @param {{key?:string, name?:string, desc?:string, baseMode?:string}} body
 */
/**
 * 自动生成模式标识：`wf-<时间戳><随机>`，符合 `[a-z][a-z0-9-]{1,23}` 且不撞已有模式。
 * 中台新建工作流不再让用户填标识（避免为"该起什么 key"纠结），改由系统生成；
 * AI 草稿仍会自带语义化标识（如 attendance-sheet），那种情况由前端传入。
 */
function genModeKey() {
  for (let i = 0; i < 20; i += 1) {
    const k = `wf-${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`;
    if (build.isValidModeKey(k) && !build.isBuiltinMode(k) && !db.loadWorkflow(k)) return k;
  }
  return '';
}

/** 基础形态归一（必填位）：取合法内置形态（大小写 / 空白容错），非法回退 site */
function normBaseMode(v) {
  const s = String(v || '').trim().toLowerCase();
  return build.isBuiltinMode(s) ? s : 'site';
}

/** 基础形态（可选透传位）：非法返回 undefined，交给下游 createMode / 归一化统一兜底 */
function optBaseMode(v) {
  const s = String(v || '').trim().toLowerCase();
  return build.isBuiltinMode(s) ? s : undefined;
}

function createMode(body) {
  const b = body || {};
  let key = String(b.key || '').trim().toLowerCase();
  // 不传标识 → 系统自动生成
  if (!key) {
    key = genModeKey();
    if (!key) return { ok: false, status: 500, error: '自动生成模式标识失败，请重试' };
  }
  if (!build.isValidModeKey(key)) {
    return { ok: false, status: 400, error: '模式标识需小写字母开头、只含数字或连字符，长度 2~24（如 clinic-site）' };
  }
  if (build.isBuiltinMode(key)) return { ok: false, status: 400, error: `「${key}」是内置模式，不能重复创建` };
  if (['content', 'form', 'booking'].includes(key)) return { ok: false, status: 400, error: `「${key}」是历史保留标识，请换一个` };
  if (db.loadWorkflow(key)) return { ok: false, status: 400, error: `模式 ${key} 已存在` };

  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return { ok: false, status: 400, error: '请填写模式名称' };
  const baseMode = normBaseMode(b.baseMode);

  const cfg = build.normalizeWorkflowConfig(key, {
    v: build.CONFIG_VERSION,
    baseMode,
    sortOrder: build.nextSortOrder(),
    nodeSkills: { generate: build.allowsTemplateSkills(b) ? [build.MODE_TEMPLATE_SKILL[baseMode]] : [] },
    meta: { name, type_name: name, desc: String(b.desc || '').trim().slice(0, 200) },
    // v3 配置面：新建时即可指定输入方式 / 产出物形态 / 节点提示词（AI 草稿直接带入；缺省由归一化兜底）
    input: b.input,
    outputs: b.outputs,
    nodePrompts: b.nodePrompts,
    flow: b.flow,
    baseMode: b.baseMode, // AI 草稿判定的交付形态；缺省由归一化兜底 site（2026-10-10 补：此前前端未传导致一律 site）
    disabledNodes: b.disabledNodes,
    clarify: b.clarify, // 需求澄清（A/D 方案）：不问用户的槽位；归一化做白名单过滤
    // 可见范围：**新建时未指定 → 默认按分组勾「内测组」**（内测期策略：新工作流先只给内测用户跑，
    // 确认没问题再在工作流设置里放宽；分组被删则回退公开，避免出现"谁也看不到"的死工作流）
    audience: b.audience || defaultAudience(),
    // 生命周期：显式传才生效（工单「自动处理」需直接建 active；中台新建仍走默认 draft）
    ...(b.status ? { status: b.status } : {}),
  });

  // AI 草稿带 skills + 勾选「自动创建所需 skill」→ 建库 + 同名复用 + 按 mounts 挂到节点（单节点上限 10）
  // 失败不阻断建工作流：明细随返回值给中台提示，管理员可到 Skill 仓库手动补建后自行挂载
  const skills = { created: [], reused: [], mounted: [], failed: [] };
  if (Array.isArray(b.skills)) {
    for (const s of b.skills.slice(0, 6)) {
      const nm = String((s && s.name) || '').trim().slice(0, 40);
      if (!nm) continue;
      try {
        const exist = db.listSkills().find((x) => x.name === nm);
        let id;
        if (exist) {
          id = exist.id;
          skills.reused.push(nm);
        } else {
          const r = db.saveSkill({
            name: nm,
            description: String((s && s.description) || '').trim().slice(0, 200),
            content: String((s && s.content) || '').slice(0, 20000),
            enabled: true,
          });
          if (!r || !r.ok || !r.skill) {
            skills.failed.push({ name: nm, error: (r && r.error) || '创建失败' });
            continue;
          }
          id = r.skill.id;
          skills.created.push(nm);
        }
        const mounts = (Array.isArray(s.mounts) && s.mounts.length ? s.mounts : ['generate'])
          .filter((k) => build.NODE_KEYS.includes(k));
        for (const k of mounts) {
          const cur = Array.isArray(cfg.nodeSkills[k]) ? cfg.nodeSkills[k] : [];
          if (cur.includes(id) || cur.length >= 10) continue;
          cfg.nodeSkills[k] = [...cur, id];
          skills.mounted.push({ node: k, name: nm });
        }
      } catch (e) {
        skills.failed.push({ name: nm, error: e.message });
      }
    }
  }

  db.saveWorkflow(key, cfg);
  const s = db.listWorkflows().find((w) => w.type === key);
  return {
    ok: true, mode: key, builtin: false, baseMode, skills,
    meta: modeMeta(key), config: build.getWorkflowConfig(key), updatedAt: s?.updatedAt || null,
  };
}

/** 内测组分组名（系统分组，不可删改） */
const INTERNAL_BETA_GROUP_NAME = '内测组';

/** 新建工作流的默认可见范围：按分组勾内测组；分组不存在则回退公开 */
function defaultAudience() {
  const beta = db.listUserGroups().find((g) => g.name === INTERNAL_BETA_GROUP_NAME);
  return beta ? { scope: 'group', groupIds: [beta.id], userIds: [] } : { scope: 'public', groupIds: [], userIds: [] };
}

/**
 * 复制工作流（2026-10-05）：把源工作流整份配置克隆成一个**新的自定义工作流**。
 * · 名称：源名称后追加递增编号「原名(1)」「原名(2)」…… 取**最小可用**编号，与全部现存名称比对保证不重复
 * · 内容：提示词 / Skill 挂载 / 知识库挂载 / 输入方式 / 产出物 / 运行时 / 可见范围 / 修复上限 / 探测检查 —— 原样克隆
 * · 初始状态固定 status='draft'（草稿）：不发布、不启用，用户端向导不展示；管理员确认无误后再「启用」
 * · 不克隆的：key（新生成）、locked（副本不锁定，方便立刻编辑）
 * · 排序：紧随源工作流之后（其后工作流整体后移一位），列表里一眼能看到副本
 * · 内置工作流也可复制（副本是普通自定义工作流，可继续编辑 / 删除）
 * @param {string} mode 源工作流标识
 */
function copyMode(mode) {
  const src = String(mode || '').trim();
  if (!db.loadWorkflow(src)) return { ok: false, status: 404, error: '源工作流不存在' };
  const srcCfg = build.getWorkflowConfig(src); // 源工作流当前生效配置（已归一化，不含 locked）

  const key = genModeKey();
  if (!key) return { ok: false, status: 500, error: '自动生成模式标识失败，请重试' };

  // 名称递增：原名(1)、(2)…… 取最小可用编号（与全部现存工作流的显示名比对）
  const baseName = String((srcCfg.meta && srcCfg.meta.name) || src).trim().slice(0, 30);
  const used = new Set(build.allModes().map((m) => String((build.getWorkflowConfig(m.mode).meta || {}).name || '')));
  let name = '';
  for (let i = 1; i <= 999; i += 1) {
    const cand = baseName + '(' + i + ')';
    if (!used.has(cand)) { name = cand; break; }
  }
  if (!name) return { ok: false, status: 500, error: '无法生成不重复的名称，请先清理同名工作流' };

  // 排序：紧跟源工作流之后（其后工作流整体后移一位）
  const ordered = build.allModes();
  const at = ordered.findIndex((m) => m.mode === src);
  const srcOrder = at >= 0 ? ordered[at].sortOrder : build.nextSortOrder();
  const newOrder = srcOrder + 1;
  for (const m of ordered) {
    if (m.mode !== src && m.sortOrder >= newOrder) {
      const c = db.loadWorkflow(m.mode);
      if (c) db.saveWorkflow(m.mode, { ...c, sortOrder: m.sortOrder + 1 });
    }
  }

  // 克隆配置：status 强制 draft；meta.name / type_name 换新名；locked 不带过来
  const cfg = build.normalizeWorkflowConfig(key, {
    ...srcCfg,
    sortOrder: newOrder,
    status: 'draft',
    meta: { ...(srcCfg.meta || {}), name, type_name: name },
  });
  db.saveWorkflow(key, cfg);
  const s = db.listWorkflows().find((w) => w.type === key);
  return {
    ok: true, mode: key, name, source: src, builtin: false, status: 'draft',
    meta: modeMeta(key), config: build.getWorkflowConfig(key), updatedAt: s?.updatedAt || null,
  };
}


/** 删除工作流（**「继续迭代」为系统内置工作流不可删**；「随便聊聊」可删——删后用户端头脑风暴入口消失，可重建；其余均可删）；**已锁定的须先解锁** */
function deleteMode(mode) {
  const m = String(mode || '');
  if (m === build.ITERATE_MODE) return { ok: false, status: 400, error: '「继续迭代」为系统内置工作流，不可删除' };
  const wf = db.loadWorkflow(m);
  if (!wf) return { ok: false, status: 404, error: `模式 ${m} 不存在` };
  if (wf.locked) return { ok: false, status: 400, error: '该工作流已锁定，请先解锁后再删除' };
  db.deleteWorkflow(m);
  return { ok: true, mode: m };
}

/**
 * 锁定/解锁工作流。锁定自由；**解锁是危险操作**——须双重验证：
 * ① 当前登录管理员的登录密码 ② 发到该管理员邮箱的验证码（均在此函数校验）。
 */
function setModeLocked(mode, adminUser, creds) {
  const m = String(mode || '');
  const wf = db.loadWorkflow(m);
  if (!wf) return { ok: false, status: 404, error: `模式 ${m} 不存在` };
  const next = !wf.locked;
  if (next === false) {
    const v = verifyUnlockCredentials(adminUser, creds || {});
    if (!v.ok) return v;
  }
  db.saveWorkflow(m, { ...wf, locked: next });
  return { ok: true, mode: m, locked: next };
}

/** 解锁凭证统一校验：管理员登录密码 + 发到其邮箱的验证码（工作流/Skill 共用） */
function verifyUnlockCredentials(adminUser, { password, code } = {}) {
  if (!adminUser) return { ok: false, status: 401, error: '请先登录' };
  if (!adminUser.email) return { ok: false, status: 400, error: '当前账号未绑定邮箱，请先在账号管理中设置邮箱' };
  if (!auth.verifyPassword(String(password || ''), adminUser.password_hash)) {
    return { ok: false, status: 400, error: '密码不正确，请重新输入' };
  }
  const vc = emailCode.verifyCode(adminUser.email, code);
  if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
  return { ok: true };
}

/** 解锁验证码发送：发到**当前登录管理员**绑定的邮箱（复用注册验证码的生成/限流/过期体系） */
async function sendUnlockCode(adminUser) {
  if (!adminUser) return { ok: false, status: 401, error: '请先登录' };
  const email = String(adminUser.email || '').trim();
  if (!email) return { ok: false, status: 400, error: '当前账号未绑定邮箱，请先在账号管理中设置邮箱' };
  return emailCode.sendCode(email);
}

/**
 * 「加入 AI 测试组」验证码发送（2026-10-11；同日修订：**改发到被加入账号的邮箱**，不再是操作管理员邮箱）。
 * 用途桶 = aigroup（与注册/登录/重置分桶，互不通用）。
 * @param {{user_ids?:string[], email?:string}} body
 *   · user_ids —— 把已有账号加入：给**每个账号**的邮箱各发一封（批量需逐个填写各自验证码）
 *   · email    —— 代开账号：新账号的邮箱（此时账号尚未创建）
 * @returns {Promise<{ok:boolean, sent?:Array<{email:string,username:string|null,devCode:string|null}>, count?:number, status?:number, error?:string}>}
 */
async function sendAiGroupCode(body = {}) {
  const ids = Array.isArray(body.user_ids) ? body.user_ids.map(String).filter(Boolean) : [];
  const targets = [];
  if (ids.length) {
    for (const id of ids.slice(0, 200)) {
      const u = db.findEndUser(id);
      if (!u) return { ok: false, status: 404, error: '账号不存在' };
      if (!u.email) return { ok: false, status: 400, error: `账号「${u.username}」未绑定邮箱，无法接收验证码` };
      targets.push({ email: u.email, username: u.username });
    }
  } else {
    const email = String(body.email || '').trim().toLowerCase();
    if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
    targets.push({ email, username: null });
  }
  if (!targets.length) return { ok: false, status: 400, error: '请先选择要加入 AI 测试组的账号' };
  const sent = [];
  for (const it of targets) {
    const r = await emailCode.sendCode(it.email, 'aigroup');
    if (!r.ok) return { ok: false, status: r.status || 400, error: r.error };
    sent.push({ email: it.email, username: it.username, devCode: r.devCode || null });
  }
  return { ok: true, sent, count: sent.length };
}

/**
 * 改绑账号邮箱（账号管理）：**验证码发到新邮箱**验证归属后保存。
 * 步骤 1：POST /admin/users/:id/email/code {email} → 发码
 * 步骤 2：POST /admin/users/:id/email {email, code} → 校验 + 保存
 */
function requestEmailChange(targetUserId, rawEmail) {
  const target = db.findConsoleAccount(String(targetUserId || ''));
  if (!target) return { ok: false, status: 404, error: '用户不存在' };
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  const existing = db.findConsoleAccountByEmail(email); // 只查中台表：用户端占用不阻断（三端独立）
  if (existing && existing.id !== target.id) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  return emailCode.sendCode(email);
}

function confirmEmailChange(targetUserId, rawEmail, rawCode) {
  const target = db.findConsoleAccount(String(targetUserId || ''));
  if (!target) return { ok: false, status: 404, error: '用户不存在' };
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  const existing = db.findConsoleAccountByEmail(email); // 只查中台表：用户端占用不阻断（三端独立）
  if (existing && existing.id !== target.id) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  const vc = emailCode.verifyCode(email, rawCode);
  if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
  db.saveConsoleAccount({ ...target, email }); // 同上：目标必为中台账号
  return { ok: true, user: db.publicUser(db.findConsoleAccount(target.id)) };
}

/**
 * 排序：把 mode 上移/下移一位，重排全部模式的 sortOrder（内部/自定义都可换位）。
 * 用户端向导卡片顺序随之变化。
 */
/**
 * 工作流排序（dir: 'up' | 'down' | 'top'）。
 * **只在向导可见子序列（status=active 或已锁定）内移动**——草稿/已禁用不下发用户端，不占视觉位。
 * 实现：从全局顺序里取走目标行，插到目标参照行（前/后一可见行，或第一可见行）之前/之后，再全量重排 sortOrder 落库。
 */
function moveMode(mode, dir) {
  const m = String(mode || '');
  const list = build.allModes();
  const pos = list.findIndex((x) => x.mode === m);
  if (pos < 0) return { ok: false, status: 404, error: `模式 ${m} 不存在` };
  const isVisible = (x) => {
    const cfg = build.getWorkflowConfig(x.mode);
    return cfg.status === 'active' || cfg.locked;
  };
  const visibleIdx = list.map((x, i) => (isVisible(x) ? i : -1)).filter((i) => i >= 0);
  const vpos = visibleIdx.indexOf(pos);
  if (vpos < 0) return { ok: true, moved: false, modes: list.map((x) => x.mode) }; // 草稿/禁用行不参与排序

  let targetMode;
  if (dir === 'top') {
    targetMode = list[visibleIdx[0]].mode;
  } else if (dir === 'up') {
    if (vpos === 0) return { ok: true, moved: false, modes: list.map((x) => x.mode) };
    targetMode = list[visibleIdx[vpos - 1]].mode;
  } else {
    if (vpos === visibleIdx.length - 1) return { ok: true, moved: false, modes: list.map((x) => x.mode) };
    targetMode = list[visibleIdx[vpos + 1]].mode;
  }
  if (targetMode === m) return { ok: true, moved: false, modes: list.map((x) => x.mode) };

  const seq = list.map((x) => x.mode).filter((x) => x !== m);
  const ti = seq.indexOf(targetMode);
  seq.splice(dir === 'down' ? ti + 1 : ti, 0, m);
  seq.forEach((mk, i) => {
    const want = (i + 1) * 10;
    const cur = build.getWorkflowConfig(mk);
    if (cur.sortOrder !== want) {
      cur.sortOrder = want;
      db.saveWorkflow(mk, cur);
    }
  });
  return { ok: true, moved: true, modes: build.allModes().map((x) => x.mode) };
}

/** 保存模式配置 {meta?, config?}：与现有存档合并 → 规范化（非法值回退默认）→ 落库 */
function saveMode(mode, body) {
  const m = String(mode || '');
  if (!build.isBuiltinMode(m) && !build.isValidModeKey(m)) return { ok: false, status: 400, error: `未知工作模式: ${m}` };
  // 自定义模式必须先创建（POST /admin/modes）再保存配置，防止手搓 key 产生半成品
  if (!build.isBuiltinMode(m) && !db.loadWorkflow(m)) return { ok: false, status: 404, error: `模式 ${m} 不存在` };
  const cur = db.loadWorkflow(m) || {};
  const input = { ...cur };
  if (body && body.meta && typeof body.meta === 'object') input.meta = { ...(cur.meta || {}), ...body.meta };
  if (body && body.config && typeof body.config === 'object') input.config = body.config;
  // config 是「全量」语义（中台表单提交整份），未提交时保持现有存档
  const cfgInput = (body && body.config && typeof body.config === 'object') ? body.config : cur;
  const merged = { ...cfgInput };
  if (input.meta) merged.meta = input.meta;
  const cfg = build.normalizeWorkflowConfig(m, merged);
  // 锁定标记（2026-10-05）：锁定**只用于拦截删除**，已锁定的工作流照常可编辑，
  // 但保存配置不得改变锁定状态 —— 归一化白名单里没有 locked，故此处从现存存档继承，
  // 显式忽略 body.config 里传入的 locked（想解锁只能走 setModeLocked 的双重验证）。
  if (cur.locked) cfg.locked = true;
  db.saveWorkflow(m, cfg);
  const s = db.listWorkflows().find((w) => w.type === m);
  return { ok: true, mode: m, meta: modeMeta(m), config: build.getWorkflowConfig(m), updatedAt: s?.updatedAt || null };
}

/**
 * 用户端向导卡片（GET /api/meta 下发）：内置 5 个 + 中台新建的自定义模式，
 * **按 sortOrder 升序** —— 中台里的排序直接决定用户端看到的顺序。
 */
/**
 * 用户端向导卡片（GET /api/meta 下发）：内置 5 个 + 中台新建的自定义模式，
 * **按 sortOrder 升序** —— 中台里的排序直接决定用户端看到的顺序。
 *
 * v3：按 **status + audience** 过滤（见 13-可配置工作流框架 §三）——
 *   · status !== 'active'（草稿 / 已禁用）→ 不下发
 *   · audience.scope = 'public' → 所有人可见
 *   · 'group' / 'user' → 需登录且匹配当前用户；未登录一律不下发
 *   15-用户分组与工作流授权：scope='role' 已废弃（归一化 public）；group 口径 =
 *   授权向下穿透（勾父含子）+ 可见向上穿透（成员分组链含祖先）
 * @param {object|null} user 当前登录用户（null = 未登录；db 行或 publicUser 形态均可）
 */
/** 工作流对某用户是否可见（status + audience 口径，顶层与子级共用） */
function workflowVisible(cfg, user) {
  if (cfg.status !== 'active') return false; // 草稿 / 已禁用
  const a = cfg.audience || { scope: 'public' };
  if (a.scope === 'public') return true;
  if (a.scope === 'role') return true; // 存量配置归一化：role 已废弃，视同公开
  if (!user) return false; // 需身份但未登录
  if (user.role === 'admin') return true; // 管理员看全部（中台账号不参与分组，仍可试跑全部工作流）
  if (a.scope === 'group') {
    const auth = db.expandGroupsWithDescendants(a.groupIds || []);          // 授权组及其全部后代
    const mine = db.userGroupChain(user.groupId || user.group_id || null); // 所在组 + 全部祖先
    for (const g of auth) if (mine.has(g)) return true;
    return false;
  }
  if (a.scope === 'user') return (a.userIds || []).includes(user.id);
  return false;
}

function appTypesWithOverrides(user = null) {
  return build.allModes()
    .filter(({ mode }) => workflowVisible(build.getWorkflowConfig(mode), user))
    .map(({ mode }) => {
      const base = qb.APP_TYPES.find((t) => t.key === mode) || {};
      const cfg = build.getWorkflowConfig(mode);
      const ov = cfg.meta || {};
      return {
        key: mode,
        name: ov.name || base.name || mode,
        type_name: ov.type_name || base.type_name || base.name || mode,
        desc: ov.desc || base.desc || '',
        baseMode: build.resolveBaseMode(mode),
        // v3：把配置面下发给用户端 —— 向导按 input.kind 渲染输入步，按 outputs 展示「将交付」
        input: cfg.input,
        outputs: cfg.outputs,
        // v4：工作形态（截断位）—— 用户端按它决定走哪套外壳（full 项目型 / result 单次任务型 / answer 问答型）
        flow: build.flowOf(mode),
        cover: ov.cover || null, // 封面图（无 → 默认文件夹占位）
        // 分组标签（2026-10-12）：用户端按 groupName 聚合出标签行；未分组 → null（用户端归入「其他」）
        wfGroupId: cfg.wfGroupId || null,
        wfGroupName: groupNameOf(cfg.wfGroupId),
      };
    });
}

/**
 * 设置/清除工作流封面（中台「编辑文案」弹窗）：图片落 uploads（前缀 wfcover-），URL 存 meta.cover。
 * body { dataUrl } = 上传并设置；body { cover: '' } = 清除（回退默认文件夹图）。锁定的工作流照常可编辑（锁定只防删）。
 */
function setWorkflowCover(mode, body) {
  const m = String(mode || '');
  if (!build.isBuiltinMode(m) && !build.isValidModeKey(m)) return { ok: false, status: 400, error: '未知工作流' };
  if (!db.loadWorkflow(m)) return { ok: false, status: 404, error: '工作流不存在' };
  if (String(body && body.cover || '').trim() === '' && !body?.dataUrl) {
    const cfg = build.getWorkflowConfig(m);
    if (cfg.meta && cfg.meta.cover) delete cfg.meta.cover;
    db.saveWorkflow(m, cfg);
    return { ok: true, cover: null };
  }
  const up = uploadBrandImage(body && body.dataUrl, 'wfcover');
  if (!up.ok) return up;
  const cfg = build.getWorkflowConfig(m);
  cfg.meta = { ...(cfg.meta || {}), cover: up.url };
  db.saveWorkflow(m, cfg);
  return { ok: true, cover: up.url };
}

/** 产出物注册表（中台「工作流 → 产出物形态」勾选框数据源；deferred 的暂缓项不下发） */function listArtifacts() {
  return { ok: true, artifacts: artifacts.selectable().map((a) => ({ id: a.id, label: a.label, kind: a.kind, preview: a.preview })) };
}

/** 「AI 生成工作流」提示词：内联可选输入方式 / 产出物及适用场景 / 四节点职责（见设计文档 §7.7） */
// ---- 生成语言（2026-10-07 调整）：AI 生成工作流/Skill 时**跟随「输入内容」的语言** ----
// 语言名映射与「输入语言判定」收敛到 llm.cjs 单一来源（ai-test「工作流指令化」共用同一口径）
const LANG_NAME = llm.LANG_NAME;
/**
 * 拼在 prompt 最前面的语言要求（最高优先级）。
 * 语义（2026-10-07 按用户要求调整）：**产出语言跟随表单里「输入内容」的语言**；账号语言 `lang` 仅作兜底。
 *
 * ⚠️ 实战教训：只写"跟随输入内容"**不够** —— 提示词主体是中文，模型会跟着**指令语言**走
 *    （实测：用英文填需求照样产出中文工作流/Skill）。所以必须双管齐下：
 *    ① 显式声明「本提示词是中文写成，那不代表输出语言」；
 *    ② 把**输入内容的语言判定**直接告诉模型（含汉字 = 中文；不含汉字 = 明确要求「不要输出中文」）。
 * @param {string} lang 账号语言（仅在输入无法判定时兜底）
 * @param {string} sample 管理员填写的输入内容（用于判定输入语言）
 */
function langLine(lang, sample) {
  const fallback = LANG_NAME[String(lang || 'zh')] || LANG_NAME.zh;
  const v = llm.detectInputLang(sample); // 判定口径与 ai-test 同源（llm.cjs）
  const verdict = v === 'zh'
    ? '本次输入内容使用的是**中文**，因此输出用简体中文。'
    : v === 'non-zh'
      ? '本次输入内容**没有使用中文**（用的是其它语言）—— 输出必须使用与输入内容相同的语言，**绝对不要输出中文**。'
      : `本次输入内容无法判定语言，此时使用 ${fallback}。`;
  return [
    '【语言要求（最高优先级）】**输出语言只由「输入内容」决定**，与其它一切无关。',
    '⚠️ 本提示词本身是用中文写成的（其中的中文字段说明、JSON 示例同理）—— 那只是提示词的语言，**不代表你的输出语言**。',
    verdict,
    '不要夹杂其它语言（专有名词、代码标识符与 JSON 字段名除外）。',
    '上述要求适用于全部字段：name / description / 节点提示词 / Skill 正文 / 所有说明文字与示例。',
    '',
  ].join('\n');
}

/** 需求澄清槽位清单（供 AI 生成工作流时挑选 clarify.skip；取不到时用兜底串） */
function clarifySlotLine() {
  try {
    return c1.clarifySlotCatalog().slots.map((s) => `${s.id}（${s.text.slice(0, 16)}）`).join('｜');
  } catch {
    return 'F1｜F2｜F3｜F4｜U1｜U2｜U3｜U4｜U5｜T1｜T2｜T4｜T5';
  }
}

function buildDraftPrompt(scene, withSkills) {
  const skillSection = withSkills
    ? [
      '',
      '## 所需 Skill（重点）',
      '判断这个工作流在哪些 LLM 节点需要领域知识，然后为每个需要的节点产出一个 Skill：',
      '- mounts 填该 Skill 要挂载的节点（可多选）：chat / prd / generate / fix',
      '- content 是给 AI 的可执行指令（markdown，## 分节，300~1200 字）：角色定位 / 输出要求 / 领域规范 / 禁止事项',
      '- **名称统一以「AI-」为前缀 + 一个领域词**（前缀只是识别来源的标记，领域词用与输出内容相同的语言）：凡由 AI 生成工作流时顺带创建的 Skill 都带此前缀，便于识别来源',
      '- Skill 是团队可复用的知识包：**同名即复用**（名称含前缀参与比对；如已有「AI-广告法合规」就别另起名字）',
      '- 最多 3 个，每个节点最多挂 1 个；确实不需要知识包时给空数组',
    ].join('\n')
    : '';
  return [
    '你是 pickai.work 的业务中台助手。管理员会描述一个业务场景，请输出一份「工作流配置草稿」。',
    '',
    '## 可选输入方式（input.kind，三选一）',
    '- qa：系统出题，用户逐题回答（适合从零构思）',
    '- card：按问题卡提问（管理员已备好提问模板）',
    '- material：用户上传素材（表格 / 文档），AI 基于素材提问（适合「处理已有资料」）',
    '',
    '## 可选产出物形态（outputs 多选；用户端会选一种交付）',
    '- html 网站（门面 / 信息站）｜md Markdown｜docx Word（方案·报告·通知）｜xlsx Excel（台账·统计·考勤）｜pptx PPT（汇报·课件）',
    '',
    '## 主流程固定 7 步，不要改动',
    '需求对话 → 结论生成 → 用户确认 → 生产 → 查缺 → 补漏 → 交付',
    '你只需给出 4 个 LLM 节点的提示词：',
    '- chat：怎么问、问几轮、什么时候停止追问',
    '- prd：怎么把对话固化成结论卡（结构、粒度、纪律）',
    '- generate：怎么做（输出协议 + 领域做法）',
    '- fix：怎么改（只改失败的，不回退已通过的）',
    '## 命名纪律（name / desc 必须由你重新提炼，这是硬要求）',
    '- name：**简短的功能名**，突出「这个东西做什么」。长度**随输出语言自适应**（中文 2~12 字 / 英文 1~4 个词）；',
    '  **禁止**照抄、复述或拼接用户场景原文，禁止把整段需求描述当名称。',
    '- desc：**一句话说明**，说清给谁用、做什么、产出什么（中文约 20~50 字 / 英文约 10~30 个词）；同样必须是提炼后的表述，不是原文摘抄。',
    '  ⚠️ name / desc 同样必须使用《语言要求》判定的输出语言 —— 不要因为本提示词是中文就用中文命名。',
    '',
    '## 工作形态（flow，三选一 —— 决定用户端走哪套界面；**必填，你必须根据场景判断给出**）',
    '- full：项目型 —— 做一个东西并交付、可继续迭代（长期产物）。输入多以对话澄清需求，如建站 / 做方案交付。',
    '- result：单次任务型 —— 按规范加工输入、出一份结果，不验收不沉淀、可换输入反复跑，如「把一批订单表汇总成标准表」。',
    '- answer：问答型 —— 直接提问、依据知识库作答，持续高频，如「基于知识库的客服问答」。',
    '另外给出 disabledNodes（要关闭的环节，可选值仅 chat/prd/confirm/probe/package；不关就给空数组）：',
    '- 单次任务型常用 ["chat","prd","confirm"]（不问需求、不验收，保留探测与打包）',
    '- 问答型常用 ["chat","prd","confirm","probe","package"]（只留 输入 → 加工，每次问答即一次运行）',
    '',
    '## 基础形态（baseMode，五选一 —— **必填，你必须根据场景判断给出**）',
    'baseMode 与 flow、outputs 是独立维度，不代表一定要建站或挂模板。',
    '只有 full 项目型且 outputs 含 html，才默认继承对应站点模板；result / answer / 纯文档交付不挂任何内置站点模板。',
    '一次性文档整理不是「上传文档建站」：用 result + material + docx/md/xlsx 等实际格式；节点提示词与 suggestedSkills 只写资料加工规范，不要求生成网页、导航或站点页面。',
    '需要站点时按以下形态选择页面骨架；其它场景只用于基础分类：',
    '- site：官网 / 落地页（对外的门面，5 页：首页 + 关于 + 服务 + 联系 + 动态）',
    '- portal：信息展示站（内容多、要分类浏览，3 页：首页 + 列表 + 详情）',
    '- tool：简单业务工具（填表 → 出结果的小工具，3 页：首页 + 表单 + 结果）',
    '- doc：上传文档型（以上传素材为输入，AI 基于素材产出结果）',
    '- chat：问答 / 头脑风暴（不产出网页，纯对话）',
    '判断顺序：产出「给人看的网页」→ 门面选 site、内容列表选 portal；「填完就出结果」→ tool；',
    '「以上传素材为输入」→ doc；根本不产出网页、只要回答 → chat。',
    skillSection,
    '',
    // 需求澄清（2026-10-10 A/D 方案）：让 AI 按场景判断「哪些方面不必问用户」
    '## 需求澄清（clarify.skip —— 建议给出，无关则给空数组）',
    '交付物与某些需求方面无关时，把这些槽位 id 放进 clarify.skip：用户端对话里就不会问它们（系统自动按「不涉及」处理）。',
    `可用槽位 id（**只能用这些**）：${clarifySlotLine()}`,
    '判断原则：交付网页（site / portal / tool）通常不需要跳过；交付文档 / 表格 / 报告（docx、xlsx、md、pptx）或纯问答（chat）时，',
    '应跳过与网页形态强相关的槽位，例如 ["F3","F4","T5","U5"]（不问页面清单、网页内容谁填、域名与服务器、手机适配）。',
    '注意：F1（主要用途）与 F2（核心功能）任何形态都要问，**不要**放进 skip。',
    '',
    '## 场景描述',
    scene,
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"key":"小写字母开头的短标识","name":"<功能名>","desc":"<一句话说明>",',
    ' "baseMode":"site|portal|tool|doc|chat",',
    ' "input":{"kind":"qa|card|material","accept":[".xlsx"]},',
    ' "outputs":["xlsx"],',
    ' "flow":"full|result|answer",',
    ' "disabledNodes":[],',
    ' "clarify":{"skip":["F3","F4","T5","U5"]},',
    ' "nodePrompts":{"chat":"...","prd":"...","generate":"...","fix":"..."},',
    ' "suggestedSkills":[{"name":"知识包名","description":"一句话说明","mounts":["generate"],"content":"markdown 内容"}]}',
  ].join('\n');
}

/**
 * AI 辅助生成工作流草稿（v3，见设计文档 §7.7）
 * · 走**平台兜底 Key**（不消耗用户 BYOK）
 * · 返回值**必须过 `normalizeWorkflowConfig`** —— AI 幻觉不会污染配置
 * · 草稿默认 `status='draft'`，管理员改完再发布
 * @param {string} scene 管理员的场景描述
 */
async function draftWorkflow(scene, body) {
  const text = String(scene || '').trim().slice(0, 2000);
  if (!text) return { ok: false, status: 400, error: '请先描述你想要的场景' };
  const withSkills = body?.withSkills !== false; // 勾选「自动创建所需 skill」时产出带挂载节点的技能清单

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法生成草稿（请先在「模型管理」启用一个）' };

  let raw = '';
  try {
    raw = await caller(langLine(body && body.lang, text) + buildDraftPrompt(text, withSkills), { maxTokens: 4096, temperature: 0.3, json: true, timeout: 90000 });
  } catch (e) {
    return { ok: false, status: 502, error: `模型调用失败：${e.message}` };
  }
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, status: 502, error: '模型没有返回可解析的配置草稿，请重试或手填' };

  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, status: 502, error: `草稿解析失败：${e.message}` };
  }

  // key 合法化（AI 可能给出中文或非法字符）
  let key = String(o.key || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  if (!build.isValidModeKey(key) || build.isBuiltinMode(key) || db.loadWorkflow(key)) {
    key = `wf-${Date.now().toString(36)}`;
  }

  // ★ 过一遍归一化：非法输入方式 / 产出物 / 超长提示词都会被兜住
  const cfg = build.normalizeWorkflowConfig(key, {
    v: build.CONFIG_VERSION,
    // 基础形态由 AI 判断；仅项目型网页交付使用默认模板，非开发工作流不受 site 兜底影响。
    // 缺失 / 非法基础分类兜底 site（normBaseMode 已做大小写容错）
    baseMode: normBaseMode(o.baseMode),
    status: 'draft',
    input: o.input,
    outputs: o.outputs,
    nodePrompts: o.nodePrompts,
    flow: o.flow,
    disabledNodes: o.disabledNodes,
    clarify: o.clarify, // 需求澄清（A/D 方案）：AI 按场景给的「不问用户」槽位；归一化会做白名单过滤
    meta: {
      name: String(o.name || '').trim().slice(0, 40) || '未命名工作流',
      desc: String(o.desc || '').trim().slice(0, 200),
    },
  });

  // 建议 Skill：名称/说明/内容 + 挂载节点（白名单；缺省挂 generate）——创建时同名复用、不重复建
  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])
    .filter((s) => s && typeof s.name === 'string' && typeof s.content === 'string')
    .slice(0, 3)
    .map((s) => ({
      // AI 顺带创建的 Skill 统一「AI-」前缀（提示词已要求；这里兜底强制，先补前缀再截断防止吃掉前缀）
      name: (() => { const n = s.name.trim(); return (n.startsWith('AI-') ? n : 'AI-' + n).slice(0, 40); })(),
      description: String(s.description || '').trim().slice(0, 200),
      content: s.content.slice(0, 20000),
      mounts: (Array.isArray(s.mounts) ? s.mounts : []).filter((k) => build.NODE_KEYS.includes(k)),
    }));

  return {
    ok: true,
    model: caller.config?.model || '',
    draft: {
      key,
      name: cfg.meta.name,
      desc: cfg.meta.desc,
      baseMode: cfg.baseMode,
      input: cfg.input,
      outputs: cfg.outputs,
      nodePrompts: cfg.nodePrompts,
      flow: cfg.flow,
      disabledNodes: cfg.disabledNodes,
      clarify: cfg.clarify, // 需求澄清（A/D 方案）：AI 按场景建议「不问用户」的槽位
      suggestedSkills,
    },
  };
}

// ==================== 批量建工作流（2026-10-05） ====================
// 场景：管理员给出「核心目标 / 主要职责或工作内容 / 要求」三项 → AI 判断要拆成几个工作流 →
//       管理员在清单里勾选 / 改名 / 改说明 → 选可见范围（按分组，必选）→ 批量创建。
// 复用边界：批量创建**逐条走 createMode**（与单个「新建工作流」同一套落库/归一化/默认值逻辑），
//          只额外做「清单校验 + 可见范围必选 + 部分失败不阻断」这层编排。

/** 单次批量创建的条数上限（防误操作一次建出几十个） */
const BATCH_WF_MAX = 8;
/** 工作形态白名单（与 build.WORKFLOW_FLOWS 同口径） */
const BATCH_WF_FLOWS = ['full', 'result', 'answer'];

/**
 * 把 AI 返回（或模拟）的原始清单归一化：截断长度、过滤空名、白名单 flow、限条数。
 * @param {Array} list 原始数组
 * @returns {Array<{name:string, desc:string, flow:string}>}
 */
function normalizeBatchWorkflows(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, BATCH_WF_MAX)
    .map((x) => {
      const name = String((x && x.name) || '').trim().slice(0, 40);
      if (!name) return null;
      return {
        name,
        desc: String((x && x.desc) || '').trim().slice(0, 200),
        // 基础形态：仅透传合法的内置形态（缺省留给下游 createMode 兜底 site）
        baseMode: optBaseMode(x && x.baseMode),
        flow: BATCH_WF_FLOWS.includes(x && x.flow) ? x.flow : 'full',
      };
    })
    .filter(Boolean);
}

/**
 * 模拟清单（**AI 接口缺失时**的兜底）：平台未配置可用模型时不报错，返回一份可跑通的示例清单，
 * 让前端「生成 → 确认 → 创建」整条链路仍可演示/联调；返回体带 `mocked:true`，前端据此显式提示。
 * @param {{goal:string, duty:string, requirement:string}} input
 */
function mockBatchWorkflows(input) {
  const g = String(input.goal || '').trim().slice(0, 14) || '业务';
  return [
    { name: `${g}·总览`, desc: `围绕「${g}」的整体推进与交付工作流（模拟数据：平台未配置模型）`, baseMode: 'portal', flow: 'full' },
    { name: `${g}·执行`, desc: `承接「${input.duty || '日常工作'}」的标准化执行工作流（模拟数据）`, baseMode: 'tool', flow: 'result' },
    { name: `${g}·规范`, desc: `按「${input.requirement || '既定要求'}」做结果校验的问答工作流（模拟数据）`, baseMode: 'chat', flow: 'answer' },
  ];
}

/**
 * 批量拆分的提示词：纪律与单个「AI 生成草稿」一致（名称必须提炼、不得照抄）。
 * `input.count` = 管理员**期望的工作流数量**（可选，1~BATCH_WF_MAX）—— 定位是**参考值而非硬指标**：
 * 有值时优先贴近该数量（允许 ±1 浮动），但仍以业务场景边界为准，禁止为凑数硬拆。
 * （导出仅供测试断言，业务调用请走 draftWorkflowsBatch）
 */
function buildBatchDraftPrompt(input) {
  const want = Number.parseInt(input && input.count, 10);
  const wanted = Number.isInteger(want) && want >= 1 && want <= BATCH_WF_MAX ? want : 0;
  const countRule = wanted
    ? [`- **管理员期望拆成 ${wanted} 个**：请优先按这个数量拆分（可在 ±1 内浮动）；若信息里确实只有更少的独立场景，就按实际数量给，**不要为凑数硬拆**；`]
    : [];
  return [
    '你是 pickai.work 的业务中台助手。管理员要**批量创建**若干条工作流。',
    '请根据下面三项信息，判断应该拆分成几个工作流（每条对应一类可独立交付的业务场景），',
    '并为每条工作流给出「名称」和「简要说明」。',
    '',
    '## 拆分规则',
    '- 先数清信息背后有几类**互不相同的业务场景 / 交付物**：一个场景 = 一个工作流；',
    ...countRule,
    `- 数量控制在 1~${BATCH_WF_MAX} 条；宁可少而准，不要把同一场景硬拆成多条；`,
    '- 每条工作流的职责边界要清晰、彼此不重叠；确实只适合一个工作流时就只给一条。',
    '',
    '## 命名与说明纪律（硬要求）',
    '- name：**简短的功能名**，突出「这个东西做什么」。长度**随输出语言自适应**（中文 2~12 字 / 英文 1~4 个词）；',
    '  **禁止**照抄、复述或拼接原始信息，禁止把整段描述当名称。',
    '- desc：**一句话说明**，说清给谁用、做什么、产出什么（中文约 20~50 字 / 英文约 10~30 个词）；必须是提炼后的表述。',
    '  ⚠️ name / desc 同样必须使用《语言要求》判定的输出语言 —— 不要因为本提示词是中文就用中文命名。',
    '- flow（工作形态，三选一）：full 项目型（做一个东西并交付、可迭代）/ result 单次任务型（按规范加工输入出一份结果）/ answer 问答型（直接提问、依据知识库作答）。',
    '',
    '## 核心目标',
    String(input.goal || '').trim(),
    '',
    '## 主要职责或工作内容',
    String(input.duty || '').trim(),
    '',
    '## 要求',
    String(input.requirement || '').trim(),
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"reason":"为什么这样拆分（一句话）",',
    ' "workflows":[{"name":"工作流名称","desc":"一句话说明","flow":"full|result|answer"}]}',
  ].join('\n');
}

/** 批量条目的「完整配置」生成并发上限（避免一次打爆模型服务商限流） */
const BATCH_GEN_CONCURRENCY = 3;

/**
 * 为批量清单里的每条工作流生成**完整配置**（4 个节点提示词 + 建议 Skill）。
 * 直接复用单个工作流的 `draftWorkflow` —— 同一套提示词纪律 + `normalizeWorkflowConfig` 归一化兜底，
 * 所以批量建出来的工作流与「单个新建 + AI 生成」完全同质，不会只有名字没有提示词。
 * · 保留清单阶段的 name / desc（用户已确认）；flow/disabledNodes 成对取生成结果（确认页展示的即最终值）；
 * · 单条失败不阻断其余：失败条目退回基础配置，明细随 `failed` 返回，前端可提示。
 */
async function enrichBatchWorkflows(workflows, ctx, opts) {
  const items = workflows.map((w) => ({ ...w }));
  const failed = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor; cursor += 1; // 同步自增，await 前完成 → 多 worker 不会取到同一条
      const w = items[i];
      const scene = [
        `【业务背景】核心目标：${ctx.goal}`,
        `主要职责或工作内容：${ctx.duty}`,
        `要求：${ctx.requirement}`,
        '',
        `【本次只配置这一个工作流】${w.name}：${w.desc}`,
        '请针对这一个工作流输出完整配置草稿：4 个 LLM 节点的提示词（chat / prd / generate / fix）、输入方式、产出物形态、工作形态；',
        '如该场景确实需要领域知识包，一并给出 suggestedSkills（最多 3 个）。',
      ].join('\n');
      try {
        const r = await draftWorkflow(scene, { lang: opts.lang, withSkills: opts.withSkills });
        if (!r || !r.ok || !r.draft) { failed.push({ name: w.name, error: (r && r.error) || '生成失败' }); continue; }
        const d = r.draft;
        items[i] = {
          name: w.name,
          desc: w.desc,
          baseMode: d.baseMode,
          flow: d.flow || w.flow,
          disabledNodes: d.disabledNodes || [],
          clarify: d.clarify, // 需求澄清（A/D 方案）：批量拆分同样带出
          input: d.input,
          outputs: d.outputs,
          nodePrompts: d.nodePrompts,
          suggestedSkills: d.suggestedSkills || [],
        };
      } catch (e) {
        failed.push({ name: w.name, error: e.message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BATCH_GEN_CONCURRENCY, items.length) }, worker));
  return { items, failed };
}

/**
 * 批量生成工作流清单（2026-10-05）：三项信息 → AI 判断拆几个 + 每个的名称/说明。
 * · 走**平台兜底 Key**（不消耗用户 BYOK）；只回清单，**不落库**，管理员确认后再创建。
 * · **两阶段**：① 拆分清单（1 次调用）② 为每条生成完整配置（节点提示词 + 建议 Skill，并发 ≤3），
 *   第二阶段复用 `draftWorkflow`，保证批量建出来的工作流带提示词与领域知识包。
 * · **AI 接口缺失**（平台未配置模型）→ 不报错，返回模拟清单（mocked:true），保证链路可跑通；
 *   模型调用失败（网络/超时/解析）→ 返回可重试的错误。
 * @param {{goal:string, duty:string, requirement:string}} input
 * @param {{lang?:string, withSkills?:boolean}} body
 */
async function draftWorkflowsBatch(input, body) {
  const goal = String((input && input.goal) || '').trim().slice(0, 500);
  const duty = String((input && input.duty) || '').trim().slice(0, 1000);
  const requirement = String((input && input.requirement) || '').trim().slice(0, 1000);
  if (!goal || !duty || !requirement) {
    return { ok: false, status: 400, error: '请完整填写「核心目标 / 主要职责或工作内容 / 要求」三项' };
  }
  // 期望数量（可选）：留空 = 交给 AI 判断；填了必须合法 —— 非法直接拦，避免「填了却没生效」的静默失败
  const rawCount = String((input && input.count) ?? '').trim();
  if (rawCount !== '' && !(/^\d+$/.test(rawCount) && Number(rawCount) >= 1 && Number(rawCount) <= BATCH_WF_MAX)) {
    return { ok: false, status: 400, error: `期望数量需为 1~${BATCH_WF_MAX} 的整数（留空则由 AI 判断）` };
  }

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) {
    // AI 接口缺失 → 模拟数据兜底（前端会明确标注「模拟」）
    return { ok: true, model: '', mocked: true, workflows: normalizeBatchWorkflows(mockBatchWorkflows({ goal, duty, requirement })) };
  }

  let raw = '';
  try {
    raw = await caller(langLine(body && body.lang, [goal, duty, requirement].join('\n')) + buildBatchDraftPrompt({ goal, duty, requirement, count: rawCount }), { maxTokens: 4096, temperature: 0.3, json: true, timeout: 90000 });
  } catch (e) {
    return { ok: false, status: 502, error: `模型调用失败：${e.message}` };
  }
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, status: 502, error: '模型没有返回可解析的清单，请重试或补充描述' };
  let o;
  try { o = JSON.parse(m[0]); } catch (e) { return { ok: false, status: 502, error: `清单解析失败：${e.message}` }; }

  const workflows = normalizeBatchWorkflows(o.workflows);
  if (!workflows.length) return { ok: false, status: 502, error: '模型没有给出可用的工作流清单，请重试或补充描述' };

  // 阶段二：逐条补齐完整配置（节点提示词 + 建议 Skill）——批量建出来才不会「空壳」
  const withSkills = (body && body.withSkills) !== false;
  const enriched = await enrichBatchWorkflows(workflows, { goal, duty, requirement }, { lang: body && body.lang, withSkills });

  return {
    ok: true,
    model: caller.config?.model || '',
    mocked: false,
    reason: String(o.reason || '').trim().slice(0, 300),
    workflows: enriched.items,
    genFailed: enriched.failed, // 单条配置生成失败明细（不阻断整体）
  };
}

/**
 * 批量创建工作流（2026-10-05）：逐条**复用 createMode**，部分失败不阻断其余。
 * · 可见范围**按分组必选**（scope='group' 且 groupIds 非空），否则拒绝提交；
 * · 条目可带 AI 生成的完整配置（input / outputs / nodePrompts / disabledNodes）与
 *   suggestedSkills（→ createMode 的 skills：同名复用、新建并挂载），批量建出来与单个新建同质；
 * · 返回明细：created[]（成功，含该条的 skills 处理结果）与 failed[]（失败原因），前端据此给出反馈。
 * @param {{items:Array<{name,desc,flow?,input?,outputs?,nodePrompts?,disabledNodes?,suggestedSkills?}>,
 *          audience:{scope,groupIds}, status?:string}} body
 */
function createModesBatch(body) {
  const b = body || {};
  const items = (Array.isArray(b.items) ? b.items : [])
    .slice(0, BATCH_WF_MAX)
    .map((x) => ({
      name: String((x && x.name) || '').trim().slice(0, 40),
      desc: String((x && x.desc) || '').trim().slice(0, 200),
      // 基础形态（AI 判定）：决定默认挂载的模板 Skill 与页面清单；缺省 → createMode 兜底 site
      baseMode: optBaseMode(x && x.baseMode),
      flow: BATCH_WF_FLOWS.includes(x && x.flow) ? x.flow : undefined,
      // AI 生成的完整配置面（缺失 → createMode 走归一化默认，不会报错）
      input: x && x.input,
      outputs: x && x.outputs,
      nodePrompts: x && x.nodePrompts,
      disabledNodes: (x && Array.isArray(x.disabledNodes)) ? x.disabledNodes : undefined,
      skills: (x && Array.isArray(x.suggestedSkills) && x.suggestedSkills.length) ? x.suggestedSkills : undefined,
    }))
    .filter((x) => x.name);
  if (!items.length) return { ok: false, status: 400, error: '请至少勾选一个要创建的工作流（名称不能为空）' };

  // 可见范围：按分组，必选（前端已拦，这里服务端再兜一次，防绕过）
  const audience = b.audience || {};
  const groupIds = (Array.isArray(audience.groupIds) ? audience.groupIds : [])
    .map((x) => String(x || '').trim()).filter(Boolean);
  if (audience.scope !== 'group' || !groupIds.length) {
    return { ok: false, status: 400, error: '请选择可见范围：按分组授权，至少勾选一个分组' };
  }
  const aud = { scope: 'group', groupIds: [...new Set(groupIds)], userIds: [] };

  const created = [];
  const failed = [];
  // Skill 处理结果汇总（跨全部条目）
  const skills = { created: [], reused: [], mounted: [], failed: [] };
  for (const it of items) {
    try {
      // 与单个「新建工作流」完全同一套创建逻辑（归一化 / 自动 key / 默认继承领域知识包 / skills 建挂）
      const r = createMode({
        name: it.name, desc: it.desc, baseMode: it.baseMode, flow: it.flow,
        input: it.input, outputs: it.outputs, nodePrompts: it.nodePrompts,
        disabledNodes: it.disabledNodes, skills: it.skills,
        audience: aud, ...(b.status ? { status: b.status } : {}),
      });
      if (r && r.ok) {
        created.push({ mode: r.mode, name: (r.meta && r.meta.name) || it.name, skills: r.skills || null });
        if (r.skills) {
          for (const k of ['created', 'reused', 'mounted', 'failed']) {
            if (Array.isArray(r.skills[k])) skills[k].push(...r.skills[k]);
          }
        }
      } else {
        failed.push({ name: it.name, error: (r && r.error) || '创建失败' });
      }
    } catch (e) {
      failed.push({ name: it.name, error: e.message });
    }
  }
  return { ok: true, created, failed, skills, total: items.length };
}

/** AI 优化方向枚举（前端多选；顺序即展示顺序） */
const WF_OPT_GOALS = {
  prompt_pro: '提示词更专业（补纪律、输出格式约束、边界条件）',
  prompt_lean: '提示词更简洁（去掉冗余，降低 token 成本）',
  add_skills: '补挂当前缺失的领域知识包（Skill）',
  outputs_fix: '修产出物形态与探测检查项（当前配置不合理时）',
};

/**
 * AI 优化现有工作流的提示词：把**当前配置**喂给模型做增量优化（不是从零重写）。
 * 纪律写在提示词里：未配置项才给全新提示词；给空串表示不改；每项改动必须附理由。
 */
function buildOptimizePrompt(mode, wf, goals, note, withSkills) {
  const skillLabel = (ids) => (Array.isArray(ids) ? ids : [])
    .map((id) => {
      const sk = db.listSkills().find((x) => x.id === id);
      return sk ? `${sk.name}（${String(sk.description || '').slice(0, 60)}）` : id;
    })
    .join('；') || '（无）';
  const cur = build.NODE_KEYS.map((k) => `### ${k}\n${(wf.nodePrompts && wf.nodePrompts[k]) || '（未配置 → 用平台内置提示词）'}`).join('\n\n');
  return [
    '你是 pickai.work 的业务中台助手。管理员会给出一个工作流的**现有配置**，请在保留仍然成立的设定前提下优化它。',
    '',
    '## 工作流定位',
    `${(wf.meta && wf.meta.name) || mode}：${(wf.meta && wf.meta.desc) || '（无描述）'}`,
    '',
    '## 现有配置',
    `输入方式：${(wf.input && wf.input.kind) || 'qa'}${Array.isArray(wf.input && wf.input.accept) && wf.input.accept.length ? `（可上传 ${wf.input.accept.join('/')}）` : ''}`,
    `产出物形态：${(Array.isArray(wf.outputs) && wf.outputs.join('/')) || 'html'}`,
    `最大修复轮次：${wf.maxFixAttempts || 3}`,
    `探测检查项：${JSON.stringify(wf.checks || {})}`,
    '已挂载 Skill：',
    ...build.NODE_KEYS.map((k) => `- ${k}：${skillLabel(wf.nodeSkills && wf.nodeSkills[k])}`),
    '',
    '## 现有节点提示词（**必须在这些内容基础上修改，不要从零重写**；标「未配置」的才给全新提示词）',
    cur,
    '',
    '## 优化方向（管理员勾选，可能多个）',
    (goals.length ? goals.map((g) => `- ${WF_OPT_GOALS[g] || g}`) : ['- （未指定，自行判断最值得改的地方）']).join('\n'),
    note ? `\n管理员补充要求：${note}` : '',
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"nodePrompts":{"chat":"...","prd":"...","generate":"...","fix":"..."},',
    ' "outputs":["xlsx"],',
    ' "maxFixAttempts":3,',
    ' "checks":{"content":true,"placeholder":true,"assets":true},',
    ' "changes":[{"field":"generate 提示词","why":"改动理由（一句中文）"}],',
    ' "suggestedSkills":[{"name":"知识包名","description":"一句话说明","mounts":["generate"],"content":"markdown 内容"}]}',
    '',
    '## 纪律',
    '- nodePrompts 必须四个键都给：**确定要改的给新全文；不需要改的给空字符串 ""（表示保持原样）**',
    '- 只改真正影响效果的地方，不要为了显得改了而重写全部',
    '- changes 说明每一处改动的理由，管理员要靠它判断你是否改对',
    '- suggestedSkills 最多 2 个，只在确实缺知识包时给；**同名即复用**（已存在同名就别另起名字）；content 300~1200 字的 markdown 可执行指令',
    withSkills
      ? '- 管理员要求检查 Skill 缺口：**逐个节点判断是否缺少领域知识包，凡是缺的都必须给出 suggestedSkills**（不要因为"看起来够了"就跳过）'
      : '- suggestedSkills 最多 2 个，只在确实缺知识包时给',
  ].join('\n');
}

/**
 * AI 优化工作流（2026-10-02）：读现状 → 按方向增量优化 → **只返回草稿**，
 * 管理员在编辑器里预览（改动摘要 + 完整新文本）后自行应用。
 * 归一化兜底：AI 幻觉的超长/非法值都被 normalizeWorkflowConfig 与长度截断挡住。
 */
async function optimizeWorkflow(mode, body) {
  const m = String(mode || '');
  if (!build.allModes().some((x) => x.mode === m)) return { ok: false, status: 400, error: '未知工作模式' };
  const wf = build.getWorkflowConfig(m);
  const goals = (Array.isArray(body && body.goals) ? body.goals : []).map(String).filter((g) => WF_OPT_GOALS[g]).slice(0, 4);
  const note = String((body && body.note) || '').trim().slice(0, 500);
  const withSkills = !!(body && body.withSkills); // 勾选「一并创建并挂载」→ 强制要求 AI 补齐 Skill 建议
  if (!goals.length && !note) return { ok: false, status: 400, error: '请至少选择一个优化方向，或补充说明你希望怎么改' };

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法优化（请先到「模型管理」启用一个）' };

  // 语言判定样本 = 现有节点提示词（应保持其原语言）+ 管理员备注
  const langSample = [
    ...build.NODE_KEYS.map((k) => (wf.nodePrompts && wf.nodePrompts[k]) || ''),
    note,
  ].filter(Boolean).join('\n').slice(0, 2000);

  let raw = '';
  try {
    raw = await caller(langLine(body && body.lang, langSample) + buildOptimizePrompt(m, wf, goals, note, withSkills), { maxTokens: 8000, temperature: 0.3, json: true, timeout: 120000 });
  } catch (e) {
    return { ok: false, status: 502, error: `模型调用失败：${e.message}` };
  }
  const mt = String(raw || '').match(/\{[\s\S]*\}/);
  if (!mt) return { ok: false, status: 502, error: '模型没有返回可解析的优化草稿，请重试' };
  let o;
  try { o = JSON.parse(mt[0]); } catch (e) { return { ok: false, status: 502, error: `草稿解析失败：${e.message}` }; }

  // 提示词：空串 = 保持原样（AI 明确表示不改）；超长截断
  const npIn = (o.nodePrompts && typeof o.nodePrompts === 'object') ? o.nodePrompts : {};
  const nodePrompts = {};
  for (const k of build.NODE_KEYS) {
    const v = String(npIn[k] == null ? '' : npIn[k]).slice(0, 20000).trim();
    nodePrompts[k] = v || ((wf.nodePrompts && wf.nodePrompts[k]) || '');
  }
  // 其余字段照旧走归一化（非法产出物/超范围修复轮次都被兜住）
  const normalized = build.normalizeWorkflowConfig(m, {
    v: build.CONFIG_VERSION,
    baseMode: wf.baseMode,
    nodePrompts,
    outputs: Array.isArray(o.outputs) ? o.outputs : wf.outputs,
    maxFixAttempts: o.maxFixAttempts,
    checks: (o.checks && typeof o.checks === 'object') ? o.checks : wf.checks,
    input: wf.input,
    status: wf.status,
  });

  const all = db.listSkills();
  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])
    .filter((x) => x && typeof x.name === 'string' && typeof x.content === 'string' && x.name.trim())
    .slice(0, withSkills ? 3 : 2)
    .map((x) => ({
      name: x.name.trim().slice(0, 40),
      description: String(x.description || '').trim().slice(0, 200),
      content: String(x.content).slice(0, 20000),
      mounts: (Array.isArray(x.mounts) && x.mounts.length ? x.mounts : ['generate']).filter((k) => build.NODE_KEYS.includes(k)),
      exists: !!all.find((sk) => sk.name === x.name.trim()), // 同名已存在 → 应用时复用，不重复创建
    }));

  return {
    ok: true,
    model: (caller.config && caller.config.model) || '',
    optimized: {
      nodePrompts: normalized.nodePrompts,
      outputs: normalized.outputs,
      maxFixAttempts: normalized.maxFixAttempts,
      checks: normalized.checks,
    },
    changes: (Array.isArray(o.changes) ? o.changes : []).slice(0, 8)
      .map((c) => ({ field: String((c && c.field) || '').slice(0, 40), why: String((c && c.why) || '').slice(0, 200) }))
      .filter((c) => c.field || c.why),
    suggestedSkills,
  };
}

/** Skill 仓库 */
/**
 * Skill 挂载索引（2026-10-06）：遍历全部工作流的 config.nodeSkills（{chat,prd,generate,fix} → [skillId]），
 * 汇总「每个 Skill 被哪些工作流的哪些节点挂载」。
 * @returns {Map<string, Array<{mode:string, name:string, node:string}>>} skillId → 挂载点明细
 */
function skillMountIndex() {
  const idx = new Map();
  for (const m of build.allModes()) {
    const cfg = build.getWorkflowConfig(m.mode);
    const wfName = (cfg.meta && cfg.meta.name) || m.mode;
    const ns = cfg.nodeSkills || {};
    for (const node of build.NODE_KEYS) {
      for (const id of (Array.isArray(ns[node]) ? ns[node] : [])) {
        if (!id) continue;
        if (!idx.has(id)) idx.set(id, []);
        idx.get(id).push({ mode: m.mode, name: wfName, node });
      }
    }
  }
  return idx;
}

/**
 * Skill 仓库列表（附挂载统计）：
 *  · mountCount    挂载点数量（工作流 × 节点，同一工作流挂多个节点会算多）
 *  · workflowCount 被多少个工作流挂载
 *  · mounts        明细 [{mode, name, node}]（前端 tooltip 展示「哪个工作流的哪个节点」）
 */
function listSkills() {
  const idx = skillMountIndex();
  const skills = db.listSkills().map((s) => {
    const mounts = idx.get(s.id) || [];
    return {
      ...s,
      mountCount: mounts.length,
      workflowCount: new Set(mounts.map((m) => m.mode)).size,
      mounts,
    };
  });
  return { ok: true, skills };
}
function saveSkill(body) { return db.saveSkill(body || {}); }

/** AI 生成 Skill 草稿提示词：场景 → 领域知识包（教 AI「怎么做」，可执行指令而非科普） */
function buildSkillDraftPrompt(scene) {
  return [
    '你是 pickai.work 的业务中台助手。管理员会描述一个业务场景，请为它写一份「Skill 知识包」。',
    '',
    '## Skill 是什么',
    '给 AI 的领域知识片段（markdown）：教 AI「怎么做」——领域规范、输出协议、纪律约束。',
    '它会在生成时被整体注入模型上下文，所以要写成可执行的指令，不要写成科普文章。',
    '',
    '## 写作纪律',
    '- 开头用 1-2 句话说明这个 Skill 的用途与适用场景',
    '- 用 ## 分节组织（如：角色定位 / 输出要求 / 领域规范 / 禁止事项，按场景需要取舍）',
    '- 指令要具体、可执行、可检查；避免空话套话',
    '- 全文控制在 500~1500 字，不要超长',
    '',
    '## 场景描述',
    scene,
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"name":"Skill名称（10字内）","description":"一句话说明（30字内）","content":"markdown 全文"}',
  ].join('\n');
}

/**
 * AI 辅助生成 Skill 草稿（与 draftWorkflow 同款：平台兜底 Key，不消耗用户 BYOK）。
 * 仅生成草稿填充表单，不直接落库——管理员核对修改后自行保存。
 */
async function draftSkill(scene, body = {}) {
  const text = String(scene || '').trim().slice(0, 2000);
  if (!text) return { ok: false, status: 400, error: '请先描述你想要的场景' };

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法生成草稿（请先在「模型管理」启用一个）' };

  let raw = '';
  try {
    raw = await caller(langLine(body.lang, text) + buildSkillDraftPrompt(text), { maxTokens: 4096, temperature: 0.3, json: true, timeout: 90000 });
  } catch (e) {
    return { ok: false, status: 502, error: `模型调用失败：${e.message}` };
  }
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, status: 502, error: '模型没有返回可解析的草稿，请重试或手填' };

  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, status: 502, error: `草稿解析失败：${e.message}` };
  }

  return {
    ok: true,
    model: caller.config?.model || '',
    draft: {
      name: String(o.name || '').trim().slice(0, 40) || '未命名 Skill',
      description: String(o.description || '').trim().slice(0, 200),
      content: String(o.content || '').trim().slice(0, 20000),
    },
  };
}
function deleteSkill(id) {
  if (!id) return { ok: false, status: 400, error: '缺少 id' };
  return db.deleteSkill(id); // 内置模板 Skill 由 db 层拒绝删除并给出原因
}

/** 试跑样例 PRD（固定 fixture：「山丘咖啡」小站，覆盖典型结构） */
function samplePrd(mode) {
  return {
    prd: {
      project: {
        name: '试跑样例 · 山丘咖啡',
        type: build.MODE_TO_C2_TYPE[mode] || 'site',
        desc: '一家开在社区里的精品咖啡店，主打手冲与季节限定，需要官网介绍门店、菜单与到店信息',
      },
      features: [
        { id: 'F1', label: '品牌介绍', desc: '讲清门店理念与咖啡师故事' },
        { id: 'F3', label: '菜单展示', desc: '展示手冲/拿铁/甜点价格' },
        { id: 'F9', label: '联系信息', desc: '地址、营业时间、电话' },
      ],
      pages: [
        { name: '首页', route: 'home.html' },
        { name: '关于', route: 'about.html' },
        { name: '菜单', route: 'service.html' },
        { name: '联系', route: 'contact.html' },
      ],
    },
    answerJson: { user: { U5: { label: 'business' } }, meta: { type: mode, project_name: '试跑样例 · 山丘咖啡' } },
  };
}

/**
 * 工作流试跑（中台专用）：用平台兜底模型跑一次「需求锁定」节点，即时验证提示词/skill 效果。
 * 不落库、不起沙箱、不写盘 —— 只回生成结果摘要，避免污染任务与产物目录。
 */
async function testWorkflow(mode, body) {
  const m = String(mode || '');
  if (!build.allModes().some((x) => x.mode === m)) return { ok: false, status: 400, error: `未知工作模式: ${m}` };
  const wf = build.getWorkflowConfig(m);
  const caller = llm.makeCaller(null); // 中台试跑：平台兜底模型
  if (!caller) return { ok: false, status: 400, error: '平台未配置兜底模型，请先到「模型配置」设置默认模型' };
  if (!llm.resolveConfig(null)?.apiKey) return { ok: false, status: 400, error: '平台兜底模型缺少 API Key' };

  const { prd, answerJson } = samplePrd(m);
  const genX = build.llmNodeExtras('generate', wf);
  const skillUsed = (wf.nodeSkills?.generate || []).map((id) => db.listSkills().find((s) => s.id === id)?.name).filter(Boolean);
  const t0 = Date.now();
  let r;
  try {
    r = await c5.generate({
      prd, answerJson, caller,
      mode: m,
      // 语言要求：与构建主链路同一口径（**复用 build.langLineOf**，不重复实现）
      langLine: build.langLineOf(answerJson),
      pages: build.modePages(m),
      prompts: { generate: genX.override },
      skillTexts: { generate: genX.skillText },
    });
  } catch (e) {
    return { ok: false, status: 500, error: `试跑异常：${e.message}` };
  }
  return {
    ok: !!r.ok,
    ms: Date.now() - t0,
    model: caller.config?.model,
    keySource: caller.config?.source,
    promptOverridden: !!genX.override,
    skills: skillUsed,
    files: r.ok ? r.files.length : 0,
    fileList: r.ok ? r.files.map((f) => f.path) : [],
    summary: r.ok ? (r.summary || '') : '',
    attemptsLog: r.attemptsLog || [],
    error: r.ok ? null : `${r.stage ? '[' + r.stage + '] ' : ''}${r.error}`,
    errors: r.errors || [],
  };
}

// ---------- B4 行业模板（向导第 2 步的选项；原先硬编码在 question-bank.cjs）----------

/** 合法模式集合：内置 5 个 + 中台自定义工作流 */
function knownModeKeys() {
  const keys = new Set(['site', 'portal', 'tool', 'doc', 'chat']);
  try { for (const w of db.listWorkflows()) keys.add(String(w.id || w.key || '')); } catch { /* ignore */ }
  keys.delete('');
  return keys;
}

/** 模板 id 生成：语义化前缀 + 时间戳 + 随机位（稳定、可读、不撞车） */
function genIndustryTemplateId(mode) {
  return `tpl_${String(mode).slice(0, 12)}_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
}

/** 列表（含禁用项；同时给一份按 mode 分组的） */
function listIndustryTemplates() {
  return {
    ok: true,
    templates: db.listIndustryTemplates(),
    grouped: db.groupIndustryTemplates({ onlyEnabled: false }),
  };
}

/** 新增 / 编辑行业模板 */
function saveIndustryTemplate(body) {
  const mode = String(body.mode || '').trim();
  const name = String(body.name || '').trim();
  const desc = String(body.desc || '').trim();
  if (!name) return { ok: false, status: 400, error: '模板名称必填' };
  if (name.length > 30) return { ok: false, status: 400, error: '模板名称不超过 30 个字' };
  if (desc.length > 80) return { ok: false, status: 400, error: '模板说明不超过 80 个字' };
  if (!knownModeKeys().has(mode)) return { ok: false, status: 400, error: '所属模式不存在（请先在中台创建工作流）' };

  const existing = body.id ? db.findIndustryTemplate(body.id) : null;
  if (body.id && !existing) return { ok: false, status: 404, error: '模板不存在' };
  const id = existing ? existing.id : genIndustryTemplateId(mode);
  if (!existing && db.findIndustryTemplate(id)) return { ok: false, status: 409, error: '模板标识冲突，请重试' };

  const row = db.saveIndustryTemplate({
    id,
    mode,
    name,
    desc,
    sort_order: body.sort_order === undefined
      ? (existing ? existing.sort_order : 99)
      : (Number(body.sort_order) || 0),
    enabled: body.enabled === undefined ? (existing ? existing.enabled : 1) : (body.enabled ? 1 : 0),
    created_at: existing ? existing.created_at : undefined,
  });
  return { ok: true, template: row, templates: db.listIndustryTemplates() };
}

/** 删除行业模板 */
function deleteIndustryTemplate(id) {
  const row = db.findIndustryTemplate(id);
  if (!row) return { ok: false, status: 404, error: '模板不存在' };
  db.deleteIndustryTemplate(id);
  return { ok: true, templates: db.listIndustryTemplates() };
}

// ---------- B13 知识库（工作流可挂载的业务资料集；与 Skill 并列但职责不同）----------

const genKbId = () => `kb_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
const genKbDocId = () => `kbd_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;

/** 挂载统计：`{ kbId: [{mode, node}] }` —— 供列表页展示"被谁用了" */
function knowledgeUsage() {
  const map = {};
  for (const { mode } of build.allModes()) {
    const nk = build.getWorkflowConfig(mode).nodeKnowledge || {};
    for (const [node, ids] of Object.entries(nk)) {
      for (const id of (Array.isArray(ids) ? ids : [])) {
        (map[id] = map[id] || []).push({ mode, node });
      }
    }
  }
  return map;
}

/** 库列表（含条目数与挂载情况） */
function listKnowledge() {
  const usage = knowledgeUsage();
  const bases = db.listKnowledgeBases().map((kb) => ({
    ...kb,
    groupId: kb.group_id || null,
    docCount: db.countKnowledgeDocs(kb.id),
    usage: usage[kb.id] || [],
  }));
  return { ok: true, bases };
}

/** 新建 / 编辑知识库 */
function saveKnowledgeBase(body) {
  const name = String(body.name || '').trim();
  if (!name) return { ok: false, status: 400, error: '知识库名称必填' };
  if (name.length > 30) return { ok: false, status: 400, error: '知识库名称不超过 30 个字' };
  const description = String(body.description || '').trim();
  if (description.length > 100) return { ok: false, status: 400, error: '说明不超过 100 个字' };
  const existing = body.id ? db.findKnowledgeBase(body.id) : null;
  if (body.id && !existing) return { ok: false, status: 404, error: '知识库不存在' };
  const kb = db.saveKnowledgeBase({
    id: existing ? existing.id : genKbId(),
    name,
    description,
    enabled: body.enabled === undefined ? (existing ? existing.enabled : 1) : (body.enabled ? 1 : 0),
    created_at: existing ? existing.created_at : undefined,
  });
  return { ok: true, base: kb };
}

/** 删除知识库（级联删条目） */
function deleteKnowledgeBase(id) {
  const kb = db.findKnowledgeBase(id);
  if (!kb) return { ok: false, status: 404, error: '知识库不存在' };
  db.deleteKnowledgeBase(id);
  return { ok: true };
}

function listKnowledgeDocs(kbId) {
  const kb = db.findKnowledgeBase(kbId);
  if (!kb) return { ok: false, status: 404, error: '知识库不存在' };
  return { ok: true, docs: db.listKnowledgeDocs(kbId) };
}

/** 新增 / 编辑条目 */
function saveKnowledgeDoc(body) {
  const kbId = String(body.kb_id || '').trim();
  if (!db.findKnowledgeBase(kbId)) return { ok: false, status: 404, error: '知识库不存在' };
  const title = String(body.title || '').trim();
  const content = String(body.content || '');
  if (!title) return { ok: false, status: 400, error: '条目标题必填' };
  if (title.length > 60) return { ok: false, status: 400, error: '条目标题不超过 60 个字' };
  if (!content.trim()) return { ok: false, status: 400, error: '条目内容不能为空' };
  const existing = body.id ? db.findKnowledgeDoc(body.id) : null;
  if (body.id && !existing) return { ok: false, status: 404, error: '条目不存在' };
  const doc = db.saveKnowledgeDoc({
    id: existing ? existing.id : genKbDocId(),
    kb_id: kbId,
    title,
    content,
    sort_order: body.sort_order === undefined
      ? (existing ? existing.sort_order : 99)
      : (Number(body.sort_order) || 0),
    created_at: existing ? existing.created_at : undefined,
  });
  return { ok: true, doc };
}

function deleteKnowledgeDoc(id) {
  if (!db.findKnowledgeDoc(id)) return { ok: false, status: 404, error: '条目不存在' };
  db.deleteKnowledgeDoc(id);
  return { ok: true };
}

/** 批量删除知识库条目（B13）：ids 必须属于 kb_id（防跨库误删）；返回实际删除条数 */
function batchDeleteKnowledgeDocs(kbId, ids) {
  if (!String(kbId || '').trim()) return { ok: false, status: 400, error: '缺少知识库标识' };
  if (!Array.isArray(ids) || !ids.length) return { ok: false, status: 400, error: '请先勾选要删除的条目' };
  if (ids.length > 500) return { ok: false, status: 400, error: '单次最多删除 500 条' };
  const deleted = db.deleteKnowledgeDocsBatch(kbId, ids);
  return { ok: true, deleted };
}

/**
 * md 导入（B13）：**只收 .md**，严格按制作规范解析（`##` 为条目边界，见设计 §2.6）。
 * `preview: true` 时只返回解析结果供前端确认，不入库。
 */
function importKnowledgeMd(body) {
  const kbId = String(body.kb_id || '').trim();
  if (!db.findKnowledgeBase(kbId)) return { ok: false, status: 404, error: '知识库不存在' };
  const text = String(body.text || '');
  if (!text.trim()) return { ok: false, status: 400, error: 'md 内容为空' };
  if (text.length > 2 * 1024 * 1024) return { ok: false, status: 400, error: '内容超过 2MB 上限' };
  const parsed = kbMd.parseMarkdown(text);
  if (!parsed.items.length) return { ok: false, status: 400, error: '未解析出任何条目，请检查 md 格式' };
  if (body.preview) {
    return { ok: true, preview: true, fileTitle: parsed.fileTitle, items: parsed.items };
  }
  let order = db.countKnowledgeDocs(kbId);
  const saved = [];
  for (const it of parsed.items) {
    order += 1;
    saved.push(db.saveKnowledgeDoc({
      id: genKbDocId(), kb_id: kbId, title: it.title, content: it.content, sort_order: order,
    }));
  }
  return { ok: true, imported: saved.length, docs: saved };
}

module.exports = {
  requireAdmin, requireMenu, effectiveConsoleMenus, CONSOLE_MENUS, BRAND_KEYS, MAIL_KEYS, MAIL_PRESETS,
  listTasks, taskDetail, retryTask, ignoreTask, modeMeta, optimizeAiInstruction,
  // V2.2 · 内容分发：把工作流（含引用的 Skill / 知识库）上传到终端
  uploadWorkflowToTerminal,
  // V2.2 · 工作流市场：货架列表（透传终端）+ 下载到本实例
  listWorkflowMarket, downloadFromMarket,
  buildDraftPrompt, // AI 生成工作流提示词（验证脚本断言新模块已内联，2026-10-10）
  listIndustryTemplates, saveIndustryTemplate, deleteIndustryTemplate,
  listConsoleAccounts, createConsoleAccount, updateConsoleAccount,
  workflowVisible,
  listKnowledge, saveKnowledgeBase, deleteKnowledgeBase, knowledgeUsage,
  listKnowledgeDocs, saveKnowledgeDoc, deleteKnowledgeDoc, batchDeleteKnowledgeDocs, importKnowledgeMd,
  getBrand, saveBrand, uploadBrandImage, readUpload,
  getMailConfig, saveMailConfig, testMail, listMailTemplates, saveMailTemplate, resetMailTemplate,
  getStorageSettings, saveStorageSettings,
  getMenuConfig, saveMenuConfig,
  listModes, saveMode, createMode, copyMode, deleteMode, moveMode, appTypesWithOverrides, setWorkflowCover,
  listWorkflowGroups, saveWorkflowGroup, deleteWorkflowGroupApi, moveWorkflowToGroup, batchMoveWorkflowsToGroup,
  listSkillGroups, saveSkillGroup, deleteSkillGroupApi, moveSkillToGroup, batchMoveSkillsToGroup,
  // 知识库分组（2026-10-17）
  listKnowledgeGroups, saveKnowledgeGroup, deleteKnowledgeGroupApi, batchMoveKnowledgeToGroup,
  setModeLocked, sendUnlockCode, sendAiGroupCode, verifyUnlockCredentials, requestEmailChange, confirmEmailChange,
  listSkills, saveSkill, deleteSkill, draftSkill,
  listArtifacts, draftWorkflow, optimizeWorkflow,
  draftWorkflowsBatch, createModesBatch, buildBatchDraftPrompt,
  // ⚠️ 以下导出仅供 QA 断言（含基础形态判定的提示词、归一化工具与语言要求）
  buildDraftPrompt, normBaseMode, optBaseMode, langLine,
  testWorkflow,
};
