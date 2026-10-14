/**
 * 交付信息头部行 · 用户端
 *
 * 为什么抽出来：BuildPage（已交付折叠块，Paper + 手写展开态）与 ProjectPage（版本历史 Accordion）
 * 的头部行结构相同 —— 版本 + 状态 + 「当前版本」chip + 时间 + 展开箭头，
 * 但版本/状态的呈现各页不同（一个 chip、一个纯文本），故由调用方以 children 注入。
 *
 * @param {node}   children  左侧内容（版本 + 状态 chip/文本）
 * @param {bool}   current   是否显示「当前版本」chip
 * @param {string} time      时间文本（空则不显示）
 * @param {bool}   expanded  展开态（控制箭头旋转）
 * @param {bool}   icon      是否自带展开箭头（ProjectPage 由 AccordionSummary 提供 → false）
 * @param {func}   onToggle  点击整行回调（ProjectPage 交给 AccordionSummary → 不传）
 */
import React from 'react';
import { Box, Stack, Typography, Chip } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { useT } from '../i18n';

export default function DeliveryHeader({ children, current = false, time, expanded = false, icon = true, onToggle, sx }) {
  const t = useT();
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap
      onClick={onToggle}
      sx={{ px: 2, py: 1.5, cursor: onToggle ? 'pointer' : 'default', userSelect: 'none', ...sx }}>
      {children}
      {current && (
        <Chip size="small" label={t('proj_history_current')} variant="outlined" sx={{ height: 20, fontSize: 11 }} />
      )}
      <Box sx={{ flex: 1 }} />
      {time && <Typography variant="caption" color="text.secondary">{time}</Typography>}
      {icon && (
        <ExpandMoreRoundedIcon sx={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
      )}
    </Stack>
  );
}
