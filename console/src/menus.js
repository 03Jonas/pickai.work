/**
 * pickai.work 业务中台 · 菜单定义（唯一权威源）
 * MENUS = 默认定义（key/label/group）；menu_settings（可配置）覆盖显示名与顺序。
 *
 * 显示名优先级：menu_settings 自定义名 > i18n `menu_<key>` > 本文件 label（中文兜底）。
 * 即 label 是「取不到 i18n 时的最后兜底」——改默认名必须同时改 i18n 三语，
 * 否则中文界面显示了新名、其他语言仍是旧的。
 *
 * App.jsx 侧栏渲染 / AccountsPage 权限勾选树 共用；与 server/admin-api.cjs CONSOLE_MENUS 白名单对齐
 * （白名单只做成员校验，顺序无关；此处数组顺序 = 默认展示顺序）。
 */
export const MENUS = [
  { key: 'stats', label: '工作台', group: '运营管理' },
  { key: 'tasks', label: '任务总览', group: '运营管理' },
  { key: 'users', label: '用户管理', group: '运营管理' },
  { key: 'tickets', label: '工单管理', group: '运营管理' },   // 用户端「意见反馈」的受理台
  { key: 'announcements', label: '公告管理', group: '运营管理' }, // 中台发公告 → 用户端消息中心（富文本/定向/撤回）
  { key: 'invites', label: '邀请码', group: '运营管理' },
  { key: 'models', label: '模型管理', group: '运营管理' },
  { key: 'words', label: '敏感词库', group: '运营管理' },
  { key: 'workflows', label: '工作流', group: '运营管理' },
  { key: 'aiTest', label: '工作流指令化', group: '运营管理' },  // AI 测试通道：以「AI 测试组」真实账号身份跑用户端完整流程（2026-10-10 由「测试工作流」改名）
  { key: 'skills', label: 'Skill 仓库', group: '运营管理' },
  { key: 'knowledge', label: '知识库', group: '运营管理' },   // B13：紧跟 Skill 仓库（业务资料集，工作流可挂载）
  { key: 'accounts', label: '中台账号管理', group: '系统管理' },
  { key: 'mail', label: '邮件服务', group: '系统管理' },
  { key: 'brand', label: '品牌管理', group: '系统管理' },
  // 注（2026-10-02 移除）：'templates' 模板库 —— 随脚手架机制移除
];

/**
 * 根据菜单配置（{key: {label, sort}}）构建生效菜单：
 * 显示名用配置值（未配置用默认名），顺序按 sort 升序（未配置的保持默认序，排有配置的之后）。
 * @param settings menu_settings
 * @param t 可选 i18n 取词函数；传入则「默认名」随当前语言切换（配置过自定义名的项不受影响）
 */
export function buildMenus(settings, t) {
  const s = settings || {};
  const tr = typeof t === 'function' ? t : null;
  return MENUS
    .map((m, i) => {
      const conf = s[m.key];
      const custom = (conf?.label || '').trim();
      const i18nKey = `menu_${m.key}`;
      const i18nLabel = tr ? tr(i18nKey) : '';
      const defLabel = (i18nLabel && i18nLabel !== i18nKey ? i18nLabel : '') || m.label;
      const hasSort = conf && Number.isFinite(Number(conf.sort)) && Number(conf.sort) > 0;
      return { ...m, label: custom || defLabel, customLabel: !!custom, _sort: hasSort ? Number(conf.sort) : 100 + i };
    })
    .sort((a, b) => a._sort - b._sort)
    .map(({ _sort, ...m }) => m);
}

/** 按权限过滤可见菜单：permissions 为 null/undefined = 全部可见 */
export function visibleMenus(list, permissions) {
  if (!permissions || !Array.isArray(permissions)) return list;
  return list.filter((m) => permissions.includes(m.key));
}
