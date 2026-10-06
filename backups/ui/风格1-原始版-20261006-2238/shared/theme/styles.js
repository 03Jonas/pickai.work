/**
 * 跨端共用样式令牌 · 公共层
 *
 * 放的是「同一套视觉、两端都在手抄」的 sx 片段（不是完整组件）。
 */

/**
 * 卡片容器：白底 + 1px 分隔线 + 16px 圆角。
 * 用于工单 / 消息中心等分栏页的白底卡片。
 *
 * 收编前两端各写一份 `CARD_SX`，且圆角不一致（用户端 16px、中台 14px）；
 * 2026-10-05 统一为 **16px**。
 */
export const CARD_SX = {
  borderRadius: '16px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
};
