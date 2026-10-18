/**
 * 工作流黄色文件夹图标（V2.2，2026-10-17）。
 *
 * 与**用户端**「新工作」卡片占位图**同一份画法**（`app/src/components/WorkflowCards.jsx` renderCover）：
 * 双色文件夹 —— 后盖深一档、前盖亮一档，viewBox `0 0 64 52`。
 * 抽成组件是为了让中台（工作流市场入口 / 市场弹窗）与用户端视觉一致，
 * 改色时两端同步搜 `#F5A623` / `#FFC46B`。
 *
 * @param {number} size 图标宽度（高度按 64:52 等比换算）
 * @param {boolean} dark 深色主题（后盖 → #B84A1A、前盖 → #FF7A3D）
 */
export default function WorkflowFolderIcon({ size = 32, dark = false, sx = {} }) {
  const h = Math.round((size * 52) / 64);
  return (
    <svg viewBox="0 0 64 52" width={size} height={h} style={{ flexShrink: 0, display: 'block', ...sx }} aria-hidden="true">
      {/* 后盖（深一档） */}
      <path
        d="M4 8 C4 5.8 5.8 4 8 4 H24 L30 11 H56 C58.2 11 60 12.8 60 15 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
        fill={dark ? '#B84A1A' : '#F5A623'}
      />
      {/* 前盖（亮一档，圆角） */}
      <path
        d="M4 18 C4 15.8 5.8 14 8 14 H56 C58.2 14 60 15.8 60 18 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
        fill={dark ? '#FF7A3D' : '#FFC46B'}
      />
    </svg>
  );
}

/**
 * 市场菜单项用的小图标：在文件夹本体上不做改动（保持与用户端一致），
 * 仅供「工作流市场」入口复用 —— 命名区别于组件名以免与弹窗混用。
 */
export function WorkflowMarketIcon({ size = 18, dark = false }) {
  return <WorkflowFolderIcon size={size} dark={dark} />;
}
