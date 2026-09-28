import React, { useState, useEffect, useCallback } from 'react';
import { Box, Paper, Typography, TextField, Button, Alert, CircularProgress, IconButton, Tooltip, Stack } from '@mui/material';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { api } from '../api';

/** 中台登录页：品牌背景图 / 页面标题来自品牌管理配置（brand 可为 null，用默认） */
export default function LoginPage({ onLogin, brand, mode = 'light', onToggleMode }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [captcha, setCaptcha] = useState(null);   // { id, svg }
  const [captchaInput, setCaptchaInput] = useState('');
  const loginBg = brand?.console_login_bg || '/api/uploads/wallpaper-01-tile.jpg';
  const pageTitle = brand?.console_page_title || 'JAI·work 业务中台';
  const sub = brand?.console_slogan || '业务管理后台';

  // 图形验证码：进入/失败后刷新
  const loadCaptcha = useCallback(() => {
    api.getCaptcha().then((d) => { setCaptcha(d); setCaptchaInput(''); }).catch(() => {});
  }, []);
  useEffect(() => { loadCaptcha(); }, [loadCaptcha]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await api.login(username.trim(), password, captcha?.id, captchaInput.trim());
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
      loadCaptcha(); // 验证码一次性，失败即换图
    } finally {
      setLoading(false);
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
      {/* 主题切换（登录页也可一键切换，选择全局持久化） */}
      <Tooltip title={mode === 'light' ? '切换到深夜模式' : '切换到正常模式'}>
        <IconButton
          onClick={onToggleMode}
          sx={{ position: 'absolute', top: 16, right: 16, zIndex: 2 }}
        >
          {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
        </IconButton>
      </Tooltip>
      {/* 背景图上的遮罩，保证登录卡可读 */}
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.3)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 380, borderRadius: 3, border: '1px solid', borderColor: 'divider', position: 'relative', zIndex: 1 }}>
        <Box component="img" src={brand?.console_logo || '/api/uploads/logo.png'} alt="logo"
          sx={{ display: 'block', width: 96, height: 96, borderRadius: 3, objectFit: 'contain', mb: 1, mx: 'auto' }} />
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, textAlign: 'center' }}>{pageTitle}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, textAlign: 'center' }}>
          {sub} · 管理入口
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField
            label="用户名" fullWidth size="small" sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)}
            autoFocus required
          />
          <TextField
            label="密码" type="password" fullWidth size="small" sx={{ mb: 2 }}
            value={password} onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
            <TextField
              label="图形验证码" fullWidth size="small" required
              placeholder="不区分大小写"
              value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
              inputProps={{ maxLength: 4, autoCapitalize: 'characters' }}
            />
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
          <Button type="submit" variant="contained" fullWidth disabled={loading} sx={{ py: 1 }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : '登录'}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}
