/**
 * pickai.work · 公共层 · 状态标签（列表状态列的统一写法）
 *
 * 统一收口散落各页的 `<Chip size="small" variant="outlined" color={...} label={...} />`：
 *   形态固定（small + outlined），颜色一律走 MUI 主题枚举色（**不写自定义 hex**，深浅色自动跟随）。
 *
 * 三种用法：
 *   1) 任务状态（默认）：<StatusChip status={row.status} />
 *      走 shared/constants/taskStatus 的 statusKey/statusColor（含 READY_FOR_REVIEW → st_review 特例）。
 *   2) 其他状态表：<StatusChip status={row.status} colorMap={INSTANCE_STATUS_COLOR} />
 *      文案取 `st_<status>`（labelPrefix 可改）。
 *   3) 完全自定义：<StatusChip label={t('xxx')} color="success" />（label/color 直传即接管）。
 *
 * @param {string} status      状态值
 * @param {node}   label       自定义文案（给了就不查表）
 * @param {string} color       MUI 枚举色（给了就不查表）
 * @param {object} colorMap    自定义「状态 → 色」表
 * @param {string} labelPrefix 走 colorMap 时的文案前缀（默认 'st_'）
 */
import React from 'react';
import { Chip } from '@mui/material';
import { statusKey, statusColor } from '../constants/taskStatus';
import { useT } from '../i18n';

export default function StatusChip({
  status,
  label,
  color,
  colorMap,
  labelPrefix = 'st_',
  size = 'small',
  variant = 'outlined',
  ...rest
}) {
  const t = useT();
  const resolvedColor = color
    || (colorMap ? colorMap[status] : statusColor(status))
    || 'default';
  const resolvedLabel = label != null
    ? label
    : t(colorMap ? `${labelPrefix}${status}` : statusKey(status));
  return (
    <Chip size={size} variant={variant} color={resolvedColor} label={resolvedLabel} {...rest} />
  );
}
