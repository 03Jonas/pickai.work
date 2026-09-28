import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, Stack, IconButton, Tooltip, InputAdornment, CircularProgress,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import KeyIcon from '@mui/icons-material/Key';
import SearchIcon from '@mui/icons-material/Search';
import { api } from '../api';
import PagedList from '../components/PagedList';

export default function UsersPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // 分页
  // 状态筛选（前端过滤）+ 搜索 + 分页
  const [filter, setFilter] = useState('all'); // all / active / disabled
  const [q, setQ] = useState('');
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const filtered = filter === 'all'
    ? rows
    : rows.filter((u) => u.status === filter);
  const kw = q.trim().toLowerCase();
  const shown = kw
    ? filtered.filter((u) => [u.username, u.nickname].some((s) => String(s || '').toLowerCase().includes(kw)))
    : filtered;
  const maxPage = Math.max(0, Math.ceil(shown.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = shown.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);
  // 代开账号
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', nickname: '', role: 'user' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // 重置密码
  const [resetUser, setResetUser] = useState(null);
  const [resetPwd, setResetPwd] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.listUsers();
      // 只显示用户端用户；平台管理员（role=admin）由「账号管理」模块负责
      setRows((d.users || []).filter((u) => u.role !== 'admin'));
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

  const doReset = async () => {
    setResetMsg('');
    if (resetPwd.length < 6) { setResetMsg('新密码至少 6 位'); return; }
    try {
      await api.resetPassword(resetUser.id, resetPwd);
      setResetMsg('✓ 密码已重置');
      setResetPwd('');
      setTimeout(() => { setResetUser(null); setResetMsg(''); }, 1200);
    } catch (err) {
      setResetMsg(err.message);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行规范：左=主操作（新增），右=辅助（状态筛选 + 搜索） */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>代开账号</Button>
        <Stack direction="row" spacing={1} alignItems="center">
          {[{ key: 'all', label: '全部' }, { key: 'active', label: '正常' }, { key: 'disabled', label: '已停用' }].map((f) => (
            <Chip key={f.key} label={f.label}
              color={filter === f.key ? 'primary' : 'default'}
              variant={filter === f.key ? 'filled' : 'outlined'}
              onClick={() => { setFilter(f.key); setPagerPage(0); }} />
          ))}
          <TextField size="small" placeholder="搜索用户名 / 昵称…" sx={{ width: 220 }}
            value={q} onChange={(e) => { setQ(e.target.value); setPagerPage(0); }}
            InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }} />
        </Stack>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={shown.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>操作</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>用户名</TableCell>
              <TableCell>昵称</TableCell>
              <TableCell>角色</TableCell>
              <TableCell>最后登录</TableCell>
              <TableCell>创建时间</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {rows.length === 0 ? '暂无用户' : '没有匹配的用户'}
              </TableCell></TableRow>
            )}
            {pagedRows.map((u, idx) => (
              <TableRow key={u.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title="重置密码">
                    <span>
                      <IconButton size="small" onClick={() => { setResetUser(u); setResetPwd(''); setResetMsg(''); }}>
                        <KeyIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title={u.status === 'active' ? '停用' : '启用'}>
                    <span>
                      <IconButton size="small" color={u.status === 'active' ? 'error' : 'success'}
                        disabled={u.username === 'admin'} onClick={() => toggle(u)}>
                        {u.status === 'active' ? <BlockIcon fontSize="small" /> : <CheckCircleOutlineIcon fontSize="small" />}
                      </IconButton>
                    </span>
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" label={u.status === 'active' ? '正常' : '已停用'}
                    color={u.status === 'active' ? 'success' : 'error'} variant="outlined" />
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>{u.username}</TableCell>
                <TableCell>{u.nickname || '-'}</TableCell>
                <TableCell>
                  <Chip size="small" label={u.role === 'admin' ? '管理员' : '普通用户'}
                    color={u.role === 'admin' ? 'primary' : 'default'} variant="outlined" />
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('zh-CN') : '从未登录'}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {new Date(u.created_at).toLocaleString('zh-CN')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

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

      {/* 重置密码弹窗 */}
      <Dialog open={!!resetUser} onClose={() => setResetUser(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>重置密码</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            用户：{resetUser?.username}（{resetUser?.nickname}）
          </Typography>
          {resetMsg && <Alert severity={resetMsg.startsWith('✓') ? 'success' : 'error'} sx={{ mb: 2 }}>{resetMsg}</Alert>}
          <TextField label="新密码（至少 6 位）" type="password" size="small" fullWidth autoFocus
            value={resetPwd} onChange={(e) => setResetPwd(e.target.value)} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setResetUser(null)}>取消</Button>
          <Button variant="contained" onClick={doReset}>确认重置</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
