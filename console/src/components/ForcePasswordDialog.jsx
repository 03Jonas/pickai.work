/**
 * pickai.work 业务中台 · 首登强制改密（V2.0 M3-05）
 *
 * 触发：终端平台下发 admin 模板 / 重置口令后，实例把该账号标记 must_change_password=1；
 *      中台登录后 `user.mustChangePassword` 为真即弹出本弹窗。
 * 语义：**不可关闭**（无取消按钮、Esc / 点遮罩均不关）——改完密码才放行，之后标记清零。
 */
import React, { useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Stack, Button, Alert,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function ForcePasswordDialog({ onDone }) {
  const t = useT();
  const [form, setForm] = useState({ oldPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!form.oldPassword) { setError(t('pwd_err_old')); return; }
    if (String(form.newPassword || '').length < 8) { setError(t('pwd_err_len')); return; }
    if (form.newPassword !== form.confirm) { setError(t('pwd_err_mismatch')); return; }
    setBusy(true);
    try {
      await api.changePassword(form.oldPassword, form.newPassword);
      if (onDone) onDone();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open disableEscapeKeyDown onClose={() => {}} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('pwd_force_title')}</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mt: 1, mb: 2 }}>{t('pwd_force_hint')}</Alert>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField label={t('pwd_f_old')} type="password" size="small" autoFocus fullWidth
            autoComplete="current-password" value={form.oldPassword}
            onChange={(e) => setForm({ ...form, oldPassword: e.target.value })} />
          <TextField label={t('pwd_f_new')} type="password" size="small" fullWidth
            autoComplete="new-password" value={form.newPassword}
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
          <TextField label={t('pwd_f_confirm')} type="password" size="small" fullWidth
            autoComplete="new-password" value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="contained" onClick={submit} disabled={busy}>{t('pwd_force_submit')}</Button>
      </DialogActions>
    </Dialog>
  );
}
