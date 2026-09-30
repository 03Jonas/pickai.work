/**
 * useCrudList · 公共层
 *
 * 中台 7 个列表页原先各写一遍完全相同的一套状态：
 *   rows / loading / error / filter / q / page / rowsPerPage
 *   + filtered（状态筛选）→ shown（关键词搜索）→ safePage 钳位 → pagedRows 切片
 *   + load() 拉取回调
 * 抽成 hook 后，页面只剩「怎么拉数据 + 怎么筛 + 怎么渲染行」三件事。
 *
 * 用法：
 *   const list = useCrudList({
 *     fetcher: async () => (await api.listUsers()).users.filter((u) => u.role !== 'admin'),
 *     filterFn: (f) => (u) => f === 'all' || u.status === f,      // f = 当前筛选键
 *     searchFn: (kw) => (u) => String(u.username).toLowerCase().includes(kw),  // kw = 已小写的关键词
 *   });
 *   list.pagedRows.map((row) => ...)   // ⚠️ 行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（白屏根因）
 *
 * @param {Function} fetcher        async () => rows[]（已按业务需要预处理过）
 * @param {Function} [filterFn]     (filterKey) => (row) => boolean；不传则不做状态筛选
 * @param {Function} [searchFn]     (keywordLower) => (row) => boolean；不传则不做搜索
 * @param {string}   [initialFilter] 初始筛选键（默认 'all'）
 * @param {number}   [pageSize]     初始每页条数（默认 10）
 */
import { useState, useEffect, useCallback, useRef } from 'react';

export function useCrudList({
  fetcher, filterFn, searchFn, initialFilter = 'all', pageSize = 10,
} = {}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState(initialFilter);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(pageSize);

  // fetcher 常写成内联箭头函数，用 ref 兜住，避免 effect 反复触发
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetcherRef.current();
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 状态筛选 → 关键词搜索 → 分页切片（数据量小，直接算，不做 memo 以免依赖函数引用）
  const filtered = filterFn ? rows.filter(filterFn(filter)) : rows;
  const kw = q.trim().toLowerCase();
  const shown = (kw && searchFn) ? filtered.filter(searchFn(kw)) : filtered;

  // 数据变少时钳位当前页，避免停在空白页
  const maxPage = Math.max(0, Math.ceil(shown.length / rowsPerPage) - 1);
  const safePage = Math.min(page, maxPage);
  const pagedRows = shown.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  /** 切筛选 / 搜索 / 每页条数时都要回到第 1 页 */
  const changeFilter = useCallback((f) => { setFilter(f); setPage(0); }, []);
  const changeQuery = useCallback((v) => { setQ(v); setPage(0); }, []);
  const changeRowsPerPage = useCallback((n) => { setRowsPerPage(n); setPage(0); }, []);

  return {
    rows, setRows, load,
    loading, error, setError,
    filter, setFilter: changeFilter,
    q, setQ: changeQuery,
    page: safePage, setPage, rowsPerPage, changeRowsPerPage,
    shown, pagedRows, total: shown.length,
  };
}
