/**
 * shared/utils/format · 公共层
 *
 * 时间/日期展示格式化——收编两端 16+ 处各自手写的
 * `toLocaleString('zh-CN')` / `slice(0, 16).replace('T', ' ')` 变体，统一展示口径。
 *
 * 口径（与既有主流写法一致）：
 *   fmtDateTime(iso) → '2026-10-04 17:30'（ISO 截断到分钟，T 转空格；不转时区）
 *   fmtDate(iso)     → '2026-10-04'
 *   空值/非法值 → ''（调用方自行兜底 '-'）
 */

/** ISO 时间 → 'YYYY-MM-DD HH:mm'；空值/非法返回 '' */
export function fmtDateTime(iso) {
  const s = String(iso || '');
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return s.slice(0, 16).replace('T', ' ');
}

/** ISO 时间 → 'YYYY-MM-DD'；空值/非法返回 '' */
export function fmtDate(iso) {
  const s = String(iso || '');
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  return s.slice(0, 10);
}
