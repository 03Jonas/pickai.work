/**
 * JAI-work 业务中台 · 菜单定义（唯一权威源）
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
  { key: 'accounts', label: '账号管理', group: '系统管理' },
  { key: 'brand', label: '品牌管理', group: '系统管理' },
];

/** 按权限过滤可见菜单：permissions 为 null/undefined = 全部可见 */
export function visibleMenus(permissions) {
  if (!permissions || !Array.isArray(permissions)) return MENUS;
  return MENUS.filter((m) => permissions.includes(m.key));
}
