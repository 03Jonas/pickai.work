/**
 * JAI-work 用户端 · 登录/邀请码注册页（未登录强制展示）
 * 登录成功即进入主流程；新注册用户 byokRequired=true，App 侧会弹出 API Key 绑定门禁。
 */
import React, { useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, CircularProgress, Tabs, Tab,
  IconButton, Tooltip,
} from '@mui/material';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { api } from '../api';

export default function LoginPage({ brand, onLogin, mode = 'light', onToggleMode }) {
  const [tab, setTab] = useState(0); // 0=登录 1=注册
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const loginBg = brand?.app_login_bg || null;
  const title = brand?.app_page_title || 'JAI-work';

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = tab === 0
        ? await api.login(username.trim(), password)
        : await api.register(username.trim(), password, inviteCode.trim());
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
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
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.45)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 400, borderRadius: 3, position: 'relative', zIndex: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
          {brand?.app_logo && (
            <Box component="img" src={brand.app_logo} alt="logo"
              sx={{ width: 28, height: 28, borderRadius: 1, objectFit: 'contain' }} />
          )}
          <Typography variant="h5" sx={{ fontWeight: 800, color: 'primary.main', letterSpacing: '-0.5px' }}>
            {title}
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>说人话，做应用</Typography>
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setError(''); }} sx={{ mb: 2 }}>
          <Tab label="登录" />
          <Tab label="邀请码注册" />
        </Tabs>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box component="form" onSubmit={submit}>
          <TextField label="用户名" size="small" fullWidth sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          <TextField label={tab === 0 ? '密码' : '密码（至少 6 位）'} type="password" size="small" fullWidth
            sx={{ mb: tab === 1 ? 2 : 3 }}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {tab === 1 && (
            <TextField label="邀请码" size="small" fullWidth sx={{ mb: 3 }}
              value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} required />
          )}
          <Button type="submit" variant="contained" fullWidth disabled={loading} sx={{ py: 1 }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : (tab === 0 ? '登录' : '注册并登录')}
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2, textAlign: 'center' }}>
          登录后才能创建应用，项目会保存在「我的应用」随时回来查看
        </Typography>
      </Paper>
    </Box>
  );
}
