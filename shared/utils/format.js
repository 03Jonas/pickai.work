/**
 * shared/utils/format · 公共层
 *
 * 时间/日期展示格式化——收编两端各自手写的「截取 ISO 字符串」变体，统一展示口径。
 *
 * 口径（2026-10-11 修正为**本地时区**）：
 *   fmtDateTime(iso) → '2026-10-04 17:30'（按运行环境的本地时区换算）
 *   fmtDate(iso)     → '2026-10-04'
 *   fmtMsgTime(iso)  → 今天 'HH:mm' / 今年 'MM-DD' / 跨年 'YYYY-MM-DD'
 *   空值/非法值 → ''（调用方自行兜底 '-'）
 *
 * ⚠️ 历史坑（2026-10-11 修）：原实现直接切 ISO 字符串（= **UTC**），导致北京时间上午 11:32 发起的
 *    任务在「发起时间」列显示成 03:32（UTC），用户误以为时间错乱。
 *    现统一按**本地时区**显示；后端日志时间戳（ai-test / build-orchestrator）同步改本地，
 *    否则同一屏里「业务时间（本地）」与「日志时间（UTC）」会差 8 小时。
 */

const p2 = (n) => String(n).padStart(2, '0');

/** 解析 ISO → Date；空值/非法返回 null */
function parse(iso) {
  const s = String(iso || '');
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ISO 时间 → 'YYYY-MM-DD HH:mm'（**本地时区**）；空值/非法返回 '' */
export function fmtDateTime(iso) {
  const d = parse(iso);
  if (!d) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** ISO 时间 → 'YYYY-MM-DD'（**本地时区**）；空值/非法返回 '' */
export function fmtDate(iso) {
  const d = parse(iso);
  if (!d) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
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
 * 口径与 fmtDateTime 一致：**本地时区**（"今天/今年"也按本地日历判断）。
 */
export function fmtMsgTime(iso) {
  const d = parse(iso);
  if (!d) return '';
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear()) return `${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
