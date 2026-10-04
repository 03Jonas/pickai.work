/**
 * JAI-work 业务中台 · 账号管理
 * 管理中台登录账号（role=admin）：新增 / 编辑（昵称 + 菜单权限勾选）/ 停用启用 / 自助修改密码。
 */
import React, { useRef, useState } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, IconButton, Button, Alert, Stack,
  TextField, Checkbox, FormControlLabel, Divider, Tooltip,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import MailOutlinedIcon from '@mui/icons-material/MailOutlined';
import TuneIcon from '@mui/icons-material/Tune';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import { api } from '../api';
import { MENUS } from '../menus';
import CrudPage from '../components/CrudPage';
import FormDialog from '../components/FormDialog';
import TicketSettingsDialog from '../components/TicketSettingsDialog';
import ChangeEmailDialog from '../components/ChangeEmailDialog';
import MenuConfigDialog from '../components/MenuConfigDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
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

export default function AccountsPage({ user, menus: menuDefs, menuSettings, onMenuSaved }) {
  const t = useT();
  const MENU_LIST = menuDefs && menuDefs.length ? menuDefs : MENUS;
  const [notice, setNotice] = useState('');
  // 调整中台菜单（2026-10-02 由「模板库」页迁来：菜单属于账号/权限配置，放这里更顺）
  const [menuOpen, setMenuOpen] = useState(false);
  const [ticketSetOpen, setTicketSetOpen] = useState(false); // 工单设置弹窗（可扩展配置容器）

  // 列表状态（拉取 / 分页）统一交给公共 hook；本页无筛选与搜索
  const crud = useCrudList({
    fetcher: async () => (await api.listAccounts()).accounts || [],
  });

  // 弹窗：add / edit
  const [dialog, setDialog] = useState(null); // { mode, account? }
  const [form, setForm] = useState({ username: '', nickname: '', password: '', email: '', permissions: null });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // 新选的头像（dataUrl）：null = 未改动，空串 = 清除头像（回到首字母兜底）
  const [newAvatar, setNewAvatar] = useState(null);
  const avatarRef = useRef(null);

  const pickAvatar = (e) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // 允许再选同一个文件
    if (!f) return;
    const r = new FileReader();
    r.onload = () => setNewAvatar(String(r.result || ''));
    r.readAsDataURL(f);
  };

  // 修改我的密码弹窗
  const [pwdOpen, setPwdOpen] = useState(false);
  const [emailTarget, setEmailTarget] = useState(null); // 改绑邮箱的目标账号
  const [pwdForm, setPwdForm] = useState({ oldPassword: '', newPassword: '', confirm: '' });
  const [pwdError, setPwdError] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);

  const openAdd = () => {
    setForm({ username: '', nickname: '', password: '', email: '', permissions: null });
    setNewAvatar(null);
    setFormError('');
    setDialog({ mode: 'add' });
  };
  const openEdit = (account) => {
    setForm({ username: account.username, nickname: account.nickname || '', password: '', permissions: account.menuPermissions });
    setNewAvatar(null);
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
          password: form.password, email: form.email.trim(), permissions: form.permissions,
        });
        setNotice(t('accounts_created', { username: form.username.trim() }));
      } else {
        const payload = { nickname: form.nickname.trim(), permissions: form.permissions };
        if (newAvatar !== null) payload.avatar = newAvatar; // 未改动则不传（后端不会覆盖原头像）
        await api.updateAccount(dialog.account.id, payload);
        setNotice(t('accounts_updated', { username: form.username }));
      }
      setDialog(null);
      crud.load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (account) => {
    try {
      await api.toggleUser(account.id, account.status === 'active' ? 'disabled' : 'active');
      crud.load();
    } catch (err) {
      crud.setError(err.message);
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
    <CrudPage
      list={crud}
      banners={notice
        ? <Alert severity="success" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>
        : null}
      primary={(
        <>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('accounts_btn_add')}</Button>
          <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setMenuOpen(true)}>
            {t('accounts_btn_menu')}
          </Button>
          <Button variant="outlined" startIcon={<SettingsOutlinedIcon />} onClick={() => setTicketSetOpen(true)}>
            {t('tk_set_title')}
          </Button>
        </>
      )}
      right={(
        <>
          <Button variant="outlined" startIcon={<LockOutlinedIcon />} onClick={() => setPwdOpen(true)}>
            {t('accounts_btn_my_pwd')}
          </Button>
          <IconButton onClick={crud.load} disabled={crud.loading}><RefreshIcon /></IconButton>
        </>
      )}
      dialogs={(
        <>
          {/* 新增 / 编辑弹窗 */}
          <FormDialog
            open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm"
            title={dialog?.mode === 'add' ? t('accounts_dialog_add') : t('accounts_dialog_edit', { username: dialog?.account?.username || '' })}
            busy={saving} error={formError}
            submitLabel={dialog?.mode === 'add' ? t('btn_confirm') : t('btn_save')}
            onSubmit={submitDialog}
          >
            {dialog?.mode === 'add' ? (
              <>
                <TextField label={t('username')} size="small" fullWidth sx={{ mb: 2 }}
                  value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
                <TextField label={t('accounts_f_pwd')} type="password" size="small" fullWidth sx={{ mb: 2 }}
                  value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
                <TextField label={t('email_required_field')} type="email" size="small" fullWidth sx={{ mb: 2 }}
                  value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required
                  helperText={t('email_helper')} />
              </>
            ) : null}
            {dialog?.mode === 'edit' ? (
              <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
                <Box
                  onClick={() => avatarRef.current?.click()}
                  sx={{
                    width: 56, height: 56, borderRadius: '50%', flexShrink: 0, cursor: 'pointer',
                    overflow: 'hidden', bgcolor: 'action.hover',
                    border: '1px solid', borderColor: 'divider',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  {(newAvatar || dialog.account?.avatarUrl) ? (
                    <Box
                      component="img" src={newAvatar || dialog.account?.avatarUrl} alt=""
                      sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Typography sx={{ fontSize: 20, fontWeight: 700, color: 'text.secondary' }}>
                      {String(dialog.account?.username || '?').slice(0, 1).toUpperCase()}
                    </Typography>
                  )}
                </Box>
                <Box>
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="outlined" onClick={() => avatarRef.current?.click()}>
                      {t('accounts_avatar_pick')}
                    </Button>
                    {(newAvatar || dialog.account?.avatarUrl) && (
                      <Button size="small" color="error" onClick={() => setNewAvatar('')}>
                        {t('accounts_avatar_clear')}
                      </Button>
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.disabled">{t('accounts_avatar_hint')}</Typography>
                </Box>
                <input ref={avatarRef} type="file" accept="image/*" hidden onChange={pickAvatar} />
              </Stack>
            ) : null}
            <TextField label={t('accounts_f_nick')} size="small" fullWidth sx={{ mb: 2 }}
              value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
            <Divider sx={{ my: 1 }} />
            <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>{t('accounts_f_perms')}</Typography>
            <PermissionPicker value={form.permissions} menuDefs={MENU_LIST} onChange={(permissions) => setForm({ ...form, permissions })} />
          </FormDialog>

          {/* 修改我的密码弹窗 */}
          <FormDialog
            open={pwdOpen} onClose={() => setPwdOpen(false)}
            title={t('accounts_btn_my_pwd')}
            busy={pwdSaving} error={pwdError}
            onSubmit={submitPwd}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('pwd_f_old')} type="password" size="small" fullWidth
                value={pwdForm.oldPassword} onChange={(e) => setPwdForm({ ...pwdForm, oldPassword: e.target.value })} required />
              <TextField label={t('pwd_f_new')} type="password" size="small" fullWidth
                value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} required />
              <TextField label={t('pwd_f_confirm')} type="password" size="small" fullWidth
                value={pwdForm.confirm} onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })} required />
            </Stack>
          </FormDialog>

          {/* 调整中台菜单（2026-10-02 由「模板库」页迁来） */}
          <MenuConfigDialog
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            settings={menuSettings}
            onSaved={onMenuSaved}
          />

          {/* 工单设置（2026-10-04 由「工单管理」页迁来；可扩展配置容器） */}
          <TicketSettingsDialog open={ticketSetOpen} onClose={() => setTicketSetOpen(false)} username={user?.username} />
        </>
      )}
    >
      {/* 改绑邮箱弹窗（验证码发到新邮箱验证归属）——须在 dialog 条件块之外，独立开关 */}
      <ChangeEmailDialog
        open={!!emailTarget} onClose={() => setEmailTarget(null)} account={emailTarget}
        onChanged={() => { setEmailTarget(null); crud.load(); }}
      />
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('username')}</TableCell>
            <TableCell>{t('users_col_email')}</TableCell>
            <TableCell>{t('accounts_f_nick')}</TableCell>
            <TableCell>{t('accounts_col_perms')}</TableCell>
            <TableCell>{t('col_last_login')}</TableCell>
            <TableCell>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.rows.length === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5, color: 'text.secondary' }}>
              {t('accounts_empty')}
            </TableCell></TableRow>
          )}
          {crud.pagedRows.map((a, idx) => (
            <TableRow key={a.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                <Tooltip title={t('accounts_tip_edit')}>
                  <IconButton size="small" onClick={() => openEdit(a)}><EditOutlinedIcon fontSize="small" /></IconButton>
                </Tooltip>
                <Tooltip title={t('email_change_title')}>
                  <IconButton size="small" onClick={() => setEmailTarget(a)}><MailOutlinedIcon fontSize="small" /></IconButton>
                </Tooltip>
                {a.id !== user?.id && (
                  <Tooltip title={a.status === 'active' ? t('st_disabled') : t('st_active')}>
                    <IconButton size="small" color={a.status === 'active' ? 'warning' : 'success'} onClick={() => toggle(a)}>
                      {a.status === 'active' ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                )}
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
              <TableCell>
                <Chip size="small" color={a.status === 'active' ? 'success' : 'default'} variant="outlined"
                  label={a.status === 'active' ? t('st_active') : t('chip_disabled')} />
              </TableCell>
              <TableCell sx={{ fontWeight: 600 }}>
                {a.username}
                {a.id === user?.id && <Chip size="small" label={t('accounts_chip_current')} sx={{ ml: 1 }} />}
              </TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{a.email || '-'}</TableCell>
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
    </CrudPage>
  );
}
