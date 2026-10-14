/**
 * 终端管理平台 · 终端账号管理（2026-10-14）
 *
 * 同 v1.0 中台「中台账号管理」的定位与列结构：**操作（最左，仅图标）→ # → 状态 → 用户名 → 邮箱 → 昵称 → 权限 → 最后登录 → 创建时间**。
 * 差异（终端特有）：终端账号**不分角色**——所有账号权限相同，仅区分「启用 / 停用」，故「权限」列恒为「全部功能」。
 * 功能：新增账号 / 编辑（昵称·邮箱）/ 启用停用 / 重置密码 / **修改我的密码**。
 */
import React, { useState } from 'react';
import {
  Box, Stack, Button, Typography, IconButton, Tooltip,
  Table, TableHead, TableBody, TableRow, TableCell, Chip,
  TextField, Alert, CircularProgress,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LockResetOutlinedIcon from '@mui/icons-material/LockResetOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useConfirm } from '@shared/components/ConfirmDialog';
import FilterChips from '@shared/components/FilterChips';
import ListShell from '../components/ListShell';
import FormShell from '../components/FormShell';
import { api } from '../api';
import { useT } from '../i18n';

const emptyForm = () => ({ username: '', password: '', nickname: '', email: '' });
const USERNAME_RE = /^[A-Za-z0-9_-]{3,32}$/;

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function AccountsPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();

  const [currentId, setCurrentId] = useState(null);
  const [dialog, setDialog] = useState(null);      // { mode:'create'|'edit', acc? }
  const [form, setForm] = useState(emptyForm());
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [pwdDlg, setPwdDlg] = useState(null);      // { acc, password } 重置他人密码
  const [myPwdDlg, setMyPwdDlg] = useState(null);  // { oldPassword, newPassword, confirm }

  const list = useCrudList({
    fetcher: async () => {
      const d = await api.accounts();
      setCurrentId(d.currentId || null);
      return d.accounts || [];
    },
    filterFn: (f) => (row) => f === 'all' || row.status === f,
    searchFn: (kw) => (row) => String(row.username || '').toLowerCase().includes(kw)
      || String(row.nickname || '').toLowerCase().includes(kw)
      || String(row.email || '').toLowerCase().includes(kw),
  });

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3000); };
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));

  // ---- 新增 / 编辑 ----
  const openCreate = () => { setForm(emptyForm()); setFormError(''); setDialog({ mode: 'create' }); };
  const openEdit = (acc) => {
    setForm({ username: acc.username || '', password: '', nickname: acc.nickname || '', email: acc.email || '' });
    setFormError('');
    setDialog({ mode: 'edit', acc });
  };

  const submit = async () => {
    if (dialog.mode === 'create') {
      if (!USERNAME_RE.test(String(form.username || '').trim())) { setFormError(t('accounts_bad_username')); return; }
      if (String(form.password || '').length < 8) { setFormError(t('accounts_bad_password')); return; }
    }
    setBusy(true); setFormError('');
    try {
      if (dialog.mode === 'create') {
        await api.createAccount({
          username: String(form.username).trim(),
          password: form.password,
          nickname: String(form.nickname || '').trim(),
          email: String(form.email || '').trim(),
        });
        flash(t('accounts_created_ok'));
      } else {
        await api.updateAccount(dialog.acc.id, {
          nickname: String(form.nickname || '').trim(),
          email: String(form.email || '').trim(),
        });
        flash(t('accounts_saved_ok'));
      }
      setDialog(null);
      await list.load();
    } catch (err) {
      setFormError(err.message || String(err));
    } finally { setBusy(false); }
  };

  // ---- 启用 / 停用 ----
  const toggleStatus = async (acc) => {
    const toDisabled = acc.status === 'active';
    const yes = await confirm({
      title: toDisabled ? t('accounts_tip_disable') : t('accounts_tip_enable'),
      message: toDisabled ? t('accounts_disable_msg', { name: acc.username }) : t('accounts_enable_msg', { name: acc.username }),
      danger: toDisabled,
    });
    if (!yes) return;
    try {
      await api.setAccountStatus(acc.id, toDisabled ? 'disabled' : 'active');
      flash(t('accounts_status_ok'));
      await list.load();
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  // ---- 重置他人密码 ----
  const submitReset = async () => {
    if (String(pwdDlg.password || '').length < 8) { setFormError(t('accounts_bad_password')); return; }
    setBusy(true); setFormError('');
    try {
      await api.resetAccountPassword(pwdDlg.acc.id, pwdDlg.password);
      setPwdDlg(null);
      flash(t('accounts_reset_ok'));
    } catch (err) {
      setFormError(err.message || String(err));
    } finally { setBusy(false); }
  };

  // ---- 修改我的密码 ----
  const submitMyPwd = async () => {
    const f = myPwdDlg;
    if (!f.oldPassword) { setFormError(t('pwd_err_old')); return; }
    if (String(f.newPassword || '').length < 8) { setFormError(t('pwd_err_len')); return; }
    if (f.newPassword !== f.confirm) { setFormError(t('pwd_err_mismatch')); return; }
    setBusy(true); setFormError('');
    try {
      await api.changePassword(f.oldPassword, f.newPassword);
      setMyPwdDlg(null);
      flash(t('pwd_ok_next'));
    } catch (err) {
      setFormError(err.message || String(err));
    } finally { setBusy(false); }
  };

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {!!notice && <Alert severity="success" sx={{ mb: 1.5, flexShrink: 0 }}>{notice}</Alert>}

      <ListShell
        list={list}
        primary={(
          <>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>{t('accounts_new')}</Button>
            <Button variant="outlined" startIcon={<KeyOutlinedIcon />}
              onClick={() => { setFormError(''); setMyPwdDlg({ oldPassword: '', newPassword: '', confirm: '' }); }}>
              {t('accounts_me_pwd')}
            </Button>
          </>
        )}
        filters={(
          <FilterChips
            options={[
              { key: 'all', label: t('accounts_filter_all') },
              { key: 'active', label: t('st_normal') },
              { key: 'disabled', label: t('st_disabled') },
            ]}
            value={list.filter}
            onChange={list.setFilter}
          />
        )}
        searchPlaceholder={t('accounts_search_ph')}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('username')}</TableCell>
              <TableCell>{t('accounts_col_email')}</TableCell>
              <TableCell>{t('accounts_col_nick')}</TableCell>
              <TableCell>{t('accounts_col_perms')}</TableCell>
              <TableCell>{t('col_last_login')}</TableCell>
              <TableCell>{t('col_created')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {list.pagedRows.map((a, idx) => {
              const isMe = a.id === currentId;
              return (
                <TableRow key={a.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title={t('accounts_tip_edit')}>
                      <IconButton size="small" onClick={() => openEdit(a)}><EditOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
                    </Tooltip>
                    <Tooltip title={t('accounts_tip_reset')}>
                      <IconButton size="small"
                        onClick={() => { setFormError(''); setPwdDlg({ acc: a, password: '' }); }}>
                        <LockResetOutlinedIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                    {!isMe && (
                      <Tooltip title={a.status === 'active' ? t('accounts_tip_disable') : t('accounts_tip_enable')}>
                        <IconButton size="small" color={a.status === 'active' ? 'warning' : 'success'}
                          onClick={() => toggleStatus(a)}>
                          {a.status === 'active'
                            ? <BlockOutlinedIcon sx={{ fontSize: 17 }} />
                            : <PlayCircleOutlineIcon sx={{ fontSize: 17 }} />}
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" color={a.status === 'active' ? 'success' : 'default'}
                      label={a.status === 'active' ? t('st_normal') : t('st_disabled')} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>
                    {a.username}
                    {isMe && <Chip size="small" label={t('accounts_chip_current')} sx={{ ml: 1 }} />}
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{a.email || '-'}</TableCell>
                  <TableCell>{a.nickname || '-'}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" color="primary" label={t('accounts_all_perms')} />
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {a.last_login_at ? fmtDateTime(a.last_login_at) : t('never_logged')}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {a.created_at ? fmtDateTime(a.created_at) : '-'}
                  </TableCell>
                </TableRow>
              );
            })}
            {!list.loading && list.pagedRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>{t('accounts_empty')}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ListShell>

      {/* 新增 / 编辑账号 */}
      <FormShell
        open={!!dialog}
        onClose={() => setDialog(null)}
        title={dialog && dialog.mode === 'create' ? t('accounts_new') : t('accounts_edit')}
        busy={busy}
        error={formError}
        onSubmit={submit}
        submitLabel={t('btn_save')}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField autoFocus size="small" fullWidth label={t('accounts_f_username')}
            value={form.username} disabled={dialog && dialog.mode === 'edit'}
            placeholder="admin"
            helperText={dialog && dialog.mode === 'edit' ? t('accounts_username_locked') : t('accounts_f_username_hint')}
            onChange={(e) => set('username', e.target.value)} />
          {dialog && dialog.mode === 'create' && (
            <TextField size="small" type="password" fullWidth label={t('accounts_f_password')}
              value={form.password} autoComplete="new-password" name="acc_new_password"
              helperText={t('accounts_f_password_hint')}
              onChange={(e) => set('password', e.target.value)} />
          )}
          <TextField size="small" fullWidth label={t('accounts_f_nickname')}
            value={form.nickname} onChange={(e) => set('nickname', e.target.value)} />
          <TextField size="small" fullWidth label={t('accounts_f_email')}
            value={form.email} onChange={(e) => set('email', e.target.value)} />
        </Stack>
      </FormShell>

      {/* 重置指定账号密码 */}
      <FormShell
        open={!!pwdDlg}
        onClose={() => setPwdDlg(null)}
        title={t('accounts_reset_title')}
        busy={busy}
        error={formError}
        onSubmit={submitReset}
        submitLabel={t('accounts_reset_btn')}
        maxWidth="xs"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="warning">
            {(pwdDlg && t('accounts_reset_msg', { name: pwdDlg.acc.username })) || ''}
          </Alert>
          <TextField autoFocus size="small" fullWidth type="password" label={t('accounts_f_password')}
            value={(pwdDlg && pwdDlg.password) || ''} autoComplete="new-password" name="acc_reset_password"
            helperText={t('accounts_f_password_hint')}
            onChange={(e) => setPwdDlg((s) => ({ ...s, password: e.target.value }))} />
        </Stack>
      </FormShell>

      {/* 修改我的密码 */}
      <FormShell
        open={!!myPwdDlg}
        onClose={() => setMyPwdDlg(null)}
        title={t('accounts_me_pwd')}
        busy={busy}
        error={formError}
        onSubmit={submitMyPwd}
        submitLabel={t('btn_save')}
        maxWidth="xs"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField autoFocus size="small" fullWidth type="password" label={t('pwd_f_old')}
            value={(myPwdDlg && myPwdDlg.oldPassword) || ''} autoComplete="current-password" name="me_pwd_old"
            onChange={(e) => setMyPwdDlg((s) => ({ ...s, oldPassword: e.target.value }))} />
          <TextField size="small" fullWidth type="password" label={t('pwd_f_new')}
            value={(myPwdDlg && myPwdDlg.newPassword) || ''} autoComplete="new-password" name="me_pwd_new"
            onChange={(e) => setMyPwdDlg((s) => ({ ...s, newPassword: e.target.value }))} />
          <TextField size="small" fullWidth type="password" label={t('pwd_f_confirm')}
            value={(myPwdDlg && myPwdDlg.confirm) || ''} autoComplete="new-password" name="me_pwd_confirm"
            onChange={(e) => setMyPwdDlg((s) => ({ ...s, confirm: e.target.value }))} />
        </Stack>
      </FormShell>

      {confirmDialog}
    </Box>
  );
}
