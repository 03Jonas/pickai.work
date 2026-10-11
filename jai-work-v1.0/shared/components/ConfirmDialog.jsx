/**
 * ConfirmDialog + useConfirm · 公共层
 *
 * 收编散落各页的 window.confirm（原生弹窗与 MUI 视觉脱节）与手写确认 Dialog。
 * promise 风格：调用处把 `if (!window.confirm(msg)) return;` 换成
 * `if (!(await confirm({ message: msg, danger: true }))) return;` 即可，函数改 async。
 *
 * 用法（页面内）：
 *   const [confirmDialog, confirm] = useConfirm();
 *   const doDelete = async () => {
 *     if (!(await confirm({ title: t('delete'), message: t('del_confirm'), danger: true }))) return;
 *     ...
 *   };
 *   return (<> ... {confirmDialog} ...</>);
 */
import React, { useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, DialogContentText,
  Button,
} from '@mui/material';
import { useT } from '../i18n';

export function useConfirm() {
  const [state, setState] = useState(null); // { title?, message, danger?, confirmLabel?, resolve }
  // 兼容两种调用：对象 { title, message, danger, confirmLabel } 或纯字符串消息（2026-10-11：
  // 早前调用方多传字符串，展开后 title/message 均为空 → 弹窗空白，故在此归一化）
  const confirm = (opts) => new Promise((resolve) => setState(
    typeof opts === 'string' ? { message: opts, resolve } : { ...(opts || {}), resolve }));
  const finish = (result) => { if (state && state.resolve) state.resolve(result); setState(null); };
  const dialog = state ? (
    <ConfirmDialog
      open title={state.title} message={state.message}
      danger={state.danger} confirmLabel={state.confirmLabel}
      onConfirm={() => finish(true)} onClose={() => finish(false)}
    />
  ) : null;
  return [dialog, confirm];
}

export default function ConfirmDialog({ open, title, message, danger, confirmLabel, onConfirm, onClose }) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      {title ? <DialogTitle sx={{ fontWeight: 700 }}>{title}</DialogTitle> : null}
      <DialogContent>
        <DialogContentText sx={{ whiteSpace: 'pre-wrap' }}>{message}</DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{t('btn_cancel')}</Button>
        <Button
          variant="contained" color={danger ? 'error' : 'primary'} onClick={onConfirm}
        >
          {confirmLabel || t('btn_confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
