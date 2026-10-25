/**
 * 只读「字段名 / 字段值」信息行 · 公共层
 *
 * 收编前各详情弹窗/抽屉各写一套：
 *   · 中台任务详情 `DetailRow` —— 左标签固定 76px + 右值（可等宽字体）
 *   · 终端实例详情 `InfoLine` —— 上标签（caption）+ 下值（body2 粗体）
 *   · 终端套餐详情 —— 又一套 caption 手写
 *
 * 两种排布统一到本件：
 *   layout="row"   —— 左标签（固定宽，body2 secondary）+ 右值（默认 14px，可 mono）
 *   layout="stack" —— 上标签（caption secondary）+ 下值（body2 粗体）
 *
 * 用法：
 *   <InfoRow label={t('k_app')} value={x} />                       单行
 *   <InfoRow label={t('k_app')} value={x} layout="stack" />        上下
 *   <InfoList items={[{ label, value }, { label, value, mono }]} /> 多行
 */
import React from 'react';
import { Box, Stack, Typography } from '@mui/material';

/**
 * @param {node|string} label      字段名
 * @param {node|string} value      字段值
 * @param {boolean}    [mono]      值用等宽字体（路径 / ID / 命令）
 * @param {'row'|'stack'} [layout='row']
 * @param {number}     [labelWidth=76]  row 布局下标签列宽
 */
export function InfoRow({ label, value, mono = false, layout = 'row', labelWidth = 76, sx }) {
  if (layout === 'stack') {
    return (
      <Box sx={{ minWidth: 0, ...sx }}>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>{label}</Typography>
        <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: 'break-all' }}>{value}</Typography>
      </Box>
    );
  }
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', ...sx }}>
      <Typography variant="body2" color="text.secondary" sx={{ width: labelWidth, flexShrink: 0 }}>
        {label}
      </Typography>
      <Box sx={{
        flexGrow: 1,
        fontSize: mono ? 12 : 14,
        fontFamily: mono ? 'monospace' : 'inherit',
        wordBreak: 'break-all',
      }}>
        {value}
      </Box>
    </Box>
  );
}

/**
 * 多行信息列表
 * @param {Array<{label:node, value:node, mono?:boolean}>} items
 * @param {'row'|'stack'} [layout='row']
 * @param {number}     [labelWidth=76]
 */
export default function InfoList({ items = [], layout = 'row', labelWidth = 76, spacing, sx }) {
  return (
    <Stack spacing={spacing == null ? (layout === 'row' ? 0.5 : 1) : spacing} sx={sx}>
      {items.map((it, i) => (
        <InfoRow
          key={it.key || i}
          label={it.label}
          value={it.value}
          mono={it.mono}
          layout={layout}
          labelWidth={labelWidth}
        />
      ))}
    </Stack>
  );
}
