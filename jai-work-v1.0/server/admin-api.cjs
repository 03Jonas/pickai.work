/**
 * JAI-work · 中台管理 API（给 JAI业务中台 console 用，全部需 admin token）
 * 路由（由 index.cjs 挂载，prefix /api/admin）：
 *   GET  /admin/tasks              任务总览（全量，含用户名/项目名/状态/预览/zip）
 *   GET  /admin/tasks/:id          单个任务详情（含 prd 摘要）
 *   POST /admin/tasks/:id/retry    失败任务重试（原 prd+answerJson 重跑，停旧启新）
 *   GET  /admin/users              用户列表
 *   POST /admin/users              中台代开账号 {username, password, nickname?, role?}
 *   POST /admin/users/:id/toggle   启用/停用 {status: active|disabled}
 *   GET  /admin/templates          模板库总览（scaffolds + 文案风格，只读）
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const build = require('./build-orchestrator.cjs');
const qb = require('./question-bank.cjs');
const kbMd = require('./kb-md.cjs'); // B13：知识库 md 解析（严格按制作规范，零依赖）
const c5 = require('../engines/c5-generate/src/index');
const llm = require('./llm.cjs');
const emailCode = require('./email-code.cjs');
const mailTpl = require('./mail-template.cjs');
const { buildVersionMap } = require('./version.cjs'); // 版本号列表补算（与打包命名同口径，见 server/version.cjs）
const artifacts = require('../engines/artifacts/index'); // v3 产出物注册表（中台勾选框数据源）

const SCAFFOLDS_ROOT = path.join(__dirname, '../scaffolds');
const UPLOADS_DIR = path.join(__dirname, 'data/uploads');

/** 中台菜单白名单（与 console 前端 menus.js 对齐） */
const CONSOLE_MENUS = ['stats', 'tasks', 'users', 'invites', 'accounts', 'models', 'words', 'templates', 'workflows', 'skills', 'knowledge', 'brand', 'mail'];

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

/** 菜单级权限守卫：admin 且（未配置权限 = 全部；或配置了且包含 menuKey） */
function requireMenu(req, menuKey) {
  const a = requireAdmin(req);
  if (!a.ok) return a;
  let perms = null;
  try { perms = a.user.menu_permissions ? JSON.parse(a.user.menu_permissions) : null; } catch { perms = null; }
  if (perms && Array.isArray(perms) && !perms.includes(menuKey)) {
    return { ok: false, status: 403, error: `当前账号没有「${menuKey}」菜单的访问权限` };
  }
  return a;
}

/** 任务总览：tasks 表 join sessions 表 → 用户名 + 项目名 */
function listTasks() {
  const entries = db.loadTasks().map((t) => ({
    t,
    session: t.sessionId ? db.loadSession(t.sessionId) : null,
  }));
  const versionOf = buildVersionMap(entries);
  return entries
    .map(({ t, session }) => {
      const username = session?.meta?.username || null;
      const nickname = session?.meta?.nickname || '（未登录）';
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: t.prd?.project?.type || null,
        // 版本号：同名同用户每跑一次任务 +0.1（历史任务按序号补算）
        version: t.version || versionOf.get(t.taskId) || null,
        status: t.status,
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
  // 版本号与列表同口径（详情是低频操作，直接复用列表的补算结果）
  const version = t.version || listTasks().find((x) => x.taskId === taskId)?.version || null;
  return {
    taskId: t.taskId,
    sessionId: t.sessionId,
    projectName: t.projectName || '未命名',
    projectType: t.prd?.project?.type || null,
    version,
    status: t.status,
    username: session?.meta?.username || null,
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

/** 失败任务重试：停旧任务 → 用原 prd+answerJson 重新 startBuild → 返回新 taskId */
async function retryTask(taskId) {
  const raw = db.loadTask(taskId) || build.getTask(taskId);
  if (!raw) return { ok: false, status: 404, error: '任务不存在' };
  const prd = raw.prd;
  const answerJson = raw.answerJson;
  if (!prd || !answerJson) return { ok: false, status: 400, error: '任务缺少 prd/answerJson，无法重试' };
  // 停掉可能还活着的旧沙箱
  if (raw.c3Result?.pidHandle) build.stopBuild(taskId);
  // 直接传 prd/answerJson 重跑（不依赖 session 是否还活着）
  // 归属用户随重试带过去（否则新任务 sessionUsername 为 null → 用户端「我的项目」看不到它，
  // 版本号也会被分到无归属分组里）。C-2：userId 一并带上，新任务才能通过归属校验。
  const origSession = raw.sessionId ? db.loadSession(raw.sessionId) : null;
  const owner = raw.sessionUsername || origSession?.meta?.username || null;
  const ownerId = raw.userId || origSession?.meta?.userId || null;
  const started = await build.startBuild({ prd, answerJson, sessionId: raw.sessionId, sessionUsername: owner, sessionUserId: ownerId });
  if (!started.ok) return { ok: false, status: 400, error: started.error };
  return { ok: true, taskId: started.taskId, status: started.status };
}

/** 模板库总览：scaffolds 目录结构 + C2/C3 支持的风格 */
function listTemplates() {
  const dirs = [];
  if (fs.existsSync(SCAFFOLDS_ROOT)) {
    for (const name of fs.readdirSync(SCAFFOLDS_ROOT)) {
      const dir = path.join(SCAFFOLDS_ROOT, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const pagesDir = path.join(dir, 'src/pages');
      const pages = fs.existsSync(pagesDir)
        ? fs.readdirSync(pagesDir).filter((f) => f.endsWith('.html'))
        : [];
      dirs.push({ key: name, pages });
    }
  }
  return dirs;
}

// ---- 账号管理（中台登录账号，role=admin）----

/** 中台账号列表 */
function listConsoleAccounts() {
  return db.listUsers().filter((u) => u.role === 'admin').map(db.publicUser);
}

/** 规范化菜单权限：仅保留白名单 key；空数组视为 null（全部权限） */
function normalizePermissions(input) {
  if (input == null) return null;
  if (!Array.isArray(input)) return null;
  const clean = [...new Set(input.map((s) => String(s).trim()).filter((s) => CONSOLE_MENUS.includes(s)))];
  if (clean.length === 0 || clean.length === CONSOLE_MENUS.length) return null;
  return JSON.stringify(clean);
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
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址（必填）' };
  if (db.findUserByUsername(username)) return { ok: false, status: 409, error: '用户名已存在' };
  if (db.findUserByEmail(email)) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  db.saveUser({
    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    username,
    email,
    password_hash: auth.hashPassword(password),
    nickname,
    role: 'admin',
    status: 'active',
    created_at: new Date().toISOString(),
    menu_permissions: normalizePermissions(body.permissions),
  });
  return { ok: true, user: db.publicUser(db.findUserByUsername(username)) };
}

/** 编辑中台账号 {nickname?, permissions?}（不改用户名/密码；密码走重置或自助修改） */
function updateConsoleAccount(id, body) {
  const target = db.findUserById(String(id));
  if (!target || target.role !== 'admin') return { ok: false, status: 404, error: '中台账号不存在' };
  const patch = { ...target };
  if (body.nickname !== undefined) {
    const nickname = String(body.nickname).trim();
    if (!nickname) return { ok: false, status: 400, error: '昵称不能为空' };
    patch.nickname = nickname;
  }
  if (body.permissions !== undefined) {
    patch.menu_permissions = normalizePermissions(body.permissions);
  }
  db.saveUser(patch);
  return { ok: true, user: db.publicUser(db.findUserById(String(id))) };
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
// ---- 邮件模板（可配置发信主题/正文，渲染套统一 HTML 壳）----
function listMailTemplates() { return { ok: true, templates: mailTpl.listMailTemplates() }; }
function saveMailTemplate(key, body) {
  const r = mailTpl.saveMailTemplate(String(key || ''), body);
  return r.ok ? { ok: true, templates: mailTpl.listMailTemplates() } : r;
}
function resetMailTemplate(key) {
  const r = mailTpl.resetMailTemplate(String(key || ''));
  return r.ok ? { ok: true, templates: mailTpl.listMailTemplates() } : r;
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
  if (!/^[a-z0-9_-]+\.(png|jpg|gif|webp|svg)$/i.test(String(file || ''))) return null;
  const fp = path.join(UPLOADS_DIR, file);
  if (fs.existsSync(fp)) return fp;
  const bg = path.join(__dirname, '..', 'bg', file);
  if (fs.existsSync(bg)) return bg;
  return null;
}

// ---- 菜单配置（调整中台菜单显示名与顺序）----

/** 读取菜单配置（登录用户即可读，前端构建生效菜单） */
function getMenuConfig() {
  return { ok: true, settings: db.loadMenuSettings() };
}

/** 保存菜单配置 {items: [{key, label, sort}]}，key 白名单校验；名称限 12 字 */
function saveMenuConfig(body) {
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
function modeMeta(mode) {
  const base = qb.APP_TYPES.find((t) => t.key === mode) || {};
  const ov = build.getWorkflowConfig(mode).meta || {};
  return {
    key: mode,
    name: ov.name || base.name || mode,
    type_name: ov.type_name || base.type_name || base.name || mode,
    desc: ov.desc || base.desc || '',
    overridden: Object.keys(ov).length > 0, // 是否被中台改过（与内置文案有差异）
  };
}

/** 模式列表：5 个工作模式全量（文案 + 生效配置 + 更新时间） */
/**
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
        config: build.getWorkflowConfig(m.mode),
        updatedAt: saved.get(m.mode)?.updatedAt || null,
      };
    }),
  };
}

/**
 * 新建自定义工作流（细分领域模式）：主流程固定 7 节点不变，差异靠「提示词 + Skill」。
 * 页面清单、出题队列、送 C2 的类型均继承 baseMode；默认挂 baseMode 的内置模板 Skill。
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
  const baseMode = build.isBuiltinMode(b.baseMode) ? b.baseMode : 'site';

  const cfg = build.normalizeWorkflowConfig(key, {
    v: build.CONFIG_VERSION,
    baseMode,
    sortOrder: build.nextSortOrder(),
    nodeSkills: { generate: [build.MODE_TEMPLATE_SKILL[baseMode]] }, // 默认继承基础模式的领域知识包
    meta: { name, type_name: name, desc: String(b.desc || '').trim().slice(0, 200) },
    // v3 配置面：新建时即可指定输入方式 / 产出物形态 / 节点提示词（AI 草稿直接带入；缺省由归一化兜底）
    input: b.input,
    outputs: b.outputs,
    nodePrompts: b.nodePrompts,
  });
  db.saveWorkflow(key, cfg);
  const s = db.listWorkflows().find((w) => w.type === key);
  return {
    ok: true, mode: key, builtin: false, baseMode,
    meta: modeMeta(key), config: build.getWorkflowConfig(key), updatedAt: s?.updatedAt || null,
  };
}

/** 删除工作流（**「继续迭代」为系统工作流不可删**；其余全部可删——含系统预置 5 个，删除后不复活，可重建/AI 生成）；**已锁定的须先解锁** */
function deleteMode(mode) {
  const m = String(mode || '');
  if (m === build.ITERATE_MODE) return { ok: false, status: 400, error: '「继续迭代」为系统工作流，不可删除' };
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
 * 改绑账号邮箱（账号管理）：**验证码发到新邮箱**验证归属后保存。
 * 步骤 1：POST /admin/users/:id/email/code {email} → 发码
 * 步骤 2：POST /admin/users/:id/email {email, code} → 校验 + 保存
 */
function requestEmailChange(targetUserId, rawEmail) {
  const target = db.findUserById(String(targetUserId || ''));
  if (!target) return { ok: false, status: 404, error: '用户不存在' };
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  const existing = db.findUserByEmail(email);
  if (existing && existing.id !== target.id) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  return emailCode.sendCode(email);
}

function confirmEmailChange(targetUserId, rawEmail, rawCode) {
  const target = db.findUserById(String(targetUserId || ''));
  if (!target) return { ok: false, status: 404, error: '用户不存在' };
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!emailCode.EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  const existing = db.findUserByEmail(email);
  if (existing && existing.id !== target.id) return { ok: false, status: 409, error: '该邮箱已被其他账号使用' };
  const vc = emailCode.verifyCode(email, rawCode);
  if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
  db.saveUser({ ...target, email });
  return { ok: true, user: db.publicUser(db.findUserById(target.id)) };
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
 *   · 'role' / 'user' → 需登录且匹配当前用户；未登录一律不下发
 * @param {object|null} user 当前登录用户（null = 未登录）
 */
/** 工作流对某用户是否可见（status + audience 口径，顶层与子级共用） */
function workflowVisible(cfg, user) {
  if (cfg.status !== 'active') return false; // 草稿 / 已禁用
  const a = cfg.audience || { scope: 'public' };
  if (a.scope === 'public') return true;
  if (!user) return false; // 需身份但未登录
  if (a.scope === 'role') return (a.roles || []).includes(user.role);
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
      };
    });
}

/** 产出物注册表（中台「工作流 → 产出物形态」勾选框数据源；deferred 的暂缓项不下发） */function listArtifacts() {
  return { ok: true, artifacts: artifacts.selectable().map((a) => ({ id: a.id, label: a.label, kind: a.kind })) };
}

/** 「AI 生成工作流」提示词：内联可选输入方式 / 产出物及适用场景 / 四节点职责（见设计文档 §7.7） */
function buildDraftPrompt(scene) {
  return [
    '你是 JAI-work 的业务中台助手。管理员会描述一个业务场景，请输出一份「工作流配置草稿」。',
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
    '',
    '## 场景描述',
    scene,
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"key":"小写字母开头的短标识","name":"工作流名称","desc":"一句话说明",',
    ' "input":{"kind":"qa|card|material","accept":[".xlsx"]},',
    ' "outputs":["xlsx"],',
    ' "nodePrompts":{"chat":"...","prd":"...","generate":"...","fix":"..."},',
    ' "suggestedSkills":[{"name":"知识包名","content":"markdown 内容"}]}',
  ].join('\n');
}

/**
 * AI 辅助生成工作流草稿（v3，见设计文档 §7.7）
 * · 走**平台兜底 Key**（不消耗用户 BYOK）
 * · 返回值**必须过 `normalizeWorkflowConfig`** —— AI 幻觉不会污染配置
 * · 草稿默认 `status='draft'`，管理员改完再发布
 * @param {string} scene 管理员的场景描述
 */
async function draftWorkflow(scene) {
  const text = String(scene || '').trim().slice(0, 2000);
  if (!text) return { ok: false, status: 400, error: '请先描述你想要的场景' };

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法生成草稿（请先在「模型管理」启用一个）' };

  let raw = '';
  try {
    raw = await caller(buildDraftPrompt(text), { maxTokens: 4096, temperature: 0.3, json: true, timeout: 90000 });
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
    baseMode: 'site',
    status: 'draft',
    input: o.input,
    outputs: o.outputs,
    nodePrompts: o.nodePrompts,
    meta: {
      name: String(o.name || '').trim().slice(0, 40) || '未命名工作流',
      desc: String(o.desc || '').trim().slice(0, 200),
    },
  });

  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])
    .filter((s) => s && typeof s.name === 'string' && typeof s.content === 'string')
    .slice(0, 3)
    .map((s) => ({ name: s.name.trim().slice(0, 40), content: s.content.slice(0, 20000) }));

  return {
    ok: true,
    model: caller.config?.model || '',
    draft: {
      key,
      name: cfg.meta.name,
      desc: cfg.meta.desc,
      input: cfg.input,
      outputs: cfg.outputs,
      nodePrompts: cfg.nodePrompts,
      suggestedSkills,
    },
  };
}

/** Skill 仓库 */
function listSkills() { return { ok: true, skills: db.listSkills() }; }
function saveSkill(body) { return db.saveSkill(body || {}); }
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
 * 工作流试跑（中台专用）：用平台兜底模型跑一次「站点生成」节点，即时验证提示词/skill 效果。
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
  return {
    ok: true,
    bases: db.listKnowledgeBases().map((kb) => ({
      ...kb,
      docCount: db.countKnowledgeDocs(kb.id),
      usage: usage[kb.id] || [],
    })),
  };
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
  requireAdmin, requireMenu, CONSOLE_MENUS, BRAND_KEYS, MAIL_KEYS, MAIL_PRESETS,
  listTasks, taskDetail, retryTask, listTemplates,
  listIndustryTemplates, saveIndustryTemplate, deleteIndustryTemplate,
  listConsoleAccounts, createConsoleAccount, updateConsoleAccount,
  workflowVisible,
  listKnowledge, saveKnowledgeBase, deleteKnowledgeBase, knowledgeUsage,
  listKnowledgeDocs, saveKnowledgeDoc, deleteKnowledgeDoc, importKnowledgeMd,
  getBrand, saveBrand, uploadBrandImage, readUpload,
  getMailConfig, saveMailConfig, testMail, listMailTemplates, saveMailTemplate, resetMailTemplate,
  getMenuConfig, saveMenuConfig,
  listModes, saveMode, createMode, deleteMode, moveMode, appTypesWithOverrides,
  setModeLocked, sendUnlockCode, verifyUnlockCredentials, requestEmailChange, confirmEmailChange,
  listSkills, saveSkill, deleteSkill,
  listArtifacts, draftWorkflow,
  testWorkflow,
};
