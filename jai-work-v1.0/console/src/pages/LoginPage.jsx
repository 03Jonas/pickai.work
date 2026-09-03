import React, { useState } from 'react';
import { Box, Paper, Typography, TextField, Button, Alert, CircularProgress } from '@mui/material';
import { api } from '../api';

export default function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
      bgcolor: '#EDF0F7', p: 2,
    }}>
      <Paper elevation={0} sx={{ p: 4, width: 380, borderRadius: 3, border: '1px solid #E2E6F0' }}>
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>JAI 业务中台</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          管理入口 · 任务总览 / 用户管理 / 模板库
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
