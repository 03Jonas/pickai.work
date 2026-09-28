import React, { useState } from 'react';
import { Box, Paper, Typography, TextField, Button, Alert, CircularProgress } from '@mui/material';
import { api } from '../api';

/** 中台登录页：品牌背景图 / 页面标题来自品牌管理配置（brand 可为 null，用默认） */
export default function LoginPage({ onLogin, brand }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const loginBg = brand?.console_login_bg || null;
  const pageTitle = brand?.console_page_title || 'JAI-work';
  const sub = brand?.console_page_title ? '业务管理后台' : '业务中台';

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await api.login(username.trim(), password);
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box sx={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      p: 2,
      ...(loginBg ? {
        backgroundImage: `url(${loginBg})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      } : { bgcolor: '#EDF0F7' }),
    }}>
      {/* 背景图上的遮罩，保证登录卡可读 */}
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.45)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 380, borderRadius: 3, border: '1px solid #E2E6F0', position: 'relative', zIndex: 1 }}>
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>{pageTitle}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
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
            label="密码" type="password" fullWidth size="small" sx={{ mb: 3 }}
            value={password} onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Button type="submit" variant="contained" fullWidth disabled={loading} sx={{ py: 1 }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : '登录'}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}
