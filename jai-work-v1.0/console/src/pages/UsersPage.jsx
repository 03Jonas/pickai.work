/**
 * JAI-work 业务中台 · 用户管理（2026-10-02 分组化改造，15-用户分组与工作流授权）
 * 左右两栏：左栏用户分组树（新建/编辑/删除，支持子分组），右栏当前分组下的用户表。
 * 分组为授权实体：工作流可见范围按分组判定（授权向下穿透、可见向上穿透）。
 * 「全部用户」为虚拟视图；「未分组」为系统组（不可删/不可改名），新增用户默认归入。
 */
import React, { useEffect, useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, TextField, Stack, IconButton, Tooltip, MenuItem, Checkbox,
  Paper, List, ListItemButton, ListItemText, Typography, Box, Alert,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import AddIcon from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import KeyIcon from '@mui/icons-material/Key';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import PageToolbar from '../components/PageToolbar';
import PagedList from '../components/PagedList';
import FilterChips from '../components/FilterChips';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';

// 系统兜底组（与 server/db.cjs UNGROUPED_USER_GROUP_ID 对应）
const GROUP_ALL = 'all';
const GROUP_NONE = 'ug_uncategorized';

/** 平铺分组行 → 按层级排序（父在前子缩进，同层按 sort）；几十行，内存递归足够 */
function sortGroupsTree(groups) {
  const childrenOf = (pid) => groups
    .filter((g) => (g.parent_id || null) === pid)
    .sort((a, b) => (a.sort - b.sort) || String(a.created_at).localeCompare(String(b.created_at)));
  const out = [];
  const walk = (pid, depth) => {
    for (const g of childrenOf(pid)) {
      out.push({ ...g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export default function UsersPage() {
  const t = useT();

  // ---- 分组 ----
  const [groups, setGroups] = useState([]);
  const [curGroup, setCurGroup] = useState(GROUP_ALL);   // 左栏当前选中
  const [groupDialog, setGroupDialog] = useState(null);  // { id|null, name, parent_id }（null id = 新建）
  const [groupError, setGroupError] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);

  const loadGroups = () => {
    api.listUserGroups()
      .then((d) => setGroups(d.groups || []))
      .catch(() => {});
  };

  // 组 id → 组名映射（系统组显示当前语言文案）
  // 「未分组」是系统组且有自己的固定文案；其他系统组（如内测组）显示真实名称
  const groupNameOf = (g) => (g.id === GROUP_NONE ? t('ugroup_none') : g.name);
  const groupNameById = (id) => {
    const g = groups.find((x) => x.id === (id || GROUP_NONE));
    return g ? groupNameOf(g) : t('ugroup_none');
  };

  // ---- 用户列表（状态筛选 / 分组过滤 / 搜索 / 分页统一走公共 hook）----
  const list = useCrudList({
    fetcher: async () => {
      const d = await api.listUsers();
      // 只显示用户端用户；平台管理员（role=admin）由「账号管理」模块负责
      return (d.users || []).filter((u) => u.role !== 'admin');
    },
    filterFn: (f) => (u) => {
      if (f !== 'all' && u.status !== f) return false;
      if (curGroup === GROUP_ALL) return true;
      return (u.groupId || GROUP_NONE) === curGroup;
    },
    searchFn: (kw) => (u) => [u.username, u.nickname].some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  useEffect(() => { loadGroups(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.setPage(0); }, [curGroup]); // eslint-disable-line react-hooks/exhaustive-deps

  // 分组弹窗：编辑可改名/改上级；可选项排除自己（不能把自己挂到自己/后代下，服务端同样校验）
  const groupFormItems = sortGroupsTree(groups)
    .filter((g) => !groupDialog?.id || g.id !== groupDialog.id)
    .map((g) => ({ value: g.id, label: `${'　'.repeat(g.depth)}${groupNameOf(g)}` }));

  const saveGroup = async () => {
    setGroupError('');
    if (!groupDialog.name.trim()) { setGroupError(t('ugroup_required')); return; }
    setGroupSaving(true);
    try {
      const r = groupDialog.id
        ? await api.updateUserGroup(groupDialog.id, { name: groupDialog.name.trim(), parent_id: groupDialog.parent_id || null })
        : await api.createUserGroup({ name: groupDialog.name.trim(), parent_id: groupDialog.parent_id || null });
      if (!r.ok) { setGroupError(r.error || t('ugroup_save_fail')); return; }
      setGroupDialog(null);
      loadGroups();
    } catch (err) {
      setGroupError(err.message);
    } finally {
      setGroupSaving(false);
    }
  };

  const delGroup = async (g) => {
    const n = g.count || 0;
    const msg = n > 0
      ? t('ugroup_del_confirm', { name: groupNameOf(g), n })
      : t('ugroup_del_confirm_empty', { name: groupNameOf(g) });
    if (!window.confirm(msg)) return;
    try {
      await api.deleteUserGroup(g.id);
      if (curGroup === g.id) setCurGroup(GROUP_ALL); else loadGroups();
      list.load();
      loadGroups();
    } catch (err) { list.setError(err.message); }
  };

  // ---- 代开账号 ----
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', email: '', nickname: '', groupId: GROUP_NONE });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const createUser = async () => {
    setFormError('');
    if (!form.username.trim() || form.password.length < 6 || !form.email.trim()) {
      setFormError(t('users_err_form'));
      return;
    }
    setSaving(true);
    try {
      await api.createUser({
        username: form.username.trim(), password: form.password,
        email: form.email.trim(),
        nickname: form.nickname.trim() || form.username.trim(),
        group_id: form.groupId === GROUP_NONE ? '' : form.groupId,
      });
      setOpen(false);
      setForm({ username: '', password: '', email: '', nickname: '', groupId: curGroup === GROUP_ALL ? GROUP_NONE : curGroup });
      list.load();
      loadGroups(); // 分组计数变化
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // ---- 批量调整分组（多选模式：工具栏进按钮 → 列表勾选 → 弹窗选目标组，一次批量移动）----
  const [moveMode, setMoveMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveGroupId, setMoveGroupId] = useState(GROUP_NONE);
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);

  const toggleRow = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const allChecked = list.rows.length > 0 && list.rows.every((u) => selected.has(u.id));
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(list.rows.map((u) => u.id)));
  const exitMoveMode = () => { setMoveMode(false); setSelected(new Set()); };
  const doMove = async () => {
    setMoveError('');
    setMoving(true);
    try {
      const r = await api.batchSetUserGroup([...selected], moveGroupId === GROUP_NONE ? '' : moveGroupId);
      if (!r.ok) throw new Error(r.error || t('ugroup_save_fail'));
      setMoveOpen(false);
      exitMoveMode();
      list.load();
      loadGroups(); // 分组计数变化
    } catch (err) {
      setMoveError(err.message);
    } finally {
      setMoving(false);
    }
  };

  // ---- 重置密码 ----
  const [resetUser, setResetUser] = useState(null);
  const [resetPwd, setResetPwd] = useState('');
  const [resetMsg, setResetMsg] = useState('');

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

  // 左栏分组项：全部用户（虚拟）→ 组树（未分组系统组排最前）
  const groupItems = [
    { id: GROUP_ALL, name: t('ugroup_all'), virtual: true, count: list.rows.length, depth: 0 },
    ...sortGroupsTree(groups),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行（与全站列表页一致：主操作在左，筛选+搜索在右） */}
      <PageToolbar
        primary={(
          <>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => {
              setForm({ username: '', password: '', nickname: '', groupId: curGroup === GROUP_ALL ? GROUP_NONE : curGroup });
              setFormError(''); setOpen(true);
            }}>
              {t('users_btn_add')}
            </Button>
            {moveMode ? (
              <>
                <Button variant="contained" startIcon={<DriveFileMoveOutlinedIcon />}
                  disabled={selected.size === 0}
                  onClick={() => { setMoveGroupId(GROUP_NONE); setMoveError(''); setMoveOpen(true); }}>
                  {t('ugroup_move')}
                </Button>
                <Button variant="text" onClick={exitMoveMode}>{t('btn_cancel')}</Button>
              </>
            ) : (
              <Button variant="outlined" startIcon={<DriveFileMoveOutlinedIcon />}
                onClick={() => setMoveMode(true)}>
                {t('ugroup_move')}
              </Button>
            )}
          </>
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
        search={{ placeholder: t('users_search_ph'), value: list.q, onChange: (e) => list.setQ(e.target.value) }}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={() => { list.load(); loadGroups(); }}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      />
      {list.error && <ErrorAlert error={list.error} sx={{ flexShrink: 0 }} onClose={() => list.setError('')} />}
      {moveMode && (
        <Alert severity="info" sx={{ mb: 2, flexShrink: 0 }}>{t('ugroup_batch_hint', { n: selected.size })}</Alert>
      )}

      {/* 左右两栏：左分组树 / 右用户表 */}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2 }}>
        {/* 左栏：分组树 */}
        <Paper variant="outlined" sx={{ width: 250, flexShrink: 0, p: 1.25, display: 'flex', flexDirection: 'column' }}>
          <Button variant="contained" fullWidth startIcon={<AddIcon />}
            onClick={() => { setGroupDialog({ id: null, name: '', parent_id: curGroup === GROUP_ALL ? '' : curGroup }); setGroupError(''); }}
            sx={{ mb: 1 }}>
            {t('ugroup_add')}
          </Button>
          <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {groupItems.map((g) => (
              <ListItemButton
                key={g.id}
                selected={curGroup === g.id}
                onClick={() => setCurGroup(g.id)}
                sx={{ borderRadius: 1.5, mb: 0.25, pl: 1 + (g.depth || 0) * 2 }}
              >
                <ListItemText
                  primary={g.virtual || g.system ? (
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <span>{g.virtual ? g.name : groupNameOf(g)}</span>
                      {!g.virtual && (
                        <Typography component="span" sx={{ fontSize: 10, color: 'text.disabled', border: '1px solid', borderColor: 'divider', borderRadius: 0.5, px: 0.5 }}>
                          {t('ugroup_sys')}
                        </Typography>
                      )}
                    </Stack>
                  ) : g.name}
                  sx={{ '& .MuiListItemText-primary': { fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }}
                />
                {/* 右侧：计数常驻；编辑/删除仅当前选中分组显示（React 条件渲染，无 CSS 隐藏） */}
                <Stack direction="row" spacing={0.25} alignItems="center" sx={{ flexShrink: 0 }}>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', bgcolor: 'action.hover', borderRadius: 2, px: 1 }}>
                    {g.count || 0}
                  </Typography>
                  {curGroup === g.id && !g.virtual && !g.system && (
                    <>
                      <Tooltip title={t('ugroup_rename')}>
                        <IconButton size="small" onClick={(e) => {
                          e.stopPropagation();
                          setGroupDialog({ id: g.id, name: g.name, parent_id: g.parent_id || '' });
                          setGroupError('');
                        }}>
                          <EditOutlinedIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t('ugroup_del')}>
                        <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); delGroup(g); }}>
                          <DeleteOutlineIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Stack>
              </ListItemButton>
            ))}
          </List>
        </Paper>

        {/* 右栏：当前分组用户表 */}
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <PagedList
            page={list.page}
            rowsPerPage={list.rowsPerPage}
            count={list.total}
            loading={list.loading}
            onPageChange={list.setPage}
            onRowsPerPageChange={list.changeRowsPerPage}
          >
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {moveMode ? (
                      <Checkbox size="small" sx={{ p: 0.5 }} checked={allChecked}
                        indeterminate={!allChecked && list.rows.some((u) => selected.has(u.id))}
                        onChange={toggleAll} />
                    ) : t('col_op')}
                  </TableCell>
                  <TableCell sx={{ width: 56 }}>#</TableCell>
                  <TableCell>{t('col_status')}</TableCell>
                  <TableCell>{t('username')}</TableCell>
                  <TableCell>{t('users_f_nick')}</TableCell>
                  <TableCell>{t('ugroup_col')}</TableCell>
                  <TableCell>{t('users_col_email')}</TableCell>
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
                    {moveMode ? (
                      <Checkbox size="small" sx={{ p: 0.5 }} checked={selected.has(u.id)} onChange={() => toggleRow(u.id)} />
                    ) : (
                      <>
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
                              disabled={u.username === 'admin'} onClick={() => {
                                const next = u.status === 'active' ? 'disabled' : 'active';
                                api.toggleUser(u.id, next).then(() => list.load()).catch((err) => alert(err.message));
                              }}>
                              {u.status === 'active' ? <BlockIcon fontSize="small" /> : <CheckCircleOutlineIcon fontSize="small" />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      </>
                    )}
                  </TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
                    <TableCell>
                      <Chip size="small" label={u.status === 'active' ? t('chip_normal') : t('chip_disabled')}
                        color={u.status === 'active' ? 'success' : 'error'} variant="outlined" />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{u.username}</TableCell>
                    <TableCell>{u.nickname || '-'}</TableCell>
                    <TableCell>{groupNameById(u.groupId)}</TableCell>
                    <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{u.email || '-'}</TableCell>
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
          </PagedList>
        </Box>
      </Box>

      {/* 分组新建/编辑弹窗 */}
      <FormDialog
        open={!!groupDialog}
        onClose={() => setGroupDialog(null)}
        title={groupDialog?.id ? t('ugroup_rename') : t('ugroup_add')}
        busy={groupSaving} error={groupError}
        submitLabel={t('save')}
        onSubmit={saveGroup}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField autoFocus size="small" fullWidth
            label={t('ugroup_name')}
            value={groupDialog?.name || ''}
            onChange={(e) => setGroupDialog((s) => ({ ...s, name: e.target.value }))} />
          <TextField select size="small" fullWidth
            label={t('ugroup_parent')}
            value={groupDialog?.parent_id || ''}
            onChange={(e) => setGroupDialog((s) => ({ ...s, parent_id: e.target.value }))}>
            <MenuItem value="">{t('ugroup_parent_none')}</MenuItem>
            {groupFormItems.map((g) => (
              <MenuItem key={g.value} value={g.value}>{g.label}</MenuItem>
            ))}
          </TextField>
        </Stack>
      </FormDialog>

      {/* 批量调整分组弹窗（多选模式下确认目标分组） */}
      <FormDialog
        open={moveOpen} onClose={() => setMoveOpen(false)}
        title={t('ugroup_dialog_move')}
        busy={moving} error={moveError}
        onSubmit={doMove}
      >
        <Typography variant="body2" sx={{ mb: 2 }}>
          {t('ugroup_batch_for', { n: selected.size })}
        </Typography>
        <TextField select size="small" fullWidth autoFocus
          label={t('ugroup_col')}
          value={moveGroupId}
          onChange={(e) => setMoveGroupId(e.target.value)}>
          {groupItems.filter((g) => !g.virtual).map((g) => (
            <MenuItem key={g.id} value={g.id}>{groupNameOf(g)}</MenuItem>
          ))}
        </TextField>
      </FormDialog>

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
          <TextField label={t('users_f_email')} size="small" fullWidth
            value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <TextField label={t('users_f_pwd')} type="password" size="small" fullWidth
            value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <TextField label={t('users_f_nick')} size="small" fullWidth
            value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
          <TextField select size="small" fullWidth
            label={t('ugroup_col')}
            value={form.groupId}
            onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
            {groupItems.filter((g) => !g.virtual).map((g) => (
              <MenuItem key={g.id} value={g.id}>{groupNameOf(g)}</MenuItem>
            ))}
          </TextField>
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
    </Box>
  );
}
