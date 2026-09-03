import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, CircularProgress, Stack, IconButton, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../api';

export default function UsersPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', nickname: '', role: 'user' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.listUsers();
      setRows(d.users || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const createUser = async () => {
    setFormError('');
    if (!form.username.trim() || form.password.length < 6) {
      setFormError('用户名必填，密码至少 6 位');
      return;
    }
    setSaving(true);
    try {
      await api.createUser({
        username: form.username.trim(), password: form.password,
        nickname: form.nickname.trim() || form.username.trim(), role: form.role,
      });
      setOpen(false);
      setForm({ username: '', password: '', nickname: '', role: 'user' });
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (u) => {
    const next = u.status === 'active' ? 'disabled' : 'active';
    try {
      await api.toggleUser(u.id, next);
      load();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>用户管理</Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>代开账号</Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Paper variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>用户名</TableCell>
              <TableCell>昵称</TableCell>
              <TableCell>角色</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>创建时间</TableCell>
              <TableCell align="right">操作</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((u) => (
              <TableRow key={u.id} hover>
                <TableCell sx={{ fontWeight: 600 }}>{u.username}</TableCell>
                <TableCell>{u.nickname || '-'}</TableCell>
                <TableCell>
                  <Chip size="small" label={u.role === 'admin' ? '管理员' : '普通用户'}
                    color={u.role === 'admin' ? 'primary' : 'default'} variant="outlined" />
                </TableCell>
                <TableCell>
                  <Chip size="small" label={u.status === 'active' ? '正常' : '已停用'}
                    color={u.status === 'active' ? 'success' : 'error'} variant="outlined" />
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {new Date(u.created_at).toLocaleString('zh-CN')}
                </TableCell>
                <TableCell align="right">
                  <Tooltip title={u.status === 'active' ? '停用' : '启用'}>
                    <span>
                      <IconButton size="small" color={u.status === 'active' ? 'error' : 'success'}
                        disabled={u.username === 'admin'} onClick={() => toggle(u)}>
                        {u.status === 'active' ? <BlockIcon fontSize="small" /> : <CheckCircleOutlineIcon fontSize="small" />}
                      </IconButton>
                    </span>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {loading && <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
      </Paper>

      {/* 代开账号弹窗 */}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>代开账号</DialogTitle>
        <DialogContent>
          {formError && <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="用户名（登录用）" size="small" fullWidth
              value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            <TextField label="初始密码（至少 6 位）" type="password" size="small" fullWidth
              value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <TextField label="昵称" size="small" fullWidth
              value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)}>取消</Button>
          <Button variant="contained" disabled={saving} onClick={createUser}>
            {saving ? <CircularProgress size={18} /> : '创建'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
