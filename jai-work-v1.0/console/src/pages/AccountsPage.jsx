/**
 * JAI-work 业务中台 · 账号管理
 * 管理中台登录账号（role=admin）：新增 / 编辑（昵称 + 菜单权限勾选）/ 停用启用 / 自助修改密码。
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, IconButton, Button, CircularProgress, Alert, Stack, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, Checkbox, FormControlLabel, Divider, Tooltip,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { api } from '../api';
import { MENUS } from '../menus';
import PagedList from '../components/PagedList';
import { useT } from '../i18n';

/** 权限勾选组（按菜单树分组）；value = key 数组；null = 全部。menuDefs 用生效菜单（含配置后的名称） */
function PermissionPicker({ value, onChange, menuDefs }) {
  const t = useT();
  const perms = value || menuDefs.map((m) => m.key); // null 展开为全选态
  const toggle = (key) => {
    const next = perms.includes(key) ? perms.filter((k) => k !== key) : [...perms, key];
    onChange(next.length === menuDefs.length ? null : next); // 全选即回到「不限制」
  };
  const groups = [...new Set(menuDefs.map((m) => m.group))];
  return (
    <Box>
      {groups.map((group) => (
        <Box key={group} sx={{ mb: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ letterSpacing: 1 }}>{group}</Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap' }}>
            {menuDefs.filter((m) => m.group === group).map((m) => (
              <FormControlLabel
                key={m.key}
                control={<Checkbox size="small" checked={perms.includes(m.key)} onChange={() => toggle(m.key)} />}
                label={<Typography sx={{ fontSize: 13 }}>{m.label}</Typography>}
                sx={{ mr: 1 }}
              />
            ))}
          </Box>
        </Box>
      ))}
      <Typography variant="caption" color="text.secondary">
        {t('accounts_perm_hint')}
      </Typography>
    </Box>
  );
}

export default function AccountsPage({ user, menus: menuDefs }) {
  const t = useT();
  const MENU_LIST = menuDefs && menuDefs.length ? menuDefs : MENUS;
  const [rows, setRows] = useState([]);
  const [menus, setMenus] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 弹窗：add / edit
  const [dialog, setDialog] = useState(null); // { mode, account? }
  const [form, setForm] = useState({ username: '', nickname: '', password: '', permissions: null });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // 修改我的密码弹窗
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ oldPassword: '', newPassword: '', confirm: '' });
  const [pwdError, setPwdError] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.listAccounts();
      setRows(d.accounts || []);
      setMenus(d.menus || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 分页
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(rows.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = rows.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  const openAdd = () => {
    setForm({ username: '', nickname: '', password: '', permissions: null });
    setFormError('');
    setDialog({ mode: 'add' });
  };
  const openEdit = (account) => {
    setForm({ username: account.username, nickname: account.nickname || '', password: '', permissions: account.menuPermissions });
    setFormError('');
    setDialog({ mode: 'edit', account });
  };

  const submitDialog = async () => {
    setFormError('');
    setSaving(true);
    try {
      if (dialog.mode === 'add') {
        await api.createAccount({
          username: form.username.trim(), nickname: form.nickname.trim(),
          password: form.password, permissions: form.permissions,
        });
        setNotice(t('accounts_created', { username: form.username.trim() }));
      } else {
        await api.updateAccount(dialog.account.id, { nickname: form.nickname.trim(), permissions: form.permissions });
        setNotice(t('accounts_updated', { username: form.username }));
      }
      setDialog(null);
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (account) => {
    try {
      await api.toggleUser(account.id, account.status === 'active' ? 'disabled' : 'active');
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const submitPwd = async () => {
    setPwdError('');
    if (pwdForm.newPassword !== pwdForm.confirm) {
      setPwdError(t('pwd_err_mismatch'));
      return;
    }
    setPwdSaving(true);
    try {
      await api.changePassword(pwdForm.oldPassword, pwdForm.newPassword);
      setPwdOpen(false);
      setPwdForm({ oldPassword: '', newPassword: '', confirm: '' });
      setNotice(t('pwd_ok_next'));
    } catch (err) {
      setPwdError(err.message);
    } finally {
      setPwdSaving(false);
    }
  };

  const permSummary = (account) => {
    if (!account.menuPermissions) return <Chip size="small" label={t('accounts_all_limit')} variant="outlined" />;
    return (
      <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        {account.menuPermissions.map((key) => (
          <Chip key={key} size="small" color="primary" variant="outlined"
            label={MENU_LIST.find((m) => m.key === key)?.label || key} />
        ))}
      </Stack>
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行规范：左=主操作（新增），右=辅助（修改密码 / 刷新） */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('accounts_btn_add')}</Button>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button variant="outlined" startIcon={<LockOutlinedIcon />} onClick={() => setPwdOpen(true)}>
            {t('accounts_btn_my_pwd')}
          </Button>
          <IconButton onClick={load} disabled={loading}><RefreshIcon /></IconButton>
        </Stack>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setError('')}>{error}</Alert>}

      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={rows.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('username')}</TableCell>
              <TableCell>{t('accounts_f_nick')}</TableCell>
              <TableCell>{t('accounts_col_perms')}</TableCell>
              <TableCell>{t('col_last_login')}</TableCell>
              <TableCell>{t('col_created')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && !loading && (
              <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {t('accounts_empty')}
              </TableCell></TableRow>
            )}
            {pagedRows.map((a, idx) => (
              <TableRow key={a.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={t('accounts_tip_edit')}>
                    <IconButton size="small" onClick={() => openEdit(a)}><EditOutlinedIcon fontSize="small" /></IconButton>
                  </Tooltip>
                  {a.id !== user?.id && (
                    <Button size="small" sx={{ ml: 1 }} onClick={() => toggle(a)}>
                      {a.status === 'active' ? t('st_disabled') : t('st_active')}
                    </Button>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" color={a.status === 'active' ? 'success' : 'default'} variant="outlined"
                    label={a.status === 'active' ? t('st_active') : t('chip_disabled')} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>
                  {a.username}
                  {a.id === user?.id && <Chip size="small" label={t('accounts_chip_current')} sx={{ ml: 1 }} />}
                </TableCell>
                <TableCell>{a.nickname || '-'}</TableCell>
                <TableCell sx={{ maxWidth: 320 }}>{permSummary(a)}</TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString('zh-CN') : t('never_logged')}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {a.created_at ? new Date(a.created_at).toLocaleString('zh-CN') : '-'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

      {/* 新增 / 编辑弹窗 */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {dialog?.mode === 'add' ? t('accounts_dialog_add') : t('accounts_dialog_edit', { username: dialog?.account?.username || '' })}
        </DialogTitle>
        <DialogContent>
          {formError && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{formError}</Alert>}
          {dialog?.mode === 'add' ? (
            <>
              <TextField label={t('username')} size="small" fullWidth sx={{ mb: 2 }}
                value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
              <TextField label={t('accounts_f_pwd')} type="password" size="small" fullWidth sx={{ mb: 2 }}
                value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </>
          ) : null}
          <TextField label={t('accounts_f_nick')} size="small" fullWidth sx={{ mb: 2 }}
            value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
          <Divider sx={{ my: 1 }} />
          <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>{t('accounts_f_perms')}</Typography>
          <PermissionPicker value={form.permissions} menuDefs={MENU_LIST} onChange={(permissions) => setForm({ ...form, permissions })} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)}>{t('btn_cancel')}</Button>
          <Button variant="contained" onClick={submitDialog} disabled={saving}>
            {saving ? <CircularProgress size={18} /> : (dialog?.mode === 'add' ? t('btn_confirm') : t('btn_save'))}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 修改我的密码弹窗 */}
      <Dialog open={pwdOpen} onClose={() => setPwdOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('accounts_btn_my_pwd')}</DialogTitle>
        <DialogContent>
          {pwdError && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{pwdError}</Alert>}
          <TextField label={t('pwd_f_old')} type="password" size="small" fullWidth sx={{ mb: 2 }}
            value={pwdForm.oldPassword} onChange={(e) => setPwdForm({ ...pwdForm, oldPassword: e.target.value })} required />
          <TextField label={t('pwd_f_new')} type="password" size="small" fullWidth sx={{ mb: 2 }}
            value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} required />
          <TextField label={t('pwd_f_confirm')} type="password" size="small" fullWidth
            value={pwdForm.confirm} onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })} required />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setPwdOpen(false)}>{t('btn_cancel')}</Button>
          <Button variant="contained" onClick={submitPwd} disabled={pwdSaving}>
            {pwdSaving ? <CircularProgress size={18} /> : t('btn_confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
