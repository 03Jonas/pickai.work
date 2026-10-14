/**
 * 解锁弹窗（双重验证）：管理员登录密码 + 发到当前管理员邮箱的验证码。
 * 用于工作流 / Skill 的解锁（锁定 = 自由操作，解锁 = 危险操作须验证身份）。
 * props: { open, target(资源显示名), onClose, onUnlocked, unlock(creds) => Promise }
 *   unlock 由调用方注入（工作流/Skill 各自的 api.unlockXxx）
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Button, Alert, Typography, InputAdornment, IconButton, Stack,
} from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import ErrorAlert from '@shared/components/ErrorAlert';
import SendCodeButton from '@shared/components/SendCodeButton';
import BusyButton from '@shared/components/BusyButton';
import { api } from '../api';
import { useT } from '../i18n';

const RESEND_SECONDS = 60;

export default function UnlockDialog({ open, target, onClose, onUnlocked, unlock }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [code, setCode] = useState('');
  const [info, setInfo] = useState('');      // 发码成功提示（含开发模式验证码回显）
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);   // 提交中
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (!open) { setPassword(''); setCode(''); setInfo(''); setError(''); setCooldown(0); setShowPwd(false); }
  }, [open]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const sendCode = async () => {
    setInfo(''); setError('');
    setSending(true);
    try {
      const r = await api.sendUnlockCode();
      if (!r.ok) { setError(r.error || t('unlock_send_fail')); return; }
      setCooldown(RESEND_SECONDS);
      setInfo(r.dev ? t('unlock_dev_code', { code: r.devCode }) : t('unlock_code_sent'));
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    setError('');
    if (!password || !code.trim()) { setError(t('unlock_fill_all')); return; }
    setBusy(true);
    try {
      const r = await unlock({ password, code: code.trim() });
      if (!r.ok) { setError(r.error || t('unlock_fail')); return; }
      onUnlocked();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('unlock_title')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {t('unlock_target', { target })}{t('unlock_hint')}
        </Typography>
        {!!error && <ErrorAlert error={error} />}
        {!!info && <Alert severity="success" sx={{ mb: 2 }}>{info}</Alert>}
        <TextField
          label={t('unlock_admin_pwd')} type={showPwd ? 'text' : 'password'} size="small"
          fullWidth sx={{ mb: 2 }} value={password} autoFocus
          onChange={(e) => setPassword(e.target.value)}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton size="small" onClick={() => setShowPwd((v) => !v)} edge="end">
                  {showPwd ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                </IconButton>
              </InputAdornment>
            ),
          }}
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
          {t('unlock_confirm')}
        </BusyButton>
      </DialogActions>
    </Dialog>
  );
}
