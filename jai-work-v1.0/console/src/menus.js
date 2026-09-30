/**
 * JAI-work 业务中台 · 菜单定义（唯一权威源）
 * MENUS = 默认定义（key/label/group）；menu_settings（可配置）覆盖显示名与顺序。
 * App.jsx 侧栏渲染 / AccountsPage 权限勾选树 共用；与 server/admin-api.cjs CONSOLE_MENUS 白名单对齐。
 */
export const MENUS = [
  { key: 'stats', label: '用量统计', group: '运营管理' },
  { key: 'tasks', label: '任务总览', group: '运营管理' },
  { key: 'users', label: '用户管理', group: '运营管理' },
  { key: 'invites', label: '邀请码', group: '运营管理' },
  { key: 'models', label: '模型管理', group: '运营管理' },
  { key: 'words', label: '敏感词库', group: '运营管理' },
  { key: 'templates', label: '模板库', group: '运营管理' },
  { key: 'workflows', label: '工作流', group: '运营管理' },
  { key: 'skills', label: 'Skill 仓库', group: '运营管理' },
  { key: 'accounts', label: '账号管理', group: '系统管理' },
  { key: 'brand', label: '品牌管理', group: '系统管理' },
  { key: 'mail', label: '邮件服务', group: '系统管理' },
];

/**
 * 根据菜单配置（{key: {label, sort}}）构建生效菜单：
 * 显示名用配置值（未配置用默认名），顺序按 sort 升序（未配置的保持默认序，排有配置的之后）。
 */
export function buildMenus(settings) {
  const s = settings || {};
  return MENUS
    .map((m, i) => {
      const conf = s[m.key];
      const custom = (conf?.label || '').trim();
      const hasSort = conf && Number.isFinite(Number(conf.sort)) && Number(conf.sort) > 0;
      return { ...m, label: custom || m.label, customLabel: !!custom, _sort: hasSort ? Number(conf.sort) : 100 + i };
    })
    .sort((a, b) => a._sort - b._sort)
    .map(({ _sort, ...m }) => m);
}

/** 按权限过滤可见菜单：permissions 为 null/undefined = 全部可见 */
export function visibleMenus(list, permissions) {
  if (!permissions || !Array.isArray(permissions)) return list;
  return list.filter((m) => permissions.includes(m.key));
}
