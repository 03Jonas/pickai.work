/**
 * 分组多选清单 · 公共层
 *
 * 收编前 3 处各写一套「可见范围 → 选分组」清单：
 *   · 中台工作流编辑器（可见范围 = 分组）
 *   · 中台批量建工作流（可见范围 = 分组）
 *   · 中台公告（可见范围 = 分组，Chip 形态）
 *
 * 两种形态：
 *   variant="checkbox"（默认）—— 边框容器 + 复选框 + 层级缩进 + 名称 + 计数
 *   variant="chip"            —— 一排可点 Chip（选中=主色实心）
 *
 * @param {Array<{id:string,name:string,count?:number,depth?:number}>} groups  分组（depth 用于缩进）
 * @param {string[]} [value]    已选分组 id
 * @param {(id:string)=>void} [onToggle]  点击某个分组（切换选中）
 * @param {'checkbox'|'chip'} [variant='checkbox']
 * @param {string}  [noneId]    「未分组」这类系统组的 id（显示为 noneLabel）
 * @param {node}    [noneLabel] 系统组显示文案
 * @param {(g:object)=>node} [renderCount] 计数文案（如「(3)」）
 * @param {number}  [maxHeight=220] 容器最大高度
 * @param {boolean} [disabled]  禁用全部（提交中）
 * @param {node}    [hint]      容器底部提示
 * @param {boolean} [error]     边框标红（校验未通过）
 */
import React from 'react';
import { Box, Checkbox, Chip, FormControlLabel, Stack, Typography } from '@mui/material';

export default function GroupCheckList({
  groups = [],
  value = [],
  onToggle,
  variant = 'checkbox',
  noneId,
  noneLabel,
  renderCount,
  maxHeight = 220,
  disabled = false,
  hint,
  error = false,
  sx,
}) {
  const selected = new Set((value || []).map(String));
  const nameOf = (g) => (noneId && g.id === noneId ? (noneLabel || g.name) : g.name);

  if (variant === 'chip') {
    return (
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5, ...sx }}>
        {groups.map((g) => (
          <Chip
            key={g.id}
            size="small"
            label={nameOf(g)}
            color={selected.has(String(g.id)) ? 'primary' : 'default'}
            variant={selected.has(String(g.id)) ? 'filled' : 'outlined'}
            onClick={() => onToggle && onToggle(g.id)}
          />
        ))}
        {groups.length === 0 && (
          <Typography variant="caption" color="text.disabled">{noneLabel || '—'}</Typography>
        )}
      </Stack>
    );
  }

  return (
    <Box sx={{
      mt: 1.5,
      border: '1px solid',
      borderColor: error ? 'error.main' : 'divider',
      borderRadius: '14px', p: 1,
      maxHeight, overflowY: 'auto',
      ...sx,
    }}>
      {groups.length === 0 && (
        <Typography variant="caption" color="text.secondary">{noneLabel || '—'}</Typography>
      )}
      {groups.map((g) => (
        <FormControlLabel
          key={g.id}
          sx={{ display: 'flex', ml: (g.depth || 0) * 3, py: 0 }}
          control={(
            <Checkbox
              size="small" sx={{ py: 0.25 }}
              disabled={disabled}
              checked={selected.has(String(g.id))}
              onChange={() => onToggle && onToggle(g.id)}
            />
          )}
          label={(
            <Typography sx={{ fontSize: 13 }}>
              {nameOf(g)}
              {renderCount && (
                <Typography component="span" sx={{ fontSize: 11, color: 'text.secondary', ml: 1 }}>
                  {renderCount(g)}
                </Typography>
              )}
            </Typography>
          )}
        />
      ))}
      {hint && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {hint}
        </Typography>
      )}
    </Box>
  );
}
