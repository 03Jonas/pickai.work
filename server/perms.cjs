/**
 * pickai.work v1.0 · 实例侧「套餐权限与配额」（2026-10-14 按用户定稿口径）
 *
 * 数据来源：终端心跳下发的套餐配置（由 agent.cjs 写入 kv）
 *   terminal:menu_keys      → ['stats','tasks',...]（**启用的菜单**：整体开关）
 *   terminal:menu_features  → { workflows:['optimize'], accounts:['menu','ticketSettings'] }（**单功能按钮**）
 *   terminal:quotas         → { maxUsers, maxInvites, maxWorkflows, maxConsoleAccounts }（0 = 不限）
 *   terminal:package_id     → 当前套餐 id（仅展示）
 *
 * 权限模型（三档，逐层更细）：
 *   ① 菜单开 / 关 —— 整个菜单可见可用（不细分增删改查）
 *   ② 单功能按钮 —— 仅 3 个：工作流「AI 优化工作流」、中台账号页「调整中台菜单」「工单设置」
 *   ③ 数量上限 —— 用户账号 / 邀请码 / 工作流 / 中台账号
 *
 * ⭐ 核心原则（与 M3「未接终端 = 行为零变化」一致）：
 *   **没接终端 / 没挂套餐 → 一律放行、配额不限**；独立部署的实例行为完全不变。
 */

const db = require('./db.cjs');
const logger = require('./logger.cjs');

const K_MENUS = 'terminal:menu_keys';
const K_FEATURES = 'terminal:menu_features';
const K_QUOTAS = 'terminal:quotas';
const K_PKG = 'terminal:package_id';
const K_PKG_NAME = 'terminal:package_name';

/** 四类配额：种类 → 下发字段名 + 中文名 + 现有计数（计数走 db 语义函数） */
const QUOTA_KINDS = {
  users: { field: 'maxUsers', label: '用户账号', count: () => db.listEndUsers().length },
  invites: { field: 'maxInvites', label: '邀请码', count: () => db.listInvites().length },
  workflows: { field: 'maxWorkflows', label: '工作流', count: () => db.listWorkflows().length },
  consoleAccounts: { field: 'maxConsoleAccounts', label: '中台账号', count: () => db.listConsoleAccounts().length },
};

/**
 * 单功能按钮守卫（key 必须与终端 menu-catalog.cjs 的 MENU_FEATURES 对齐）
 * 只在**写请求**上判 —— 读取类接口（如 GET /admin/menus 供前端渲染侧栏名称）不受影响。
 *
 * ⚠️ 另有 5 个「**仅显示层**」单功能（2026-10-14 新增）：
 *   brand: console / brand: app / brand: legal（品牌管理页的三个板块）、
 *   mail: style（邮件品牌样式）、mail: templates（邮件模板）。
 *   它们控制的是**同一页面内的板块显隐**，数据都走**同一个保存接口**（POST /admin/brand、
 *   POST /admin/mail），无法按板块区分写请求 → **刻意不进本表**（进了会误拦整个保存）。
 *   前端由 console/src/perm.jsx 的 `<PermFeature>` 控制渲染；未挂套餐一律放行。
 */
const FEATURE_GUARDS = [
  { path: '/admin/workflows/optimize', methods: ['POST'], menu: 'workflows', feature: 'optimize', label: 'AI 优化工作流' },
  // V2.2 · 内容分发：工作流上传到终端（套餐「工作流」菜单下的单功能位）
  { path: '/admin/workflows/upload-to-terminal', methods: ['POST'], menu: 'workflows', feature: 'uploadToTerminal', label: '上传到终端' },
  { path: '/admin/menus', methods: ['POST'], menu: 'accounts', feature: 'menu', label: '调整中台菜单' },
  { path: '/admin/tickets/settings', methods: ['POST'], menu: 'accounts', feature: 'ticketSettings', label: '工单设置' },
];

/** 写接口 → 菜单 key（按路径前两段匹配，无前缀歧义） */
const PATH_MENU = {
  'admin/tasks': 'tasks',
  'admin/users': 'users',
  'admin/user-groups': 'users',
  'admin/tickets': 'tickets',
  'admin/announcements': 'announcements',
  'admin/invites': 'invites',
  'admin/models': 'models',
  'admin/words': 'words',
  'admin/word-groups': 'words',
  'admin/workflows': 'workflows',
  'admin/workflow': 'workflows',
  'admin/workflow-groups': 'workflows',
  'admin/modes': 'workflows',
  'admin/industry-templates': 'workflows',
  'admin/ai-runs': 'aiTest',
  'admin/skills': 'skills',
  'admin/skill-groups': 'skills', // Skill 分组（2026-10-15）
  'admin/knowledge': 'knowledge',
  'admin/console-accounts': 'accounts',
  'admin/menus': 'accounts',
  'admin/mail': 'mail',
  'admin/brand': 'brand',
};

// ---------------------------------------------------------------------------
// 读取下发配置
// ---------------------------------------------------------------------------

function parseJson(v, dft) {
  try {
    const o = JSON.parse(v);
    return o && typeof o === 'object' ? o : dft;
  } catch { return dft; }
}

/** 是否已由套餐接管（终端挂了套餐） */
function managed() { return !!db.kvGet(K_MENUS); }

function packageId() { return db.kvGet(K_PKG) || null; }

/** 套餐名称（终端下发；中台右上角账号标签显示「当前实例的套餐」用） */
function packageName() { return db.kvGet(K_PKG_NAME) || null; }

/** 启用的菜单；未挂套餐 → null（不限制） */
function enabledMenus() {
  const raw = db.kvGet(K_MENUS);
  if (!raw) return null;
  const a = parseJson(raw, []);
  return Array.isArray(a) ? a.map(String) : [];
}

/** 单功能表；未挂套餐 → {} */
function featuresTable() { return parseJson(db.kvGet(K_FEATURES), {}) || {}; }

/** 某菜单是否启用（未挂套餐一律 true） */
function menuEnabled(menuKey) {
  const list = enabledMenus();
  if (list === null) return true;
  return list.includes(String(menuKey));
}

/** 某单功能是否启用（未挂套餐一律 true；菜单未启用也视为 false） */
function featureEnabled(menuKey, featureKey) {
  if (!managed()) return true;
  if (!menuEnabled(menuKey)) return false;
  const arr = featuresTable()[String(menuKey)];
  return Array.isArray(arr) && arr.map(String).includes(String(featureKey));
}

const menuOfPath = (p) => PATH_MENU[String(p).split('/').filter(Boolean).slice(0, 2).join('/')] || null;

// ---------------------------------------------------------------------------
// 守卫
// ---------------------------------------------------------------------------

function deny(res, error, code) {
  logger.warn('套餐权限拦截', { code, error });
  res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error, code }));
  return false;
}

/** 菜单级守卫 */
function requireMenu(req, res, menuKey) {
  if (menuEnabled(menuKey)) return true;
  return deny(res, `当前套餐未开通「${menuKey}」菜单，请联系平台管理员调整套餐`, 'MENU_FORBIDDEN');
}

/** 单功能按钮守卫 */
function requireFeature(req, res, guard) {
  if (featureEnabled(guard.menu, guard.feature)) return true;
  return deny(res, `当前套餐未开通「${guard.label}」功能，请联系平台管理员调整套餐`, 'FEATURE_FORBIDDEN');
}

/**
 * 统一的写接口守卫（在请求分发的早期调用，早于各业务分支）：
 *   ① 单功能（更细，先判）→ ② 菜单级
 * 未挂套餐 → 一律放行；未登记路径 → 不拦（保持既有行为，绝不误伤）。
 */
function guardWrite(req, res, p) {
  if (!managed()) return true;

  const g = FEATURE_GUARDS.find((x) => x.path === p && x.methods.includes(req.method));
  if (g) return requireFeature(req, res, g);

  const menu = menuOfPath(p);
  if (!menu) return true;
  return requireMenu(req, res, menu);
}

// ---------------------------------------------------------------------------
// 配额
// ---------------------------------------------------------------------------

function quotas() { return parseJson(db.kvGet(K_QUOTAS), {}) || {}; }

/** 某类配额的上限；0 / 缺失 = 不限 */
function limitOf(kind) {
  const k = QUOTA_KINDS[kind];
  if (!k) return 0;
  return Number(quotas()[k.field]) || 0;
}

/** 当前用量 */
function usageOf(kind) {
  const k = QUOTA_KINDS[kind];
  if (!k) return 0;
  try { return k.count(); } catch { return 0; }
}

/** 配额概览（给中台界面展示） */
function summary() {
  return Object.keys(QUOTA_KINDS).map((kind) => ({
    kind,
    label: QUOTA_KINDS[kind].label,
    limit: limitOf(kind),
    usage: usageOf(kind),
  }));
}

/**
 * 新增前的配额检查（只拦「新增」，不追溯已有数据）。
 * @returns {{ok:true}|{ok:false,error:string,code:string}}
 */
function checkQuota(kind) {
  const k = QUOTA_KINDS[kind];
  if (!k) return { ok: true };
  const limit = limitOf(kind);
  if (limit <= 0) return { ok: true };          // 不限
  const cur = usageOf(kind);
  if (cur < limit) return { ok: true };
  return {
    ok: false,
    code: 'QUOTA_EXCEEDED',
    error: `已达当前套餐上限：${k.label}最多 ${limit} 个（现有 ${cur} 个）。请先清理，或联系平台管理员升级套餐。`,
  };
}

/** 守卫式配额检查：超限 → 写 403 并返回 false */
function requireQuota(res, kind) {
  const r = checkQuota(kind);
  if (r.ok) return true;
  return deny(res, r.error, r.code);
}

/** 当前生效的套餐摘要（给中台界面） */
function status() {
  return {
    managed: managed(),
    packageId: packageId(),
    packageName: packageName(),
    menus: enabledMenus(),
    features: featuresTable(),
    quotas: quotas(),
    usage: summary(),
  };
}

module.exports = {
  K_MENUS, K_FEATURES, K_QUOTAS, K_PKG, QUOTA_KINDS, FEATURE_GUARDS, PATH_MENU,
  managed, packageId, packageName, enabledMenus, featuresTable, menuEnabled, featureEnabled,
  menuOfPath, requireMenu, requireFeature, guardWrite,
  quotas, limitOf, usageOf, checkQuota, requireQuota, summary, status,
};
