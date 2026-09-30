import React, { useState } from 'react';
import {
  Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, TextField, Alert, Stack, IconButton, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import KeyIcon from '@mui/icons-material/Key';
import { api } from '../api';
import CrudPage from '../components/CrudPage';
import FilterChips from '../components/FilterChips';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';

export default function UsersPage() {
  const t = useT();

  // 列表状态（拉取 / 状态筛选 / 关键词搜索 / 分页）统一交给公共 hook
  const list = useCrudList({
    fetcher: async () => {
      const d = await api.listUsers();
      // 只显示用户端用户；平台管理员（role=admin）由「账号管理」模块负责
      return (d.users || []).filter((u) => u.role !== 'admin');
    },
    filterFn: (f) => (u) => f === 'all' || u.status === f,
    searchFn: (kw) => (u) => [u.username, u.nickname].some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  // 代开账号
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', nickname: '', role: 'user' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // 重置密码
  const [resetUser, setResetUser] = useState(null);
  const [resetPwd, setResetPwd] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const createUser = async () => {
    setFormError('');
    if (!form.username.trim() || form.password.length < 6) {
      setFormError(t('users_err_form'));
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
      list.load();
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
      list.load();
    } catch (err) {
      alert(err.message);
    }
  };

  const doReset = async () => {
    setResetMsg('');
    if (resetPwd.length < 6) { setResetMsg(t('users_reset_len')); return; }
    try {
      await api.resetPassword(resetUser.id, resetPwd);
      setResetMsg(t('users_reset_ok'));
      setResetPwd('');
      setTimeout(() => { setResetUser(null); setResetMsg(''); }, 1200);
    } catch (err) {
      setResetMsg(err.message);
    }
  };

  return (
    <CrudPage
      list={list}
      primary={(
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          {t('users_btn_add')}
        </Button>
      )}
      filters={(
        <FilterChips
          options={[
            { key: 'all', label: t('users_filter_all') },
            { key: 'active', label: t('users_filter_active') },
            { key: 'disabled', label: t('users_filter_disabled') },
          ]}
          value={list.filter}
          onChange={list.setFilter}
        />
      )}
      searchPlaceholder={t('users_search_ph')}
      dialogs={(
        <>
          {/* 代开账号弹窗 */}
          <FormDialog
            open={open} onClose={() => setOpen(false)}
            title={t('users_dialog_title')}
            busy={saving} error={formError}
            onSubmit={createUser}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('users_f_username')} size="small" fullWidth
                value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
              <TextField label={t('users_f_pwd')} type="password" size="small" fullWidth
                value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <TextField label={t('users_f_nick')} size="small" fullWidth
                value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
            </Stack>
          </FormDialog>

          {/* 重置密码弹窗（成功提示为动态 severity，由 children 自带） */}
          <FormDialog
            open={!!resetUser} onClose={() => setResetUser(null)}
            title={t('users_reset_title')}
            error={resetMsg && !resetMsg.startsWith('✓') ? resetMsg : ''}
            submitLabel={t('users_btn_reset_do')}
            onSubmit={doReset}
          >
            <Typography variant="body2" sx={{ mb: 2 }}>
              {t('users_reset_for', { user: resetUser?.username || '', name: resetUser?.nickname || '' })}
            </Typography>
            {resetMsg && resetMsg.startsWith('✓') && (
              <Alert severity="success" sx={{ mb: 2 }}>{resetMsg}</Alert>
            )}
            <TextField label={t('users_f_new_pwd')} type="password" size="small" fullWidth autoFocus
              value={resetPwd} onChange={(e) => setResetPwd(e.target.value)} />
          </FormDialog>
        </>
      )}
    >
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('username')}</TableCell>
            <TableCell>{t('users_col_email')}</TableCell>
            <TableCell>{t('users_f_nick')}</TableCell>
            <TableCell>{t('users_col_role')}</TableCell>
            <TableCell>{t('col_last_login')}</TableCell>
            <TableCell>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.total === 0 && !list.loading && (
            <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5, color: 'text.secondary' }}>
              {list.rows.length === 0 ? t('users_empty') : t('users_no_match')}
            </TableCell></TableRow>
          )}
          {list.pagedRows.map((u, idx) => (
            <TableRow key={u.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                <Tooltip title={t('users_tip_reset')}>
                  <span>
                    <IconButton size="small" onClick={() => { setResetUser(u); setResetPwd(''); setResetMsg(''); }}>
                      <KeyIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title={u.status === 'active' ? t('users_tip_stop') : t('users_tip_enable')}>
                  <span>
                    <IconButton size="small" color={u.status === 'active' ? 'error' : 'success'}
                      disabled={u.username === 'admin'} onClick={() => toggle(u)}>
                      {u.status === 'active' ? <BlockIcon fontSize="small" /> : <CheckCircleOutlineIcon fontSize="small" />}
                    </IconButton>
                  </span>
                </Tooltip>
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
              <TableCell>
                <Chip size="small" label={u.status === 'active' ? t('chip_normal') : t('chip_disabled')}
                  color={u.status === 'active' ? 'success' : 'error'} variant="outlined" />
              </TableCell>
              <TableCell sx={{ fontWeight: 600 }}>{u.username}</TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{u.email || '-'}</TableCell>
              <TableCell>{u.nickname || '-'}</TableCell>
              <TableCell>
                <Chip size="small" label={u.role === 'admin' ? t('role_admin') : t('role_user')}
                  color={u.role === 'admin' ? 'primary' : 'default'} variant="outlined" />
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('zh-CN') : t('never_logged')}
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                {new Date(u.created_at).toLocaleString('zh-CN')}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CrudPage>
  );
}
