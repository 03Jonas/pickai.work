/**
 * 状态筛选 Chip 组（工具行右侧标准件）
 * options: [{key, label, color?}]；选中 = filled（color 可选，默认 primary），未选 = outlined
 * 用法：<FilterChips options={FILTERS} value={filter} onChange={(k) => { setFilter(k); setPagerPage(0); }} />
 */
import React from 'react';
import { Chip, Stack } from '@mui/material';

export default function FilterChips({ options, value, onChange }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      {options.map((f) => (
        <Chip
          key={f.key}
          label={f.label}
          clickable
          color={value === f.key ? (f.color || 'primary') : 'default'}
          variant={value === f.key ? 'filled' : 'outlined'}
          onClick={() => onChange(f.key)}
        />
      ))}
    </Stack>
  );
}
