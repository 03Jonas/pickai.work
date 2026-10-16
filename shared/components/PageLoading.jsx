/**
 * pickai.work · 公共层 · 页面级加载态
 *
 * 水平垂直居中的转圈 —— 收口各端「页面级 loading」的重复写法。
 * 原在用户端 `app/src/components/ui.jsx`（PageLoading），2026-10-14 上提公共层，三端共用。
 *
 * 注：列表区域的加载遮罩不走本件，见 `shared/components/PagedList.jsx` 的 loading。
 *
 * @param {number} size 转圈尺寸（默认 MUI 默认值）
 * @param {number} py   上下留白（默认 10，与用户端原值一致）
 */
import React from 'react';
import { Box, CircularProgress } from '@mui/material';

export default function PageLoading({ size, py = 10, sx }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py, ...sx }}>
      <CircularProgress size={size} />
    </Box>
  );
}
