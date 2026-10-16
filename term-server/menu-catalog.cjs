/**
 * 菜单能力目录 · 终端侧权威源（2026-10-14 按用户定稿的权限模型重构）
 *
 * ⭐ 权限模型（用户 2026-10-14 定稿）：
 *   1) **菜单权限 = 整个菜单开 / 关** —— 不再细分 查看 / 新增 / 编辑 / 删除
 *   2) **数量上限 4 类** —— 用户账号 / 邀请码 / 工作流 / 中台账号（0 = 无限）
 *   3) **单功能按钮权限仅 3 个** —— 工作流的「AI 优化工作流」；
 *      中台账号页的「调整中台菜单」与「工单设置」
 *
 * ⚠️ 必须与 v1.0 `server/admin-api.cjs` 的 `CONSOLE_MENUS` 白名单保持一致：
 *    终端只能在实例真正支持的清单内配置，否则下发后中台会出现点不开的空白入口。
 *    `minVersion` = 支持该菜单所需的最低实例版本（当前实例版本尚未分版，统一 >= v1.0）。
 *
 * ⚠️ 单功能按钮的 `key` 需与 v1.0 侧守卫（`server/perms.cjs` 的 FEATURE_GUARDS）对齐，
 *    否则终端勾了、后端却没守卫（等于配了不生效）。
 */

/** 15 个菜单（与 v1.0 CONSOLE_MENUS 一一对应）；group 仅用于终端勾选界面分组 */
const MENU_CATALOG = [
  // ---- 运营管理 ----
  { key: 'stats', label: '工作台', group: '运营管理', minVersion: '1.0.0' },
  { key: 'tasks', label: '任务总览', group: '运营管理', minVersion: '1.0.0' },
  { key: 'users', label: '用户管理', group: '运营管理', minVersion: '1.0.0' },
  { key: 'tickets', label: '工单管理', group: '运营管理', minVersion: '1.0.0' },
  { key: 'announcements', label: '公告管理', group: '运营管理', minVersion: '1.0.0' },
  { key: 'invites', label: '邀请码', group: '运营管理', minVersion: '1.0.0' },
  { key: 'models', label: '模型管理', group: '运营管理', minVersion: '1.0.0' },
  { key: 'words', label: '敏感词库', group: '运营管理', minVersion: '1.0.0' },
  { key: 'workflows', label: '工作流', group: '运营管理', minVersion: '1.0.0' },
  { key: 'aiTest', label: '工作流指令化', group: '运营管理', minVersion: '1.0.0' },
  { key: 'skills', label: 'Skill 仓库', group: '运营管理', minVersion: '1.0.0' },
  { key: 'knowledge', label: '知识库', group: '运营管理', minVersion: '1.0.0' },
  // ---- 系统管理 ----
  { key: 'accounts', label: '中台账号管理', group: '系统管理', minVersion: '1.0.0' },
  { key: 'mail', label: '邮件服务', group: '系统管理', minVersion: '1.0.0' },
  { key: 'brand', label: '品牌管理', group: '系统管理', minVersion: '1.0.0' },
];

/**
 * 单功能按钮权限（**只有这 3 个**；其余菜单配不出来 = 中台没有这按钮）
 * 语义：勾选 = 该按钮在实例中台显示且接口可用；不勾 = 按钮隐藏 + 后端拦截。
 */
const MENU_FEATURES = {
  workflows: [
    { key: 'optimize', label: 'AI 优化工作流' },
    // V2.2 · 内容分发：把工作流（含引用的 Skill / 知识库）上传到终端
    // ⚠️ 必须与实例侧 `server/perms.cjs` 的 FEATURE_GUARDS 同步（key 一致）
    { key: 'uploadToTerminal', label: '上传到终端' },
  ],
  accounts: [
    { key: 'menu', label: '调整中台菜单' },
    { key: 'ticketSettings', label: '工单设置' },
  ],
  // 品牌管理：控制「品牌管理」页各板块的显示 / 隐藏（2026-10-14）
  brand: [
    { key: 'console', label: '中台端（业务管理后台）' },
    { key: 'app', label: '用户端' },
    { key: 'legal', label: '协议与政策' },
  ],
  // 邮件服务：控制「邮件品牌样式」与「邮件模板」两个区块的显示 / 隐藏（2026-10-14）
  mail: [
    { key: 'style', label: '邮件品牌样式' },
    { key: 'templates', label: '邮件模板' },
  ],
};

/**
 * 数量上限（配额）定义 —— 4 类，各自挂在对应菜单下。
 * `default` = 新建套餐时的出厂默认值（0 = 无限）。
 * 说明：工作流默认 100（用户口径「默认 100，最大无限」）；其余默认无限。
 */
const QUOTA_DEFS = [
  { key: 'maxUsers', label: '用户账号数量', menu: 'users', dft: 0, hint: '用户端账号总数上限（含自助注册）' },
  { key: 'maxInvites', label: '邀请码数量', menu: 'invites', dft: 0, hint: '邀请码发放总数上限' },
  { key: 'maxWorkflows', label: '工作流数量', menu: 'workflows', dft: 100, hint: '工作流条数上限' },
  { key: 'maxConsoleAccounts', label: '中台账号数量', menu: 'accounts', dft: 0, hint: '中台登录账号数上限' },
];

const MENU_KEYS = MENU_CATALOG.map((m) => m.key);
const MENU_MAP = new Map(MENU_CATALOG.map((m) => [m.key, m]));

/** 该菜单可配的单功能 key（无 → 空数组） */
function featureKeysOf(menuKey) {
  return (MENU_FEATURES[menuKey] || []).map((f) => f.key);
}

/** 单功能中文名（错误提示用） */
function featureLabel(menuKey, featureKey) {
  const f = (MENU_FEATURES[menuKey] || []).find((x) => x.key === featureKey);
  return f ? f.label : String(featureKey);
}

/** 出厂默认配额（新建套餐表单用） */
function quotaDefaults() {
  return Object.fromEntries(QUOTA_DEFS.map((q) => [q.key, q.dft]));
}

/**
 * 规范化一份菜单配置：丢未知菜单、丢该菜单不存在的单功能、去重，按目录顺序输出。
 * 入参形状：[{ key: 'tasks', features: ['optimize'] }, ...]
 * 返回：同上（只含合法项）
 */
function normalizeMenus(input) {
  const list = Array.isArray(input) ? input : [];
  const want = new Map();
  for (const it of list) {
    if (!it || !MENU_MAP.has(String(it.key))) continue;      // 不认识的菜单项直接忽略
    const allowed = new Set(featureKeysOf(it.key));
    const feats = (Array.isArray(it.features) ? it.features : [])
      .map(String)
      .filter((f) => allowed.has(f));
    want.set(String(it.key), [...new Set(feats)]);
  }
  return MENU_CATALOG
    .filter((m) => want.has(m.key))
    .map((m) => ({ key: m.key, features: want.get(m.key) }));
}

/** 校验：至少一个菜单（单功能可一个都不勾） */
function validateMenus(menus) {
  if (!Array.isArray(menus) || menus.length === 0) return { ok: false, error: '请至少勾选一个菜单' };
  for (const m of menus) {
    if (!MENU_MAP.has(m.key)) return { ok: false, error: `不认识的菜单：${m.key}` };
  }
  return { ok: true };
}

module.exports = {
  MENU_CATALOG, MENU_FEATURES, QUOTA_DEFS, MENU_KEYS, MENU_MAP,
  featureKeysOf, featureLabel, quotaDefaults, normalizeMenus, validateMenus,
};
