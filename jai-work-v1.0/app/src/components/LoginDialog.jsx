import React, { useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Alert, Typography, CircularProgress,
} from '@mui/material';
import { api } from '../api';

export default function LoginDialog({ open, onClose, onLogin }) {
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
      onClose();
      setUsername('');
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>登录 JAI-work</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          登录后你的项目会保存到「我的应用」，随时回来查看/下载。没有账号？请联系平台开通。
        </Typography>
        <form onSubmit={submit}>
          <TextField label="用户名" size="small" fullWidth sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          <TextField label="密码" type="password" size="small" fullWidth
            value={password} onChange={(e) => setPassword(e.target.value)} required />
        </form>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={submit} disabled={loading}>
          {loading ? <CircularProgress size={18} /> : '登录'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
