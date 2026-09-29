/**
 * JAI-work 用户端 · 登录/邀请码注册页（未登录强制展示）
 * 注册：用户名 + 邮箱 + 邮箱验证码 + 密码 + 邀请码（验证码 60s 重发冷却）
 * 登录成功即进入主流程；新注册用户 byokRequired=true，App 侧会弹出 API Key 绑定门禁。
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, CircularProgress, Tabs, Tab,
  IconButton, Tooltip, InputAdornment, Stack, Menu, ListItemButton, ListItemIcon, ListItemText,
  Checkbox, Link, Dialog, DialogContent,
} from '@mui/material';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { api } from '../api';
import { LANGS, useT, getLang, setLang } from '../i18n';
import FlagIcon from '../components/FlagIcon';
import { ErrorAlert } from '../components/ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 语言切换按钮（右上角，主题切换旁；登录背景图上图标用白色 + 投影保证可读） */
function LangSwitch() {
  const t = useT();
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Tooltip title={t('lang_title')}>
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} sx={{ position: 'absolute', top: 16, right: 56, zIndex: 2, color: '#fff' }}>
          <LanguageOutlinedIcon />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {LANGS.map((l) => (
          <ListItemButton key={l.code} onClick={() => { setLang(l.code); setAnchor(null); }}>
            <ListItemIcon>{getLang() === l.code ? <CheckIcon fontSize="small" /> : <Box sx={{ width: 20 }} />}</ListItemIcon>
            <Stack direction="row" spacing={1} alignItems="center">
              <FlagIcon code={l.code} />
              <ListItemText primary={l.label} />
            </Stack>
          </ListItemButton>
        ))}
      </Menu>
    </>
  );
}

export default function LoginPage({ brand, onLogin, onGuest, mode = 'light', onToggleMode }) {
  const t = useT();
  const [tab, setTab] = useState(0); // 0=登录 1=注册
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [codeHint, setCodeHint] = useState(null); // {severity, text} 发码结果提示
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [captcha, setCaptcha] = useState(null);   // { id, svg }
  const [captchaInput, setCaptchaInput] = useState('');
  const [devStamp, setDevStamp] = useState('');   // 开发标记：dev server 启动时刻（判断页面是否最新）
  const [agreed, setAgreed] = useState(false);    // 注册协议勾选
  const [legalDoc, setLegalDoc] = useState(null); // { title, content } 协议全文弹窗
  // 开发期取探针时间（仅 DEV；生产不请求）
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    fetch('/__stamp', { cache: 'no-store' })
      .then((r) => r.json()).then((d) => setDevStamp(d.start)).catch(() => {});
  }, []);
  const loginBg = brand?.app_login_bg || '/api/uploads/wallpaper-02-orange.jpg';
  const title = brand?.app_page_title || 'JAI · work';

  // 图形验证码：登录 tab 进入/失败后刷新
  const loadCaptcha = useCallback(() => {
    api.getCaptcha().then((d) => { setCaptcha(d); setCaptchaInput(''); }).catch(() => {});
  }, []);
  useEffect(() => { if (tab === 0) loadCaptcha(); }, [tab, loadCaptcha]);

  // 验证码倒计时
  useEffect(() => {
    if (countdown <= 0) return undefined;
    const t = setInterval(() => setCountdown((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, [countdown]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = tab === 0
        ? await api.login(username.trim(), password, captcha?.id, captchaInput.trim())
        : await api.register(username.trim(), email.trim(), emailCode.trim(), password, inviteCode.trim(), agreed);
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
      if (tab === 0) loadCaptcha(); // 验证码一次性，失败即换图
    } finally {
      setLoading(false);
    }
  };

  const sendCode = async () => {
    setCodeHint(null);
    if (!EMAIL_RE.test(email.trim())) { setCodeHint({ severity: 'warning', text: t('email_invalid') }); return; }
    setSending(true);
    try {
      const r = await api.sendEmailCode(email.trim());
      if (r.devCode) {
        setCodeHint({ severity: 'info', text: t('dev_code_hint', { code: r.devCode }) });
        setEmailCode(r.devCode); // 体验环境自动回填，减少复制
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

  return (
    <Box sx={{
      position: 'relative',
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2,
      ...(loginBg ? {
        backgroundImage: `url(${loginBg})`, backgroundSize: 'cover', backgroundPosition: 'center',
      } : { bgcolor: 'background.default' }),
    }}>
      {/* 主题/语言切换（登录页也可一键切换，选择全局持久化） */}
      <Tooltip title={mode === 'light' ? t('theme_to_dark') : t('theme_to_light')}>
        <IconButton onClick={onToggleMode} sx={{ position: 'absolute', top: 16, right: 16, zIndex: 2, color: '#fff' }}>
          {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
        </IconButton>
      </Tooltip>
      <LangSwitch />
      {/* 开发标记：与服务重启时间对不上 = 浏览器拿的是旧代码（仅开发期显示） */}
      {import.meta.env.DEV && (
        <Typography sx={{
          position: 'absolute', left: 14, bottom: 12, zIndex: 2,
          fontSize: 11, color: 'rgba(255,255,255,0.7)', fontFamily: 'monospace',
        }}>
          dev server {devStamp || '…'}
        </Typography>
      )}
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.3)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 400, borderRadius: 3, position: 'relative', zIndex: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
          <Box component="img" src={brand?.app_logo || '/api/uploads/logo.png'} alt="logo"
            sx={{ width: 28, height: 28, borderRadius: 1, objectFit: 'contain' }} />
          <Typography variant="h5" sx={{ fontWeight: 800, color: 'primary.main', letterSpacing: '-0.5px' }}>
            {title}
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{brand?.app_slogan || '不着一码，尽得风流'}</Typography>
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setError(''); setCodeHint(null); }} sx={{ mb: 2 }}>
          <Tab label={t('tab_login')} />
          <Tab label={t('tab_register')} />
        </Tabs>
        {error && <ErrorAlert error={error} />}
        {tab === 1 && codeHint && <Alert severity={codeHint.severity} sx={{ mb: 2 }}>{codeHint.text}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField label={tab === 0 ? t('username_or_email') : t('username')} size="small" fullWidth sx={{ mb: 2 }}
            placeholder={tab === 0 ? t('username_or_email_ph') : undefined}
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          {tab === 1 && (
            <>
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
              <TextField label={t('email_code')} size="small" fullWidth sx={{ mb: 2 }} required
                value={emailCode} onChange={(e) => setEmailCode(e.target.value)}
                inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
            </>
          )}
          <TextField label={tab === 0 ? t('password') : t('password_reg')} type="password" size="small" fullWidth
            sx={{ mb: 2 }}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {tab === 0 && (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
              <TextField label={t('captcha')} size="small" fullWidth required
                placeholder={t('captcha_ph')}
                value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
                inputProps={{ maxLength: 4, autoCapitalize: 'characters' }} />
              <Tooltip title={t('captcha_refresh')}>
                <Box onClick={loadCaptcha} sx={{
                  flexShrink: 0, width: 128, height: 44, borderRadius: 2, cursor: 'pointer',
                  overflow: 'hidden', bgcolor: '#EEF1F5',
                  '&:hover': { opacity: 0.85 }, transition: 'opacity 0.15s',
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
            <TextField label={t('invite_code')} size="small" fullWidth sx={{ mb: 2 }}
              value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} required />
          )}
          {tab === 1 && (
            <Stack direction="row" alignItems="flex-start" spacing={0.5} sx={{ mb: 3 }}>
              <Checkbox size="small" sx={{ p: 0.5, mt: -0.25 }} checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)} />
              <Typography variant="caption" color="text.secondary" sx={{ pt: 0.6 }}>
                {t('reg_agree_prefix')}
                <Link component="button" type="button" onClick={() => setLegalDoc({ title: t('doc_title_ua'), content: brand?.user_agreement || '' })} sx={{ mx: 0.25, verticalAlign: 'baseline' }}>
                  {t('doc_title_ua')}
                </Link>
                {t('reg_agree_and')}
                <Link component="button" type="button" onClick={() => setLegalDoc({ title: t('doc_title_pp'), content: brand?.privacy_policy || '' })} sx={{ mx: 0.25, verticalAlign: 'baseline' }}>
                  {t('doc_title_pp')}
                </Link>
              </Typography>
            </Stack>
          )}
          <Button type="submit" variant="contained" fullWidth disabled={loading || (tab === 1 && !agreed)}
            sx={(t) => ({
              py: 1, color: '#fff',
              // 登录 = 青绿（跟随主题 containedPrimary）；注册 = 品牌橙（区分两个动作）
              ...(tab === 1 && t.palette.mode === 'light'
                ? { bgcolor: '#FF6633', '&:hover': { bgcolor: '#E64D1F' } }
                : tab === 1
                  ? { bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' } }
                  : {}),
            })}>
            {loading ? <CircularProgress size={20} color="inherit" /> : (tab === 0 ? t('login_btn') : t('register_btn'))}
          </Button>
        </Box>
        {tab === 1 && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2, textAlign: 'center' }}>
            {t('register_hint')}
          </Typography>
        )}
        {onGuest && (
          <Button fullWidth variant="text" size="small" sx={{ mt: 1.5 }}
            onClick={() => { setTab(0); onGuest(); }}>
            {t('guest_enter')}
          </Button>
        )}
      </Paper>

      {/* 协议全文弹窗（内容来自中台·品牌管理） */}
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
    </Box>
  );
}


