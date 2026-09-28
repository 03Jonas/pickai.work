/**
 * JAI-work 用户端 · 登录/邀请码注册页（未登录强制展示）
 * 注册：用户名 + 邮箱 + 邮箱验证码 + 密码 + 邀请码（验证码 60s 重发冷却）
 * 登录成功即进入主流程；新注册用户 byokRequired=true，App 侧会弹出 API Key 绑定门禁。
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, CircularProgress, Tabs, Tab,
  IconButton, Tooltip, InputAdornment, Stack,
} from '@mui/material';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { api } from '../api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function LoginPage({ brand, onLogin, mode = 'light', onToggleMode }) {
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
        : await api.register(username.trim(), email.trim(), emailCode.trim(), password, inviteCode.trim());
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
    if (!EMAIL_RE.test(email.trim())) { setCodeHint({ severity: 'warning', text: '请先填写正确的邮箱地址' }); return; }
    setSending(true);
    try {
      const r = await api.sendEmailCode(email.trim());
      if (r.devCode) {
        setCodeHint({ severity: 'info', text: `开发模式（未配置邮件服务），验证码：${r.devCode}` });
        setEmailCode(r.devCode); // 体验环境自动回填，减少复制
      } else {
        setCodeHint({ severity: 'success', text: r.message || '验证码已发送，请查收邮箱' });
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
      {/* 主题切换（登录页也可一键切换，选择全局持久化） */}
      <Tooltip title={mode === 'light' ? '切换到深夜模式' : '切换到正常模式'}>
        <IconButton onClick={onToggleMode} sx={{ position: 'absolute', top: 16, right: 16, zIndex: 2 }}>
          {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
        </IconButton>
      </Tooltip>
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
          <Tab label="登录" />
          <Tab label="邀请码注册" />
        </Tabs>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {tab === 1 && codeHint && <Alert severity={codeHint.severity} sx={{ mb: 2 }}>{codeHint.text}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField label={tab === 0 ? '用户名或邮箱' : '用户名'} size="small" fullWidth sx={{ mb: 2 }}
            placeholder={tab === 0 ? '注册时的用户名或邮箱均可' : undefined}
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          {tab === 1 && (
            <>
              <TextField label="邮箱" type="email" size="small" fullWidth sx={{ mb: 2 }} required
                value={email} onChange={(e) => setEmail(e.target.value)}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <Button size="small" onClick={sendCode} disabled={sending || countdown > 0}
                        sx={{ whiteSpace: 'nowrap', minWidth: 96 }}>
                        {sending ? <CircularProgress size={16} /> : (countdown > 0 ? `${countdown}s 后重发` : '发送验证码')}
                      </Button>
                    </InputAdornment>
                  ),
                }} />
              <TextField label="邮箱验证码" size="small" fullWidth sx={{ mb: 2 }} required
                value={emailCode} onChange={(e) => setEmailCode(e.target.value)}
                inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
            </>
          )}
          <TextField label={tab === 0 ? '密码' : '密码（至少 6 位）'} type="password" size="small" fullWidth
            sx={{ mb: 2 }}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {tab === 0 && (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
              <TextField label="图形验证码" size="small" fullWidth required
                placeholder="不区分大小写"
                value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
                inputProps={{ maxLength: 4, autoCapitalize: 'characters' }} />
              <Tooltip title="看不清？点击刷新">
                <Box onClick={loadCaptcha} sx={{
                  flexShrink: 0, width: 128, height: 44, borderRadius: 2, cursor: 'pointer',
                  overflow: 'hidden', bgcolor: '#EEF1F5',
                  '&:hover': { opacity: 0.85 }, transition: 'opacity 0.15s',
                }}>
                  {captcha?.svg && (
                    <Box component="img"
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`}
                      alt="图形验证码" sx={{ width: '100%', height: '100%', display: 'block' }} />
                  )}
                </Box>
              </Tooltip>
            </Stack>
          )}
          {tab === 1 && (
            <TextField label="邀请码" size="small" fullWidth sx={{ mb: 3 }}
              value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} required />
          )}
          <Button type="submit" variant="contained" fullWidth disabled={loading}
            sx={{ py: 1, color: '#fff', '&.Mui-disabled': { color: 'rgba(255,255,255,0.7)' } }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : (tab === 0 ? '登录' : '注册并登录')}
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2, textAlign: 'center' }}>
          {tab === 0
            ? '登录后才能创建应用，项目会保存在「我的应用」随时回来查看'
            : '注册需邀请码 + 邮箱验证码；注册后需绑定 API Key 才能开始创建应用'}
        </Typography>
      </Paper>
    </Box>
  );
}
