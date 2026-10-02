/**
 * 交付物文件行：格式色块（60×60，打扩展名）+ 文件名 + 右侧操作区
 *
 * 为什么抽出来：BuildPage（已交付折叠块）与 ProjectPage（版本历史）各写一份，
 * 且格式配色表已分叉（一处 string、一处元组）—— 统一由 shared/constants/artifactFormats 提供。
 *
 * @param {string} name   产物文件名（取扩展名 + 展示）
 * @param {node}   extra  右侧操作区（下载 / 查看进度等按钮）
 * @param {object} sx     额外样式
 */
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { formatOf, extOf } from '@shared/constants/artifactFormats';

export default function ArtifactRow({ name, extra, sx }) {
  const [color, tag] = formatOf(extOf(name));
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between"
      sx={{ mt: 1.5, mb: 1.5, gap: 1, ...sx }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{
          width: 60, height: 60, borderRadius: '8px', flexShrink: 0,
          bgcolor: color, color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 13, fontWeight: 700,
        }}>
          {tag}
        </Box>
        <Typography variant="body2" sx={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {name}
        </Typography>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
        {extra}
      </Stack>
    </Stack>
  );
}
