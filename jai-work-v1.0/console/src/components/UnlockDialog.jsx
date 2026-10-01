/**
 * 解锁弹窗（双重验证）：管理员登录密码 + 发到当前管理员邮箱的验证码。
 * 用于工作流 / Skill 的解锁（锁定 = 自由操作，解锁 = 危险操作须验证身份）。
 * props: { open, target(资源显示名), onClose, onUnlocked, unlock(creds) => Promise }
 *   unlock 由调用方注入（工作流/Skill 各自的 api.unlockXxx）
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Button, Alert, Typography, CircularProgress, InputAdornment, IconButton, Stack,
} from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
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
        {!!error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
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
          <Button variant="outlined" sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
            disabled={sending || cooldown > 0} onClick={sendCode}>
            {sending ? <CircularProgress size={16} /> : (cooldown > 0 ? t('resend_in_s', { s: cooldown }) : t('send_code_btn'))}
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>{t('btn_cancel')}</Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          {busy ? <CircularProgress size={18} /> : t('unlock_confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
