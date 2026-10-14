/**
 * 终端平台 · 表单弹窗骨架（等价 v1.0 中台的 FormDialog）
 * 标题 + 顶部错误条 + 内容 + 底部「取消 / 提交（busy 转圈）」
 *
 * ⚠️ MUI v5 对「DialogTitle 紧邻 DialogContent」会把 content 的 paddingTop 归零，
 *    所以 children 的**第一个元素必须自带 mt: 1**，否则输入框浮动标签会被裁掉一半。
 */
import React from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, Button } from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import BusyButton from '@shared/components/BusyButton';
import { useT } from '../i18n';

export default function FormShell({
  open, onClose, title, children, busy = false, error = '', submitLabel, onSubmit, maxWidth = 'sm',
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
