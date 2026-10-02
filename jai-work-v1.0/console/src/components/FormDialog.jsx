/**
 * 表单弹窗骨架（中台标准件）
 * 标题 + 顶部错误条 + 内容(children) + 底部「取消 / 提交（busy 转圈）」
 * 成功类动态提示（如重置密码的 ✓ 提示）由 children 自带 Alert，error 传空即可。
 */
import React from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import BusyButton from '@shared/components/BusyButton';
import { useT } from '../i18n';

export default function FormDialog({
  open, onClose, title, children,
  busy = false, error = '', submitLabel, onSubmit,
  maxWidth = 'xs',
}) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} maxWidth={maxWidth} fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{title}</DialogTitle>
      <DialogContent>
        {!!error && <ErrorAlert error={error} sx={{ mt: 1 }} />}
        {children}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>{t('btn_cancel')}</Button>
        <BusyButton variant="contained" onClick={onSubmit} busy={busy}>
          {submitLabel || t('btn_confirm')}
        </BusyButton>
      </DialogActions>
    </Dialog>
  );
}
