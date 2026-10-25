/**
 * 卡片网格 / 一行一个列表 · 公共渲染件
 *
 * 与 `useCardListView`（状态 + 切换）配套：**只管渲染**，卡片与行的具体长相由调用方给
 * （renderCard / renderRow）—— 用户端工作流卡片、中台工作流市场卡片长得不一样，
 * 但「网格排布 / 一行一个」的结构与间距是同一套。
 *
 * @param {Array}  items        数据
 * @param {'card'|'list'} view  当前视图
 * @param {(item, index) => node} renderCard  卡片视图渲染
 * @param {(item, index) => node} renderRow   列表视图渲染
 * @param {object} [columns]    网格列数断点（如 { xs: 2, sm: 3, md: 5 }）
 * @param {number} [gap=2]      网格间距
 * @param {number} [rowGap=0.75] 列表行间距
 */
import React from 'react';
import { Box } from '@mui/material';

export default function CardListView({
  items = [],
  view = 'card',
  renderCard,
  renderRow,
  columns = { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
  gap = 2,
  rowGap = 0.75,
  listSx,
  gridSx,
}) {
  if (view === 'list') {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: rowGap, ...listSx }}>
        {items.map((it, i) => (
          <React.Fragment key={it.key || it.id || i}>{renderRow(it, i)}</React.Fragment>
        ))}
      </Box>
    );
  }
  return (
    <Box sx={{ display: 'grid', gap, gridTemplateColumns: columns, ...gridSx }}>
      {items.map((it, i) => (
        <React.Fragment key={it.key || it.id || i}>{renderCard(it, i)}</React.Fragment>
      ))}
    </Box>
  );
}
