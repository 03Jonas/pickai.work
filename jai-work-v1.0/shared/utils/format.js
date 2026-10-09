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

/**
 * 字节 → 人类可读（B/KB/MB/GB 自适应）。
 *   口径：≥1GB → 2 位小数 GB；≥1MB → 1 位小数 MB；≥1KB → 取整 KB；其余 → B。
 * 全站容量展示（头像菜单空间条 / 项目与版本占用）统一走这里，避免出现两套数字口径。
 */
export function fmtSize(n) {
  const v = Number(n) || 0;
  if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${v} B`;
}

/**
 * ISO 时间 → 列表用的紧凑时间（信息流里"年份/月日"大多是噪音）：
 *   今天 → 'HH:mm'；今年 → 'MM-DD'；跨年 → 'YYYY-MM-DD'
 *
 * ⚠️ 口径与 fmtDateTime 一致：直接切 ISO 字符串（= UTC），不做时区换算。
 *    全站时间显示应统一改成本地时区，属独立改动（勿只改这一处，否则同屏两个时间会差 8 小时）。
 */
export function fmtMsgTime(iso) {
  const s = String(iso || '');
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const day = s.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10); // 同口径：UTC 当天
  if (day === today) return s.slice(11, 16); // 今天 → HH:mm
  if (day.slice(0, 4) === today.slice(0, 4)) return s.slice(5, 10); // 今年 → MM-DD
  return day; // 跨年 → YYYY-MM-DD
}
