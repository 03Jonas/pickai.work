/**
 * 改绑邮箱弹窗（账号管理）：验证码发到**新邮箱**验证归属后保存。
 * props: { open, account, onClose, onChanged(updatedUser) }
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Button, Alert, Typography, Stack,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import SendCodeButton from '@shared/components/SendCodeButton';
import BusyButton from '@shared/components/BusyButton';
import { api } from '../api';
import { useT } from '../i18n';

const RESEND_SECONDS = 60;

export default function ChangeEmailDialog({ open, account, onClose, onChanged }) {
  const t = useT();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (open) { setEmail(account?.email || ''); setCode(''); setInfo(''); setError(''); setCooldown(0); }
  }, [open, account]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const sendCode = async () => {
    setInfo(''); setError('');
    const mail = email.trim();
    if (!mail) { setError(t('email_required')); return; }
    setSending(true);
    try {
      const r = await api.sendEmailChangeCode(account.id, mail);
      if (!r.ok) { setError(r.error || t('unlock_send_fail')); return; }
      setCooldown(RESEND_SECONDS);
      setInfo(r.dev ? t('unlock_dev_code', { code: r.devCode }) : t('email_code_sent_new', { email: mail }));
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    setError('');
    if (!email.trim() || !code.trim()) { setError(t('unlock_fill_all')); return; }
    setBusy(true);
    try {
      const r = await api.setEmail(account.id, email.trim(), code.trim());
      if (!r.ok) { setError(r.error || t('email_change_fail')); return; }
      onChanged(r.user);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('email_change_title')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {t('email_change_hint', { username: account?.username || '' })}
        </Typography>
        {!!error && <ErrorAlert error={error} />}
        {!!info && <Alert severity="success" sx={{ mb: 2 }}>{info}</Alert>}
        <TextField
          label={t('email_new')} type="email" size="small" fullWidth sx={{ mb: 2 }}
          value={email} onChange={(e) => setEmail(e.target.value)}
          name="chg_email_new" autoComplete="off"
        />
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField label={t('unlock_email_code')} size="small" fullWidth value={code}
            onChange={(e) => setCode(e.target.value)} />
          <SendCodeButton variant="outlined" sending={sending} cooldown={cooldown} onSend={sendCode}
            labelSend={t('send_code_btn')} labelResend={(s) => t('resend_in_s', { s })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>{t('btn_cancel')}</Button>
        <BusyButton variant="contained" onClick={submit} busy={busy}>
          {t('email_change_save')}
        </BusyButton>
      </DialogActions>
    </Dialog>
  );
}
