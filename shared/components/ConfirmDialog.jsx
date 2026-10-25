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
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, DialogContentText,
  Button, TextField, CircularProgress,
} from '@mui/material';
import { useT } from '../i18n';

export function useConfirm() {
  const [state, setState] = useState(null); // { title?, message, danger?, confirmLabel?, resolve, ...透传 }
  // 兼容两种调用：对象 { title, message, danger, confirmLabel } 或纯字符串消息（2026-10-11：
  // 早前调用方多传字符串，展开后 title/message 均为空 → 弹窗空白，故在此归一化）
  const confirm = (opts) => new Promise((resolve) => setState(
    typeof opts === 'string' ? { message: opts, resolve } : { ...(opts || {}), resolve }));
  const finish = (result) => { if (state && state.resolve) state.resolve(result); setState(null); };
  const dialog = state ? (
    <ConfirmDialog
      open title={state.title} message={state.message}
      danger={state.danger} confirmLabel={state.confirmLabel} cancelLabel={state.cancelLabel}
      warning={state.warning} onConfirm={() => finish(true)} onClose={() => finish(false)}
    />
  ) : null;
  return [dialog, confirm];
}

/**
 * 确认弹窗（受控组件；轻量确认用上面的 useConfirm）。
 *
 * @param {node|string} message     说明文案（支持 node —— 例如带 <Link> 的多段说明）
 * @param {node}        [warning]   message 下方的警示块（通常 <Alert severity="warning">，2026-10-25 补）
 * @param {string}      [requireText] 防误操作：需手动输入这段文字（完全一致）确认按钮才可用（2026-10-25 补）
 * @param {string}      [requireLabel] requireText 输入框 label
 * @param {string}      [requirePlaceholder] requireText 输入框 placeholder
 * @param {boolean}     [busy]      确认进行中：按钮转圈、取消/关闭一并禁用（2026-10-25 补）
 */
export default function ConfirmDialog({
  open, title, message, danger, confirmLabel, cancelLabel,
  warning, requireText, requireLabel, requirePlaceholder, busy,
  onConfirm, onClose,
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  // 弹窗每次打开都清空已输入的确认文字（上一次的残留不该算数）
  useEffect(() => { if (open) setTyped(''); }, [open]);
  const matched = !requireText || typed.trim() === String(requireText);

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      {title ? <DialogTitle sx={{ fontWeight: 700 }}>{title}</DialogTitle> : null}
      <DialogContent>
        <DialogContentText sx={{ whiteSpace: 'pre-wrap' }}>{message}</DialogContentText>
        {warning}
        {requireText ? (
          <TextField
            size="small" fullWidth sx={{ mt: 2 }}
            label={requireLabel}
            placeholder={requirePlaceholder || requireText}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
          />
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>{cancelLabel || t('btn_cancel')}</Button>
        <Button
          variant="contained" color={danger ? 'error' : 'primary'} onClick={onConfirm}
          disabled={busy || !matched}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {confirmLabel || t('btn_confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
