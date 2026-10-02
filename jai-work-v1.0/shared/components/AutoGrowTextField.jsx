/**
 * 自适应高度的多行输入：内容变多自动撑高，到上限（maxRows）后改为内部滚动。
 *
 * 原在 `console/src/components/`（用于「AI 生成草稿」的场景描述框），
 * 2026-10-03 上提到公共层 —— 用户端「版本评论」输入框（BuildPage / ProjectPage）
 * 是同类需求，此前各自手写 `multiline minRows={1} maxRows={4}`，无精确行高与滚动切换。
 */
import React, { useEffect, useRef } from 'react';
import { TextField } from '@mui/material';

export default function AutoGrowTextField({ value, minRows = 2, maxRows = 6, sx, inputProps, ...rest }) {
  const inputRef = useRef(null);

  useEffect(() => {
    const el = inputRef.current; // multiline 时 inputRef 指向 textarea
    if (!el) return;
    el.style.height = 'auto'; // 先归零才能量到真实 scrollHeight
    const lineH = 24; // body2 行高（px）
    const pad = 14; // 上下 padding + 边框
    const maxH = lineH * maxRows + pad;
    const minH = lineH * minRows + pad;
    const h = Math.min(Math.max(el.scrollHeight, minH), maxH);
    el.style.height = `${h}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, [value, minRows, maxRows]);

  return (
    <TextField
      multiline
      inputRef={inputRef}
      inputProps={{ rows: minRows, ...inputProps }}
      value={value}
      sx={sx}
      {...rest}
    />
  );
}
