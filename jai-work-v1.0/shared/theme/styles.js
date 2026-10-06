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

/**
 * 卡片投影：大范围 + 极低透明度的柔和投影，让白卡从浅灰底上「浮」起来。
 * 参考稿形态 = 无可见边线、投影只在卡外淡淡散开、越远越弱。
 * ⚠️ 不要加「紧贴卡片」的小偏移层（如 `0 1px 2px rgba(0,0,0,.06)`）：
 *    那会在卡的边缘压出一圈深色细线，与相邻的 1px 边框叠起来就是「黑描边」观感的来源。
 *
 * 暗色模式下黑投影几乎不可见、叠多层还会发脏 → 收敛成很弱的一层，
 * 层次改由边框与底色差承担（故暗色下不加大投影）。
 *
 * 用法：`sx={{ ...CARD_SX, boxShadow: CARD_SHADOW }}` —— sx 支持属性值为 theme 函数。
 */
export const CARD_SHADOW = (theme) => (
  theme.palette.mode === 'dark'
    ? '0 2px 8px rgba(0,0,0,0.32)'
    : '0 10px 28px rgba(17,24,39,0.08)'
);
