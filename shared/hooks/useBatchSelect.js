/**
 * 批量多选 · 公共 hook
 *
 * 收编前 8 个列表页各写一份「勾选 + 全选 + 退出多选」样板（两份实现、两种存储）：
 *   · Map 版（中台工作流 / Skill / 知识库 / 用户、终端实例）：存 id → 行对象
 *   · Set 版（中台文档 / AI 测试、终端内容库）：只存 id
 * 同一套逻辑抄 8 份，且「全选」语义还各不相同（有的按当前页、有的按全部行）。
 *
 * 本 hook 统一为 **Set<id>**：
 *   · sel.size           —— 已选数量
 *   · [...sel]           —— 已选 id 数组（可直接喂批量接口）
 *   · selectedRows(rows) —— 从行集合里挑出已选行（替代 Map 版取行对象）
 *
 * @param {object}   [opts]
 * @param {(row:any)=>string} [opts.getId]  取行 id（默认 row.id；传对象时用 getId，传原始 id 时原样用）
 *
 * 用法：
 *   const { sel, toggleRow, toggleAll, allChecked, someChecked, clear, selectedRows } = useBatchSelect();
 *   <Checkbox checked={allChecked(rows)} onChange={() => toggleAll(rows)} />
 */
import { useCallback, useRef, useState } from 'react';

export default function useBatchSelect({ getId } = {}) {
  const [sel, setSel] = useState(() => new Set());
  // 勾选时缓存行对象：翻页后仍能取到之前勾选的行（原 Map 版实现的行为，Set 版改造后要显式补上）
  const cache = useRef(new Map());

  // 行对象 → id；已经是原始 id 就原样用
  const idOf = useCallback((x) => {
    if (getId) return getId(x);
    if (x && typeof x === 'object') return x.id;
    return x;
  }, [getId]);

  /** 勾选 / 取消勾选单个（传行对象或 id 均可） */
  const toggleRow = useCallback((x) => {
    const id = idOf(x);
    if (x && typeof x === 'object') cache.current.set(id, x);
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }, [idOf]);

  /** 全选 / 取消全选（作用域由调用方给的 rows 决定：当前页 or 全部） */
  const toggleAll = useCallback((rows = []) => {
    const ids = rows.map(idOf);
    setSel((s) => {
      const all = ids.length > 0 && ids.every((id) => s.has(id));
      const n = new Set(s);
      if (all) ids.forEach((id) => n.delete(id));
      else ids.forEach((id) => n.add(id));
      return n;
    });
  }, [idOf]);

  /** 是否全选（rows 非空才为真） */
  const allChecked = useCallback((rows = []) => {
    const ids = rows.map(idOf);
    return ids.length > 0 && ids.every((id) => sel.has(id));
  }, [sel, idOf]);

  /** 是否部分选中 */
  const someChecked = useCallback((rows = []) => rows.some((r) => sel.has(idOf(r))), [sel, idOf]);

  /** 清空选择 */
  const clear = useCallback(() => { cache.current.clear(); setSel(new Set()); }, []);

  /** 从行集合里挑出已选行（**含跨页勾选**：勾选时缓存过行对象的也一并返回） */
  const selectedRows = useCallback((rows = []) => {
    const out = [];
    const seen = new Set();
    for (const r of rows) {
      const id = idOf(r);
      if (sel.has(id) && !seen.has(id)) { out.push(r); seen.add(id); }
    }
    // 勾选时缓存过的行（翻页后仍在选择里，但已不在当前页 rows 中）
    for (const [id, r] of cache.current) {
      if (sel.has(id) && !seen.has(id)) { out.push(r); seen.add(id); }
    }
    return out;
  }, [sel, idOf]);

  return {
    sel,
    setSel,
    toggleRow,
    toggleAll,
    allChecked,
    someChecked,
    clear,
    selectedRows,
    count: sel.size,
  };
}
