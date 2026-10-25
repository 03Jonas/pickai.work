/**
 * 空态 · 公共层
 *
 * 收编前各页各写一套，形态还不一致（有的只有一行文本、有的带图标）：
 *   · app `pages/HomePage`   —— `<Box sx={{py:7}}><Typography>…`
 *   · app `pages/QaPage`     —— 图标 + 标题 + 副标题（最完整，本组件以其为标准形态）
 *   · app `pages/MessagesPage` —— 单行 Typography
 *   · console 多个列表页      —— 表格内 `<TableRow><TableCell colSpan>…`（本组件 variant="row"）
 *
 * 两种形态：
 *   variant="block"（默认）—— 区块级居中空态，可带图标/副文案/操作按钮
 *   variant="row"           —— 表格内联空态行，直接当 <TableRow> 用
 *
 * @param {node}   [icon]           图标（建议自带 fontSize/color，如 <Icon sx={{ fontSize: 44, color: 'text.disabled', mb: 1 }} />）
 * @param {node}   title            主文案
 * @param {node}   [desc]           副文案（row 变体：主文案下方的小字说明，2026-10-25 补）
 * @param {node}   [action]         操作区（可选）
 * @param {'block'|'row'} [variant='block']
 * @param {number} [colSpan]        variant='row' 时的列跨度
 * @param {object} [sx]             样式覆盖
 */
import React from 'react';
import { Box, TableCell, TableRow, Typography } from '@mui/material';

export default function EmptyState({
  icon,
  title,
  desc,
  action,
  variant = 'block',
  colSpan,
  sx,
}) {
  if (variant === 'row') {
    return (
      <TableRow>
        <TableCell
          colSpan={colSpan || 1}
          align="center"
          sx={{ py: 5, color: 'text.secondary', borderBottom: 'none', ...sx }}
        >
          {title}
          {desc && (
            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.75 }}>
              {desc}
            </Typography>
          )}
        </TableCell>
      </TableRow>
    );
  }

  return (
    <Box sx={{ textAlign: 'center', py: 6, ...sx }}>
      {icon}
      {title && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: desc ? 0.5 : 0 }}>
          {title}
        </Typography>
      )}
      {desc && <Typography variant="caption" color="text.secondary">{desc}</Typography>}
      {action && <Box sx={{ mt: 2 }}>{action}</Box>}
    </Box>
  );
}
