/**
 * pickai.work · 公共层 · 列表行操作按钮组
 *
 * 规范（三端一致）：操作列**最左、仅图标**，每个按钮用 Tooltip 说明用途。
 * 收口各页手写的 `<Tooltip><IconButton size="small"><XIcon/></IconButton></Tooltip>` 串。
 *
 * ⚠️ MUI 的 Tooltip **包 disabled 元素时提示不显示**，必须外层套 `<span>` ——
 *    本件对 `disabled` 的按钮已内部处理；未禁用时渲染与手写完全一致（零视觉差异）。
 *
 * 用法：
 *   <RowActions actions={[
 *     { icon: <EditOutlinedIcon fontSize="small" />, title: t('btn_edit'), onClick: () => openEdit(row) },
 *     { icon: <DeleteOutlineIcon fontSize="small" />, title: t('btn_del'), onClick: () => del(row), danger: true },
 *   ]} />
 *
 * @param {array} actions [{ icon, title, onClick, danger?, disabled?, color? }]
 */
import React from 'react';
import { IconButton, Tooltip } from '@mui/material';

export default function RowActions({ actions = [] }) {
  return (
    <>
      {actions.filter(Boolean).map((a, i) => {
        const btn = (
          <IconButton
            size="small"
            color={a.danger ? 'error' : (a.color || 'default')}
            disabled={a.disabled}
            onClick={a.onClick}
          >
            {a.icon}
          </IconButton>
        );
        // disabled 时套 span（否则 Tooltip 不显示）；未禁用时保持原样，避免任何布局变化
        return <Tooltip key={i} title={a.title || ''}>{a.disabled ? <span>{btn}</span> : btn}</Tooltip>;
      })}
    </>
  );
}
