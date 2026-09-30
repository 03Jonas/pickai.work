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
const qb = require('./question-bank.cjs');
const c5 = require('../engines/c5-generate/src/index');
const llm = require('./llm.cjs');

const SCAFFOLDS_ROOT = path.join(__dirname, '../scaffolds');
const UPLOADS_DIR = path.join(__dirname, 'data/uploads');

/** 中台菜单白名单（与 console 前端 menus.js 对齐） */
const CONSOLE_MENUS = ['stats', 'tasks', 'users', 'invites', 'accounts', 'models', 'words', 'templates', 'workflows', 'skills', 'brand'];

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
    examples: ov.examples || base.examples || '',
    emoji: ov.emoji || base.emoji || '🧩',
    overridden: Object.keys(ov).length > 0, // 是否被中台改过（与内置文案有差异）
  };
}

/** 模式列表：5 个工作模式全量（文案 + 生效配置 + 更新时间） */
function listModes() {
  const saved = new Map(db.listWorkflows().map((w) => [w.type, w]));
  return {
    ok: true,
    modes: build.WORKFLOW_MODES.map((mode) => ({
      mode,
      meta: modeMeta(mode),
      config: build.getWorkflowConfig(mode),
      updatedAt: saved.get(mode)?.updatedAt || null,
    })),
  };
}

/** 保存模式配置 {meta?, config?}：与现有存档合并 → 规范化（非法值回退默认）→ 落库 */
function saveMode(mode, body) {
  const m = String(mode || '');
  if (!build.WORKFLOW_MODES.includes(m)) return { ok: false, status: 400, error: `未知工作模式: ${m}` };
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

/** 用户端卡片文案（GET /api/meta 下发用）：内置文案 + 中台覆盖 */
function appTypesWithOverrides() {
  return qb.APP_TYPES.map((base) => {
    const ov = build.getWorkflowConfig(base.key).meta || {};
    return {
      key: base.key,
      name: ov.name || base.name,
      type_name: ov.type_name || base.type_name,
      desc: ov.desc || base.desc,
      examples: ov.examples || base.examples,
      emoji: ov.emoji || base.emoji,
    };
  });
}

/** Skill 仓库 */
function listSkills() { return { ok: true, skills: db.listSkills() }; }
function saveSkill(body) { return db.saveSkill(body || {}); }
function deleteSkill(id) {
  if (!id) return { ok: false, status: 400, error: '缺少 id' };
  db.deleteSkill(id);
  return { ok: true };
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
  if (!build.WORKFLOW_MODES.includes(m)) return { ok: false, status: 400, error: `未知工作模式: ${m}` };
  const wf = build.getWorkflowConfig(m);
  if (wf.generator === 'template') {
    return { ok: false, status: 400, error: '该模式配置为「仅用成熟模板」，不调用 LLM。请先把生成方式改为「智能生成」再试跑' };
  }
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

module.exports = {
  requireAdmin, requireMenu, CONSOLE_MENUS, BRAND_KEYS,
  listTasks, taskDetail, retryTask, listTemplates,
  listConsoleAccounts, createConsoleAccount, updateConsoleAccount,
  getBrand, saveBrand, uploadBrandImage, readUpload,
  getMenuConfig, saveMenuConfig,
  listModes, saveMode, appTypesWithOverrides,
  listSkills, saveSkill, deleteSkill,
  testWorkflow,
};
