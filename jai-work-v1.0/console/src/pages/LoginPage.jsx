/**
 * JAI-work 业务中台 · 登录页
 *
 * 三种入口（2026-10-05 扩展，与用户端一致）：
 *   ① 密码登录：账号 + 密码 + 图形验证码
 *   ② 邮箱验证码登录：邮箱 + 邮箱验证码（**不需要图形验证码**——邮箱码本身即凭证）
 *   ③ 忘记密码：邮箱 + 邮箱验证码 + 新密码（弹窗；成功后回登录态，不自动登录）
 *
 * 验证码按用途分桶（register / login / reset）在服务端隔离，三者互不通用；
 * 两处发码共用 useCountdown 管倒计时，各自独立的 sending/hint 状态避免互相串味。
 * 品牌背景图 / 页面标题来自品牌管理配置（brand 可为 null，用默认）。
 */
import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, CircularProgress, IconButton,
  Tooltip, Stack, Menu, ListItemButton, ListItemIcon, ListItemText,
  Dialog, DialogContent, DialogActions, Link, InputAdornment,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import SendCodeButton from '@shared/components/SendCodeButton';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { api } from '../api';
import { LANGS, useT, getLang, setLang } from '../i18n';
import FlagIcon from '@shared/components/FlagIcon';
import { DEF_COPYRIGHT, DEF_ICP } from './BrandPage';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 验证码倒计时（登录码 / 忘记密码两处发码共用） */
function useCountdown() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n <= 0) return undefined;
    const timer = setInterval(() => setN((v) => v - 1), 1000);
    return () => clearInterval(timer);
  }, [n]);
  return [n, setN];
}

/** 语言切换按钮（右上角，主题切换旁；登录背景图上图标用白色保证可读） */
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

export default function LoginPage({ onLogin, brand, mode = 'light', onToggleMode }) {
  const t = useT();
  const [loginMode, setLoginMode] = useState('pwd'); // 'pwd' 密码 | 'code' 邮箱验证码
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [captcha, setCaptcha] = useState(null);   // { id, svg }
  const [captchaInput, setCaptchaInput] = useState('');

  // ---- 邮箱验证码登录 ----
  const [lcEmail, setLcEmail] = useState('');
  const [lcCode, setLcCode] = useState('');
  const [lcSending, setLcSending] = useState(false);
  const [lcCountdown, setLcCountdown] = useCountdown();
  const [lcHint, setLcHint] = useState(null);

  // ---- 忘记密码弹窗 ----
  const [forgotOpen, setForgotOpen] = useState(false);
  const [fgEmail, setFgEmail] = useState('');
  const [fgCode, setFgCode] = useState('');
  const [fgPwd, setFgPwd] = useState('');
  const [fgPwd2, setFgPwd2] = useState('');
  const [fgSending, setFgSending] = useState(false);
  const [fgCountdown, setFgCountdown] = useCountdown();
  const [fgHint, setFgHint] = useState(null);
  const [fgErr, setFgErr] = useState('');
  const [fgLoading, setFgLoading] = useState(false);

  const loginBg = brand?.console_login_bg || '/api/uploads/wallpaper-01-tile.jpg';
  const pageTitle = brand?.console_page_title || '业务中台';
  const sub = brand?.console_slogan || '业务管理后台';

  // 图形验证码：进入/失败后刷新（邮箱验证码登录不需要）
  const loadCaptcha = React.useCallback(() => {
    api.getCaptcha().then((d) => { setCaptcha(d); setCaptchaInput(''); }).catch(() => {});
  }, []);
  useEffect(() => { if (loginMode === 'pwd') loadCaptcha(); }, [loginMode, loadCaptcha]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const data = loginMode === 'code'
        ? await api.loginByCode(lcEmail.trim(), lcCode.trim())
        : await api.login(username.trim(), password, captcha?.id, captchaInput.trim());
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
      if (loginMode === 'pwd') loadCaptcha(); // 图形验证码一次性，失败即换图
    } finally {
      setLoading(false);
    }
  };

  /** 发登录验证码 */
  const sendLoginCode = async () => {
    setLcHint(null);
    if (!EMAIL_RE.test(lcEmail.trim())) { setLcHint({ severity: 'warning', text: t('email_invalid') }); return; }
    setLcSending(true);
    try {
      const r = await api.sendEmailCode(lcEmail.trim(), 'login');
      if (r.devCode) {
        setLcHint({ severity: 'info', text: t('dev_code_hint', { code: r.devCode }) });
        setLcCode(r.devCode);
      } else {
        setLcHint({ severity: 'success', text: r.message || t('code_sent') });
      }
      setLcCountdown(60);
    } catch (err) {
      setLcHint({ severity: 'error', text: err.message });
    } finally {
      setLcSending(false);
    }
  };

  /** 忘记密码：发重置验证码 */
  const sendFgCode = async () => {
    setFgHint(null);
    if (!EMAIL_RE.test(fgEmail.trim())) { setFgHint({ severity: 'warning', text: t('email_invalid') }); return; }
    setFgSending(true);
    try {
      const r = await api.sendEmailCode(fgEmail.trim(), 'reset');
      if (r.devCode) {
        setFgHint({ severity: 'info', text: t('dev_code_hint', { code: r.devCode }) });
        setFgCode(r.devCode);
      } else {
        setFgHint({ severity: 'success', text: r.message || t('code_sent') });
      }
      setFgCountdown(60);
    } catch (err) {
      setFgHint({ severity: 'error', text: err.message });
    } finally {
      setFgSending(false);
    }
  };

  const openForgot = () => { setFgErr(''); setFgHint(null); setForgotOpen(true); };

  const submitForgot = async (e) => {
    e.preventDefault();
    setFgErr('');
    if (fgPwd !== fgPwd2) { setFgErr(t('forgot_pwd_mismatch')); return; }
    setFgLoading(true);
    try {
      await api.forgotPassword(fgEmail.trim(), fgCode.trim(), fgPwd);
      setForgotOpen(false);
      setFgEmail(''); setFgCode(''); setFgPwd(''); setFgPwd2(''); setFgHint(null);
      setError('');
      setLoginMode('pwd');
      setNotice(t('forgot_ok'));
    } catch (err) {
      setFgErr(err.message);
    } finally {
      setFgLoading(false);
    }
  };

  return (
    <Box sx={{
      position: 'relative',
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      p: 2,
      ...(loginBg ? {
        backgroundImage: `url(${loginBg})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      } : { bgcolor: 'background.default' }),
    }}>
      {/* 主题/语言切换（登录页也可一键切换，选择全局持久化） */}
      <Tooltip title={mode === 'light' ? t('theme_to_dark') : t('theme_to_light')}>
        <IconButton
          onClick={onToggleMode}
          sx={{ position: 'absolute', top: 16, right: 16, zIndex: 2, color: '#fff' }}
        >
          {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
        </IconButton>
      </Tooltip>
      <LangSwitch />
      {/* 背景图上的遮罩，保证登录卡可读 */}
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.3)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 400, borderRadius: '14px', border: '1px solid', borderColor: 'divider', position: 'relative', zIndex: 1 }}>
        <Box component="img" src={brand?.console_logo || '/api/uploads/logo.png'} alt="logo"
          sx={{ display: 'block', width: 96, height: 96, borderRadius: '8px', objectFit: 'contain', mb: 1, mx: 'auto' }} />
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, textAlign: 'center' }}>{pageTitle}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, textAlign: 'center' }}>
          {sub} · {t('login_admin_entry')}
        </Typography>

        {/* 登录方式切换 */}
        <ToggleButtonGroup
          exclusive size="small" fullWidth value={loginMode}
          onChange={(_, v) => { if (v) { setLoginMode(v); setError(''); setNotice(''); } }}
          sx={{ mb: 2 }}
        >
          <ToggleButton value="pwd" sx={{ py: 0.6, fontSize: 13 }}>{t('login_mode_pwd')}</ToggleButton>
          <ToggleButton value="code" sx={{ py: 0.6, fontSize: 13 }}>{t('login_mode_code')}</ToggleButton>
        </ToggleButtonGroup>

        {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
        {error && <ErrorAlert error={error} />}
        {loginMode === 'code' && lcHint && <Alert severity={lcHint.severity} sx={{ mb: 2 }}>{lcHint.text}</Alert>}

        <Box component="form" onSubmit={submit}>
          {loginMode === 'pwd' ? (
            <>
              <TextField
                label={t('username')} fullWidth size="small" sx={{ mb: 2 }} autoComplete="username"
                value={username} onChange={(e) => setUsername(e.target.value)}
                autoFocus required
              />
              <TextField
                label={t('password')} type="password" fullWidth size="small" sx={{ mb: 2 }} autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)}
                required
              />
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
                <TextField
                  label={t('captcha')} fullWidth size="small" required autoComplete="off"
                  placeholder={t('captcha_ph')}
                  value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
                  inputProps={{ maxLength: 4, autoCapitalize: 'characters' }}
                />
                <Tooltip title={t('captcha_refresh')}>
                  <Box onClick={loadCaptcha} sx={{
                    flexShrink: 0, width: 128, height: 44, borderRadius: '8px', cursor: 'pointer',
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
            </>
          ) : (
            <>
              <TextField label={t('email')} type="email" fullWidth size="small" sx={{ mb: 2 }} required autoComplete="email"
                value={lcEmail} onChange={(e) => setLcEmail(e.target.value)}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <SendCodeButton size="small" sending={lcSending} cooldown={lcCountdown} onSend={sendLoginCode}
                        labelSend={t('send_code')} labelResend={(s) => t('resend_in', { s })} sx={{ minWidth: 96 }} />
                    </InputAdornment>
                  ),
                }} />
              <TextField label={t('email_code')} size="small" fullWidth sx={{ mb: 3 }} required autoComplete="one-time-code"
                value={lcCode} onChange={(e) => setLcCode(e.target.value)}
                inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
            </>
          )}
          <Button type="submit" variant="contained" fullWidth disabled={loading}
            sx={{ py: 1, color: '#fff', '&.Mui-disabled': { color: 'rgba(255,255,255,0.7)' } }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : t('login_btn')}
          </Button>
        </Box>

        {/* 忘记密码入口（两种方式都保留，避免用户找不到） */}
        <Box sx={{ mt: 1.5, textAlign: 'center' }}>
          <Link component="button" type="button" variant="caption" onClick={openForgot} sx={{ verticalAlign: 'baseline' }}>
            {t('forgot_link')}
          </Link>
        </Box>
      </Paper>

      {/* 忘记密码弹窗：邮箱 + 验证码 + 新密码（成功后回登录态，不自动登录） */}
      <Dialog open={forgotOpen} onClose={fgLoading ? undefined : () => setForgotOpen(false)} maxWidth="xs" fullWidth>
        <Box component="form" onSubmit={submitForgot} autoComplete="off">
          <DialogContent sx={{ pt: 3 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>{t('forgot_title')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('forgot_hint')}</Typography>
            <Box sx={{ mt: 2 }}>
              {fgHint && <Alert severity={fgHint.severity} sx={{ mb: 2 }}>{fgHint.text}</Alert>}
              {fgErr && <ErrorAlert error={fgErr} />}
              <TextField label={t('email')} type="email" size="small" fullWidth sx={{ mb: 2 }} required autoComplete="off"
                value={fgEmail} onChange={(e) => setFgEmail(e.target.value)}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <SendCodeButton size="small" sending={fgSending} cooldown={fgCountdown} onSend={sendFgCode}
                        labelSend={t('send_code')} labelResend={(s) => t('resend_in', { s })} sx={{ minWidth: 96 }} />
                    </InputAdornment>
                  ),
                }} />
              <TextField label={t('email_code')} size="small" fullWidth sx={{ mb: 2 }} required autoComplete="one-time-code"
                value={fgCode} onChange={(e) => setFgCode(e.target.value)}
                inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
              <TextField label={t('forgot_new_pwd')} type="password" size="small" fullWidth sx={{ mb: 2 }} required autoComplete="new-password"
                helperText={t('forgot_pwd_rule')}
                value={fgPwd} onChange={(e) => setFgPwd(e.target.value)} />
              <TextField label={t('forgot_new_pwd2')} type="password" size="small" fullWidth required autoComplete="new-password"
                value={fgPwd2} onChange={(e) => setFgPwd2(e.target.value)} />
            </Box>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setForgotOpen(false)} disabled={fgLoading}>{t('btn_cancel')}</Button>
            <Button type="submit" variant="contained" disabled={fgLoading}>
              {fgLoading ? <CircularProgress size={18} color="inherit" /> : t('forgot_submit')}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      {/* 底部版权信息 + 备案号（品牌管理配置，白色小字居中，各占一行） */}
      <Box sx={{
        position: 'absolute', left: 0, right: 0, bottom: 8, zIndex: 2,
        textAlign: 'center', fontSize: 12, color: '#fff', px: 2,
      }}>
        <Box component="div">{brand?.footer_copyright || DEF_COPYRIGHT}</Box>
        <Box component="div">{brand?.footer_icp || DEF_ICP}</Box>
      </Box>
    </Box>
  );
}
