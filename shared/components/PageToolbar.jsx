/**
 * 工具行（列表页顶部标准件）
 * 规范：左 = 主操作按钮；右 = 筛选 Chip 组 + 搜索框 + 其余辅助（刷新等）
 *
 * primary  左侧主操作（Button / Button+ImportExport 组合等，可传 fragment）
 * filters  筛选组（配合 FilterChips）
 * search   {placeholder, value, onChange} 搜索框（固定宽 220，带放大镜前缀）
 * right    右侧其余内容（刷新 IconButton 等）
 */
import React from 'react';
import { Stack, TextField, InputAdornment } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';

export default function PageToolbar({ primary, filters, search, right, sx }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0, ...sx }}>
      <Stack direction="row" spacing={1} alignItems="center">
        {primary}
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center">
        {filters}
        {search && (
          <TextField
            size="small"
            sx={{ width: 220 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
            {...search}
          />
        )}
        {right}
      </Stack>
    </Stack>
  );
}
