/**
 * 页面级错误条 · 公共层
 *
 * 原在 `app/src/components/ui.jsx`（用户端 8 处 `Alert severity="error"` 收敛而来），
 * 2026-10-03 上提到公共层 —— 中台仍有 5+ 处手写 `<Alert severity="error">`
 * （CrudPage / FormDialog / ChangeEmailDialog / ImportExport / MenuConfigDialog…），
 * 顺手统一，避免「传 Error 对象导致整树崩」这个坑在中台重演。
 *
 * error 为空时渲染 null；onClose 可选（带关闭按钮）。
 */
import React from 'react';
import { Alert } from '@mui/material';

export default function ErrorAlert({ error, onClose, sx }) {
  if (!error) return null;
  // 兜底：调用方若误传 Error 对象（规范是传 e.message），React 渲染对象会抛
  // "Objects are not valid as a React child" 并触发整树 ErrorBoundary 兜底页。此处统一取 message。
  const text = typeof error === 'string' ? error : (error?.message || String(error));
  return (
    <Alert severity="error" sx={{ mb: 2, ...sx }} onClose={onClose}>
      {text}
    </Alert>
  );
}
