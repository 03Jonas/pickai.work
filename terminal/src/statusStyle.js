/**
 * 实例状态的展示口径（终端全局唯一来源）
 *
 * 颜色全部走 MUI 主题枚举色（与 v1.0 中台状态标签同口径：`<Chip size="small" variant="outlined" color={...}>`），
 * 不在业务代码里自造 hex —— 深浅色模式自动跟随主题。
 *
 * 使用方：实例台账列表、套餐管理「占用实例」侧拉清单（同一状态在两处必须长得一样）。
 */

/** 实例状态 → MUI 主题枚举色 */
export const STATUS_COLOR = {
  draft: 'default',     // 待部署：中性灰（同中台 DRAFTING / STOPPED）
  deploying: 'info',    // 部署中：信息蓝（处理中，同中台 PRD_READY / TESTING）
  running: 'success',   // 运行中：绿（健康态）
  stopped: 'warning',    // 已停止：橙（2026-10-14 用户要求）—— 与「已到期」同色，均属「需关注但非故障」
  expired: 'warning',   // 已到期：橙（待续期，需关注；与「失败」的红区分开）
  failed: 'error',      // 失败：红（部署故障，同中台 FAILED）
  deleted: 'default',   // 已删除：中性灰（终态）
};

/** 这些状态下实例的端口是活的，可以打开 */
export const LIVE_STATUS = new Set(['running']);
