/**
 * 提交按钮（busy 时显示转圈并禁用）· 公共层
 *
 * 为什么抽出来：中台各对话框逐字重复 `{busy ? <CircularProgress size={18} /> : t('xxx')}`
 * 至少 4 处（FormDialog / ChangeEmailDialog / ImportExport / UnlockDialog），
 * 且「忘记在 busy 时禁用」是这类手写代码的常见漏洞。
 *
 * @param {bool}   busy        提交中（显示转圈 + 禁用）
 * @param {number} spinnerSize 转圈尺寸（默认 18，与中台既有写法一致）
 */
import React from 'react';
import { Button, CircularProgress } from '@mui/material';

export default function BusyButton({ busy = false, spinnerSize = 18, children, disabled, ...rest }) {
  return (
    <Button disabled={busy || disabled} {...rest}>
      {busy ? <CircularProgress size={spinnerSize} /> : children}
    </Button>
  );
}
