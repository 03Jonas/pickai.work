/**
 * 登录/注册弹窗（游客模式点功能时弹出）
 * 双 tab：登录（用户名/邮箱 + 密码 + 图形验证码）/ 注册（邀请码 + 邮箱验证码 + 协议勾选）
 * 登录或注册成功 → onAuthed(user)，由 App 收尾（退出游客态 / BYOK 门禁）
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Dialog, DialogContent, Box, Typography, TextField, Button, Alert, CircularProgress,
  Tabs, Tab, InputAdornment, Stack, Checkbox, Link, Tooltip,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from './ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function AuthDialog({ open, brand, onAuthed, onClose }) {
  const t = useT();
  const [tab, setTab] = useState(0);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [codeHint, setCodeHint] = useState(null);
  const [captcha, setCaptcha] = useState(null);
  const [captchaInput, setCaptchaInput] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [legalDoc, setLegalDoc] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const loadCaptcha = useCallback(() => {
    api.getCaptcha().then((d) => { setCaptcha(d); setCaptchaInput(''); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (open) { setTab(0); setError(''); setCodeHint(null); loadCaptcha(); }
  }, [open, loadCaptcha]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = setInterval(() => setCountdown((n) => n - 1), 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  const sendCode = async () => {
    setCodeHint(null);
    if (!EMAIL_RE.test(email.trim())) { setCodeHint({ severity: 'warning', text: t('email_invalid') }); return; }
    setSending(true);
    try {
      const r = await api.sendEmailCode(email.trim());
      if (r.devCode) {
        setCodeHint({ severity: 'info', text: t('dev_code_hint', { code: r.devCode }) });
        setEmailCode(r.devCode);
      } else {
        setCodeHint({ severity: 'success', text: r.message || t('code_sent') });
      }
      setCountdown(60);
    } catch (err) {
      setCodeHint({ severity: 'error', text: err.message });
    } finally {
      setSending(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = tab === 0
        ? await api.login(username.trim(), password, captcha?.id, captchaInput.trim())
        : await api.register(username.trim(), email.trim(), emailCode.trim(), password, inviteCode.trim(), agreed);
      onAuthed(data.user);
    } catch (err) {
      setError(err.message);
      if (tab === 0) loadCaptcha();
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogContent sx={{ pt: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 800, color: 'primary.main', mb: 0.5 }}>
          {brand?.app_page_title || 'JAI · work'}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('guest_auth_tip')}</Typography>
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setError(''); setCodeHint(null); }} sx={{ mb: 2 }}>
          <Tab label={t('tab_login')} />
          <Tab label={t('tab_register')} />
        </Tabs>
        <ErrorAlert error={error} onClose={() => setError('')} />
        {tab === 1 && codeHint && <Alert severity={codeHint.severity} sx={{ mb: 2 }}>{codeHint.text}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField label={tab === 0 ? t('username_or_email') : t('username')} size="small" fullWidth sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)} required />
          {tab === 1 && (
            <TextField label={t('email')} type="email" size="small" fullWidth sx={{ mb: 2 }} required
              value={email} onChange={(e) => setEmail(e.target.value)}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <Button size="small" onClick={sendCode} disabled={sending || countdown > 0}
                      sx={{ whiteSpace: 'nowrap', minWidth: 96 }}>
                      {sending ? <CircularProgress size={16} /> : (countdown > 0 ? t('resend_in', { s: countdown }) : t('send_code'))}
                    </Button>
                  </InputAdornment>
                ),
              }} />
          )}
          {tab === 1 && (
            <TextField label={t('email_code')} size="small" fullWidth sx={{ mb: 2 }} required
              value={emailCode} onChange={(e) => setEmailCode(e.target.value)}
              inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
          )}
          <TextField label={tab === 0 ? t('password') : t('password_reg')} type="password" size="small" fullWidth sx={{ mb: 2 }}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {tab === 0 && (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
              <TextField label={t('captcha')} size="small" fullWidth required
                value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
                inputProps={{ maxLength: 4, autoCapitalize: 'characters' }} />
              <Tooltip title={t('captcha_refresh')}>
                <Box onClick={loadCaptcha} sx={{
                  flexShrink: 0, width: 128, height: 44, borderRadius: 2, cursor: 'pointer',
                  overflow: 'hidden', bgcolor: '#EEF1F5', '&:hover': { opacity: 0.85 },
                }}>
                  {captcha?.svg && (
                    <Box component="img"
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`}
                      alt={t('captcha')} sx={{ width: '100%', height: '100%', display: 'block' }} />
                  )}
                </Box>
              </Tooltip>
            </Stack>
          )}
          {tab === 1 && (
            <TextField label={t('invite_code')} size="small" fullWidth sx={{ mb: 2 }} required
              value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} />
          )}
          {tab === 1 && (
            <Stack direction="row" alignItems="flex-start" spacing={0.5} sx={{ mb: 2 }}>
              <Checkbox size="small" sx={{ p: 0.5, mt: -0.25 }} checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)} />
              <Typography variant="caption" color="text.secondary" sx={{ pt: 0.6 }}>
                {t('reg_agree_prefix')}
                <Link component="button" type="button" onClick={() => setLegalDoc({ title: t('doc_title_ua'), content: brand?.user_agreement || '' })} sx={{ mx: 0.25 }}>
                  {t('doc_title_ua')}
                </Link>
                {t('reg_agree_and')}
                <Link component="button" type="button" onClick={() => setLegalDoc({ title: t('doc_title_pp'), content: brand?.privacy_policy || '' })} sx={{ mx: 0.25 }}>
                  {t('doc_title_pp')}
                </Link>
              </Typography>
            </Stack>
          )}
          <Button type="submit" variant="contained" fullWidth disabled={loading || (tab === 1 && !agreed)}
            sx={{ py: 1, color: '#fff' }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : (tab === 0 ? t('login_btn') : t('register_btn'))}
          </Button>
        </Box>
      </DialogContent>

      {/* 协议全文弹窗 */}
      <Dialog open={!!legalDoc} onClose={() => setLegalDoc(null)} maxWidth="sm" fullWidth>
        <DialogContent sx={{ pt: 3 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1.5 }}>{legalDoc?.title}</Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, color: 'text.primary' }}>
            {legalDoc?.content || t('doc_empty')}
          </Typography>
          <Button variant="contained" fullWidth sx={{ mt: 2 }} onClick={() => { setAgreed(true); setLegalDoc(null); }}>
            {t('doc_agree_close')}
          </Button>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
