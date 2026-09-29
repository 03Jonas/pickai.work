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

const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const build = require('./build-orchestrator.cjs');

const SCAFFOLDS_ROOT = path.join(__dirname, '../scaffolds');
const UPLOADS_DIR = path.join(__dirname, 'data/uploads');

/** 中台菜单白名单（与 console 前端 menus.js 对齐） */
const CONSOLE_MENUS = ['stats', 'tasks', 'users', 'invites', 'accounts', 'models', 'words', 'templates', 'workflows', 'brand'];

/** 品牌配置 key 白名单 */
const BRAND_KEYS = [
  'console_page_title', 'console_browser_title', 'console_slogan', 'console_logo', 'console_login_bg',
  'app_page_title', 'app_browser_title', 'app_slogan', 'app_logo', 'app_login_bg', 'app_default_bg', 'app_default_bg_opacity',
  'footer_copyright', 'footer_icp', // 登录页底部版权信息 + 备案号（中台/用户端共用一对）
  'user_agreement', 'privacy_policy', // 注册协议：用户端注册勾选《用户协议》《个人信息保护政策》正文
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
  const tasks = db.loadTasks();
  return tasks
    .map((t) => {
      const session = t.sessionId ? db.loadSession(t.sessionId) : null;
      const username = session?.meta?.username || null;
      const nickname = session?.meta?.nickname || '（未登录）';
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: t.prd?.project?.type || null,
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
  return {
    taskId: t.taskId,
    sessionId: t.sessionId,
    projectName: t.projectName || '未命名',
    projectType: t.prd?.project?.type || null,
    status: t.status,
    username: session?.meta?.username || null,
    nickname: session?.meta?.nickname || null,
    createdAt: t.startedAt || t.createdAt,
    finishedAt: t.finishedAt,
    previewUrl: t.previewUrl,
    packagePath: t.packagePath,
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
  const started = await build.startBuild({ prd, answerJson, sessionId: raw.sessionId });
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
  if (!username || !/^[\w\u4e00-\u9fa5-]{2,24}$/.test(username)) {
    return { ok: false, status: 400, error: '用户名必填（2-24 位中文/字母/数字/下划线/连字符）' };
  }
  const strong = auth.checkPasswordStrength(password);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (db.findUserByUsername(username)) return { ok: false, status: 409, error: '用户名已存在' };
  db.saveUser({
    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    username,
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
  const m = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { ok: false, status: 400, error: '仅支持 png / jpg / gif / webp / svg 图片的 base64 上传' };
  const ext = m[1] === 'svg+xml' ? 'svg' : (m[1] === 'jpeg' ? 'jpg' : m[1]);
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

// ---- 工作流（固定管线 × 类型级参数配置，保存即生效）----

/** 工作流列表：5 类型全量返回（无存档的给内置默认）+ 上次更新时间 */
function listWorkflows() {
  const saved = new Map(db.listWorkflows().map((w) => [w.type, w]));
  return {
    ok: true,
    workflows: build.WORKFLOW_TYPES.map((type) => {
      const s = saved.get(type);
      return { type, config: build.getWorkflowConfig(type), updatedAt: s?.updatedAt || null };
    }),
  };
}

/** 保存某类型工作流配置 {config}：规范化后落库，返回合并默认后的生效配置 */
function saveWorkflow(type, body) {
  const t = String(type || '');
  if (!build.WORKFLOW_TYPES.includes(t)) return { ok: false, status: 400, error: `未知工作流类型: ${t}` };
  const cfg = build.normalizeWorkflowConfig(t, body && body.config);
  db.saveWorkflow(t, cfg);
  const s = db.listWorkflows().find((w) => w.type === t);
  return { ok: true, type: t, config: build.getWorkflowConfig(t), updatedAt: s?.updatedAt || null };
}

module.exports = {
  requireAdmin, requireMenu, CONSOLE_MENUS, BRAND_KEYS,
  listTasks, taskDetail, retryTask, listTemplates,
  listConsoleAccounts, createConsoleAccount, updateConsoleAccount,
  getBrand, saveBrand, uploadBrandImage, readUpload,
  getMenuConfig, saveMenuConfig,
  listWorkflows, saveWorkflow,
};
