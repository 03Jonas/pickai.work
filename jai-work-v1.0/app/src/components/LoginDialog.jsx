import React, { useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Alert, Typography,
  CircularProgress, Tabs, Tab, Box,
} from '@mui/material';
import { api } from '../api';

/**
 * 登录 / 邀请码注册二合一弹窗。
 * 注册成功即登录；新注册用户 byokRequired=true，App 侧会弹出 API Key 绑定门禁。
 */
export default function LoginDialog({ open, onClose, onLogin, brand }) {
  const [tab, setTab] = useState(0); // 0=登录 1=注册
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const loginBg = brand?.app_login_bg || null; // 登录背景图（品牌管理配置）

  const reset = () => { setUsername(''); setPassword(''); setInviteCode(''); setError(''); };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = tab === 0
        ? await api.login(username.trim(), password)
        : await api.register(username.trim(), password, inviteCode.trim());
      onLogin(data.user);
      onClose();
      reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>
        {tab === 0 ? '登录 JAI-work' : '注册 JAI-work'}
      </DialogTitle>
      {loginBg && (
        <Box sx={{
          height: 110, mx: 2, borderRadius: 2,
          backgroundImage: `url(${loginBg})`, backgroundSize: 'cover', backgroundPosition: 'center',
        }} />
      )}
      <Tabs value={tab} onChange={(_, v) => { setTab(v); setError(''); }} sx={{ px: 3, mt: loginBg ? 1 : 0 }}>
        <Tab label="登录" />
        <Tab label="邀请码注册" />
      </Tabs>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{error}</Alert>}
        {tab === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            登录后你的项目会保存到「我的应用」，随时回来查看/下载。
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            凭邀请码注册新账号。注册后需绑定你自己的模型 API Key（验证通过即可使用）。
          </Typography>
        )}
        <form onSubmit={submit}>
          <TextField label="用户名" size="small" fullWidth sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
          <TextField label={tab === 0 ? '密码' : '密码（至少 6 位）'} type="password" size="small" fullWidth
            sx={{ mb: tab === 1 ? 2 : 0 }}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {tab === 1 && (
            <TextField label="邀请码" size="small" fullWidth
              value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} required />
          )}
        </form>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={submit} disabled={loading}>
          {loading ? <CircularProgress size={18} /> : (tab === 0 ? '登录' : '注册并登录')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
