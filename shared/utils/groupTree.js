/**
 * 分组树工具 · 公共层
 *
 * 收编前中台/终端各页各写一份「分组摊平 + 侧栏项构造」：
 *   · 摊平（父在前、子缩进、同层按 sort + created_at）：中台 4 处（用户页 / 工作流编辑器 / 批量建 / 邀请码）
 *   · 侧栏项（虚拟「全部」+ 组 + 虚拟「未分组」）：中台 5 处 + 终端 2 处
 * 同一套逻辑抄 11 份，改排序规则要改 11 个文件。
 *
 * 用法：
 *   const sorted = flattenGroups(groups);        // → [{ ...g, depth }]
 *   const items  = toSidebarItems({ allId: 'all', allName: t('ugroup_all'), allCount: total, groups: sorted });
 */

/**
 * 把分组列表摊平成「父在前、子缩进」的一维数组。
 *
 * @param {Array} groups          分组行（字段 parent_id / sort / created_at）
 * @param {object} [opts]
 * @param {boolean} [opts.sorted=true] 同层是否按 sort → created_at 排序
 * @returns {Array<object>} 每项附带 depth（根=0）
 */
export function flattenGroups(groups = [], { sorted = true } = {}) {
  const list = Array.isArray(groups) ? groups : [];
  const childrenOf = (pid) => {
    const kids = list.filter((g) => (g.parent_id || '') === (pid || ''));
    if (!sorted) return kids;
    return kids.sort((a, b) => (a.sort - b.sort)
      || String(a.created_at).localeCompare(String(b.created_at)));
  };
  const out = [];
  const walk = (pid, depth) => {
    for (const g of childrenOf(pid)) {
      out.push({ ...g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** 兼容旧名（部分调用点历史上就叫 sortGroupsTree） */
export const sortGroupsTree = flattenGroups;

/**
 * 构造左栏分组项：虚拟「全部」+ 分组（可带层级）+ 额外的虚拟项（如「未分组」）。
 *
 * ⚠️ 虚拟项必须带 `virtual: true` —— 否则侧栏会渲染出编辑/删除按钮（它们不可改不可删）。
 *
 * @param {object} o
 * @param {string}  o.allId      「全部」项 id
 * @param {string}  o.allName    「全部」项显示名
 * @param {number}  o.allCount   「全部」项计数
 * @param {Array}   [o.groups]   分组（通常是 flattenGroups 的结果）
 * @param {Array}   [o.extra]    追加的虚拟项（如「未分组」）
 */
export function toSidebarItems({
  allId = 'all',
  allName = '',
  allCount = 0,
  groups = [],
  extra = [],
} = {}) {
  const items = [{ id: allId, name: allName, count: allCount, virtual: true, depth: 0 }];
  for (const g of groups) {
    const it = { ...g, id: g.id, name: g.name, depth: g.depth || 0 };
    if (g.count !== undefined) it.count = g.count;
    items.push(it);
  }
  for (const e of extra) items.push({ depth: 0, ...e });
  return items;
}
