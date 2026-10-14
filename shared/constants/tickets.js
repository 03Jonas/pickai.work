/**
 * 工单常量 · 公共层
 *
 * 收编前：两端 `pages/TicketsPage` 各写一份，5 个常量**逐字重复**。
 *
 * ⚠️ 这些值等于前后端契约，改动必须同步后端：
 *   · `TICKET_TYPES`                          ↔ `server/db.cjs` 的 `TICKET_TYPES`（校验枚举）
 *   · `TICKET_ATT_MAX_COUNT` / `_MAX_MB`      ↔ `server/ticket.cjs` 的 `ATT_MAX_COUNT` / `ATT_MAX_BYTES`
 *   收编前这三处只靠注释同步 —— 任一处漏改就会出现「前端放行、后端 400」的诡异报错。
 */

/** 工单类型。注意这是**展示顺序**（bug 在前），与后端校验枚举的顺序不同，勿互相套用 */
export const TICKET_TYPES = ['bug', 'workflow', 'suggestion', 'other'];

/** 类型筛选 chip 取值：'all' + 各类型 */
export const TICKET_TYPE_FILTERS = ['all', ...TICKET_TYPES];

/** 状态筛选 chip 取值（2026-10-04 定稿：未读 / 已读 / 关闭，按当前角色的阅读视角） */
export const TICKET_STATUS_FILTERS = ['all', 'unread', 'read', 'closed'];

/** 默认状态筛选 = 待处理（每次进入工单页/刷新都回到待处理，不做持久化） */
export const TICKET_DEFAULT_STATUS_FILTER = 'unread';

/** 单个工单最多附件数（与 server/ticket.cjs 的 ATT_MAX_COUNT 一致） */
export const TICKET_ATT_MAX_COUNT = 3;

/** 单个附件大小上限（MB，与 server/ticket.cjs 的 ATT_MAX_BYTES 一致） */
export const TICKET_ATT_MAX_MB = 3;
