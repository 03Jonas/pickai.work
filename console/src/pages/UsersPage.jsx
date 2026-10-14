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
  Typography, Box, Alert, LinearProgress,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import CaptchaField from '@shared/components/CaptchaField';
import SendCodeButton from '@shared/components/SendCodeButton';
import useCountdown from '@shared/hooks/useCountdown';
import AddIcon from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import KeyIcon from '@mui/icons-material/Key';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import PageToolbar from '@shared/components/PageToolbar';
import PagedList from '../components/PagedList';
import FilterChips from '@shared/components/FilterChips';
import EmptyState from '@shared/components/EmptyState';
import GroupSidebar from '../components/GroupSidebar';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import { useConfirm } from '@shared/components/ConfirmDialog';

// 系统兜底组（与 server/db.cjs UNGROUPED_USER_GROUP_ID 对应）
const GROUP_ALL = 'all';
const GROUP_NONE = 'ug_uncategorized';
// 「AI 测试组」（与 server/db.cjs AI_TEST_GROUP_ID 对应）：加入该组需双重安全验证（图形 + 邮箱验证码）
const AI_TEST_GROUP_ID = 'ug_ai_test';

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

/**
 * 空间余量单元格：小进度条（**已用**比例，越满越该注意）+ 剩余百分比文字。
 * 配额为 0 = 不限 → 显示「不限」。数据来自 `/api/admin/users`（服务端一次遍历 + 30s 缓存）。
 */
function StorageCell({ used, quota }) {
  const t = useT();
  const quotaBytes = Number(quota) || 0;
  if (!quotaBytes) return <Typography variant="caption" color="text.secondary">{t('storage_unlimited')}</Typography>;
  const usedPct = Math.min(100, Math.round(((Number(used) || 0) / quotaBytes) * 100));
  const freePct = 100 - usedPct;
  const color = freePct < 10 ? 'error' : freePct < 30 ? 'warning' : 'success';
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 130 }}>
      <LinearProgress
        variant="determinate"
        value={usedPct}
        color={color}
        sx={{ width: 64, height: 6, borderRadius: 3, bgcolor: 'action.hover' }}
      />
      <Typography variant="caption" sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
        {t('users_storage_free', { pct: freePct })}
      </Typography>
    </Box>
  );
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
    searchFn: (kw) => (u) => String(u.username || '').toLowerCase().includes(kw),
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

  const [confirmDialog, confirm] = useConfirm();

  const delGroup = async (g) => {
    const n = g.count || 0;
    const msg = n > 0
      ? t('ugroup_del_confirm', { name: groupNameOf(g), n })
      : t('ugroup_del_confirm_empty', { name: groupNameOf(g) });
    if (!(await confirm({ title: t('delete'), message: msg, danger: true }))) return;
    try {
      await api.deleteUserGroup(g.id);
      if (curGroup === g.id) setCurGroup(GROUP_ALL); else loadGroups();
      list.load();
      loadGroups();
    } catch (err) { list.setError(err.message); }
  };

  // ---- 代开账号 ----
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', email: '', groupId: GROUP_NONE });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // ---- 「加入 AI 测试组」安全验证（2026-10-11；同日修订：验证码发到**被加入账号**的邮箱）----
  // 仅当目标分组 = AI 测试组时需要：图形验证码 + 邮箱验证码（**逐个账号各一个**，全部通过才放行）。
  // 移出 AI 测试组 / 其他分组一律不显示、不校验。
  const [aiCap, setAiCap] = useState(null);        // { id, svg }
  const [aiCapInput, setAiCapInput] = useState('');
  const [aiCodes, setAiCodes] = useState({});      // key（账号 id 或邮箱）→ 该账号的验证码
  const [aiHint, setAiHint] = useState(null);
  const [aiSending, setAiSending] = useState(false);
  const [aiCountdown, setAiCountdown] = useCountdown();

  const loadAiCaptcha = React.useCallback(() => {
    api.getCaptcha().then((d) => { setAiCap(d); setAiCapInput(''); }).catch(() => {});
  }, []);
  // 打开弹窗时重置并预取一张图形验证码
  const resetAiVerify = () => { setAiCodes({}); setAiHint(null); loadAiCaptcha(); };
  const setAiCode = (key, val) => setAiCodes((m) => ({ ...m, [key]: val }));

  /** 发送验证码：给每个目标账号的邮箱各发一封（代开账号 → 新账号邮箱） */
  const sendAiCode = async (targets) => {
    setAiHint(null);
    if (!targets.length) { setAiHint({ severity: 'warning', text: t('ugroup_ai_verify_required') }); return; }
    setAiSending(true);
    try {
      const payload = targets[0].kind === 'email'
        ? { email: targets[0].email }
        : { user_ids: targets.map((x) => x.id) };
      const r = await api.sendAiGroupCode(payload);
      const sent = Array.isArray(r.sent) ? r.sent : [];
      const filled = {};
      let dev = null;
      for (const s of sent) {
        const tg = targets.find((x) => String(x.email).toLowerCase() === String(s.email).toLowerCase());
        if (tg && s.devCode) { filled[tg.key] = s.devCode; dev = s.devCode; }
      }
      if (Object.keys(filled).length) {
        setAiCodes((m) => ({ ...m, ...filled }));
        setAiHint({ severity: 'info', text: t('dev_code_hint', { code: dev }) });
      } else {
        setAiHint({ severity: 'success', text: t('ugroup_ai_sent', { n: targets.length }) });
      }
      setAiCountdown(60);
    } catch (err) {
      setAiHint({ severity: 'error', text: err.message });
    } finally {
      setAiSending(false);
    }
  };

  /** 校验是否已填写（图形码 + 每个目标账号的邮箱码）；未填 → 返回错误文案 */
  const aiGroupMissing = (targets) => {
    if (!aiCapInput.trim()) return t('ugroup_ai_verify_required');
    if (targets.some((tg) => !String(aiCodes[tg.key] || '').trim())) return t('ugroup_ai_verify_required');
    return '';
  };

  /** 提交字段：代开账号（单个邮箱码） */
  const aiEmailExtra = (targets) => ({
    captchaId: aiCap?.id, captcha: aiCapInput.trim(),
    emailCode: String(aiCodes[targets[0]?.key] || '').trim(),
  });
  /** 提交字段：批量移动（每账号一个邮箱码，键 = 用户 id） */
  const aiCodesExtra = (targets) => ({
    captchaId: aiCap?.id, captcha: aiCapInput.trim(),
    codes: Object.fromEntries(targets.map((tg) => [tg.key, String(aiCodes[tg.key] || '').trim()])),
  });

  /** 加入 AI 测试组的验证输入块：图形验证码（1 个）+ 每个账号一个邮箱验证码 */
  const renderAiVerify = (targets) => (
    <Box sx={{ mt: 2, pt: 1.5, borderTop: '1px dashed', borderColor: 'divider' }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        {t('ugroup_ai_verify_hint')}
      </Typography>
      {aiHint && <Alert severity={aiHint.severity} sx={{ mb: 1.5 }}>{aiHint.text}</Alert>}
      <CaptchaField
        value={aiCapInput} onChange={(e) => setAiCapInput(e.target.value)}
        svg={aiCap?.svg} onRefresh={loadAiCaptcha}
        label={t('captcha')} placeholder={t('captcha_ph')} refreshTitle={t('captcha_refresh')}
        sx={{ mb: 1.5 }} />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <SendCodeButton size="small" variant="outlined" sending={aiSending} cooldown={aiCountdown}
          onSend={() => sendAiCode(targets)} labelSend={t('send_code')} labelResend={(s) => t('resend_in', { s })} />
        <Typography variant="caption" color="text.secondary">
          {t('ugroup_ai_send_hint', { n: targets.length })}
        </Typography>
      </Stack>
      {targets.map((tg) => (
        <Stack key={tg.key} direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="caption" title={`${tg.label}${tg.email ? `（${tg.email}）` : ''}`}
            sx={{ width: 150, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {tg.label}
          </Typography>
          <TextField size="small" fullWidth label={t('email_code')} autoComplete="one-time-code"
            value={aiCodes[tg.key] || ''} onChange={(e) => setAiCode(tg.key, e.target.value)}
            inputProps={{ inputMode: 'numeric', maxLength: 6 }} />
        </Stack>
      ))}
    </Box>
  );

  // 代开账号时的验证目标 = 表单里填的新账号邮箱
  const createEmailKey = form.email.trim().toLowerCase();
  const createAiTargets = createEmailKey
    ? [{ key: createEmailKey, email: createEmailKey, label: form.email.trim(), kind: 'email' }]
    : [];

  const createUser = async () => {
    setFormError('');
    if (!form.username.trim() || form.password.length < 6 || !form.email.trim()) {
      setFormError(t('users_err_form'));
      return;
    }
    const joinAiGroup = form.groupId === AI_TEST_GROUP_ID;
    if (joinAiGroup) { const miss = aiGroupMissing(createAiTargets); if (miss) { setFormError(miss); return; } }
    setSaving(true);
    try {
      await api.createUser({
        username: form.username.trim(), password: form.password,
        email: form.email.trim(),
        group_id: form.groupId === GROUP_NONE ? '' : form.groupId,
        ...(joinAiGroup ? aiEmailExtra(createAiTargets) : {}),
      });
      setOpen(false);
      setForm({ username: '', password: '', email: '', groupId: curGroup === GROUP_ALL ? GROUP_NONE : curGroup });
      list.load();
      loadGroups(); // 分组计数变化
    } catch (err) {
      setFormError(err.message);
      if (joinAiGroup) loadAiCaptcha(); // 图形验证码一次性，失败即换图
    } finally {
      setSaving(false);
    }
  };

  // ---- 批量调整分组（多选模式：工具栏进按钮 → 列表勾选 → 弹窗选目标组，一次批量移动）----
  const [moveMode, setMoveMode] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveGroupId, setMoveGroupId] = useState(GROUP_NONE);
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);

  // selected 存 Map(id → 用户对象)：加入 AI 测试组时要按账号展示邮箱验证码输入，需 username/email
  const toggleRow = (u) => setSelected((m) => {
    const n = new Map(m);
    if (n.has(u.id)) n.delete(u.id); else n.set(u.id, u);
    return n;
  });
  const allChecked = list.rows.length > 0 && list.rows.every((u) => selected.has(u.id));
  const toggleAll = () => setSelected(allChecked ? new Map() : new Map(list.rows.map((u) => [u.id, u])));
  const exitMoveMode = () => { setMoveMode(false); setSelected(new Map()); };
  // 批量移动的验证目标：每个被选账号（key = 用户 id）
  const moveTargets = [...selected.values()].map((u) => ({
    key: u.id, id: u.id, email: u.email || '', label: u.username, kind: 'user',
  }));
  const doMove = async () => {
    setMoveError('');
    const joinAiGroup = moveGroupId === AI_TEST_GROUP_ID;
    if (joinAiGroup) { const miss = aiGroupMissing(moveTargets); if (miss) { setMoveError(miss); return; } }
    setMoving(true);
    try {
      const r = await api.batchSetUserGroup([...selected.keys()], moveGroupId === GROUP_NONE ? '' : moveGroupId,
        joinAiGroup ? aiCodesExtra(moveTargets) : {});
      if (!r.ok) throw new Error(r.error || t('ugroup_save_fail'));
      setMoveOpen(false);
      exitMoveMode();
      list.load();
      loadGroups(); // 分组计数变化
    } catch (err) {
      setMoveError(err.message);
      if (joinAiGroup) loadAiCaptcha(); // 图形验证码一次性，失败即换图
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
              setForm({ username: '', password: '', email: '', groupId: curGroup === GROUP_ALL ? GROUP_NONE : curGroup });
              setFormError(''); resetAiVerify(); setOpen(true);
            }}>
              {t('users_btn_add')}
            </Button>
            {moveMode ? (
              <>
                <Button variant="contained" startIcon={<DriveFileMoveOutlinedIcon />}
                  disabled={selected.size === 0}
                  onClick={() => { setMoveGroupId(GROUP_NONE); setMoveError(''); resetAiVerify(); setMoveOpen(true); }}>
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
        <GroupSidebar
          items={groupItems}
          selected={curGroup}
          onSelect={setCurGroup}
          onAdd={() => { setGroupDialog({ id: null, name: '', parent_id: curGroup === GROUP_ALL ? '' : curGroup }); setGroupError(''); }}
          addLabel={t('ugroup_add')}
          onEdit={(g) => { setGroupDialog({ id: g.id, name: g.name, parent_id: g.parent_id || '' }); setGroupError(''); }}
          editLabel={t('ugroup_rename')}
          onDelete={delGroup}
          delLabel={t('ugroup_del')}
          renderName={(g) => g.virtual || g.system ? (
            <Stack direction="row" spacing={0.75} alignItems="center">
              <span>{g.virtual ? g.name : groupNameOf(g)}</span>
              {!g.virtual && (
                <Typography component="span" sx={{ fontSize: 10, color: 'text.disabled', border: '1px solid', borderColor: 'divider', borderRadius: '4px', px: 0.5 }}>
                  {t('ugroup_sys')}
                </Typography>
              )}
            </Stack>
          ) : g.name}
        />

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
            <Table size="small" stickyHeader sx={{ minWidth: 1240 }}>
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
                  <TableCell>{t('users_col_id')}</TableCell>
                  <TableCell>{t('ugroup_col')}</TableCell>
                  <TableCell>{t('users_col_email')}</TableCell>
                  <TableCell>{t('col_last_login')}</TableCell>
                  <TableCell>{t('col_created')}</TableCell>
                  <TableCell>{t('users_col_storage')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.total === 0 && !list.loading && (
                  <EmptyState variant="row" colSpan={9}
                    title={list.rows.length === 0 ? t('users_empty') : t('users_no_match')} />
                )}
                {list.pagedRows.map((u, idx) => (
                  <TableRow key={u.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {moveMode ? (
                      <Checkbox size="small" sx={{ p: 0.5 }} checked={selected.has(u.id)} onChange={() => toggleRow(u)} />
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
                    {/* 用户 ID：支持/排查时按它定位（等宽字体便于核对） */}
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                      {u.id}
                    </TableCell>
                    <TableCell>{groupNameById(u.groupId)}</TableCell>
                    <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{u.email || '-'}</TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                      {u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : t('never_logged')}
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                      {fmtDateTime(u.created_at)}
                    </TableCell>
                    <TableCell>
                      <StorageCell used={u.usedBytes} quota={u.quotaBytes} />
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
        {moveGroupId === AI_TEST_GROUP_ID && renderAiVerify(moveTargets)}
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
            value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })}
            name="u_new_email" autoComplete="off" />
          <TextField label={t('users_f_pwd')} type="password" size="small" fullWidth
            value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}
            name="u_new_pwd" autoComplete="new-password" />
          <TextField select size="small" fullWidth
            label={t('ugroup_col')}
            value={form.groupId}
            onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
            {groupItems.filter((g) => !g.virtual).map((g) => (
              <MenuItem key={g.id} value={g.id}>{groupNameOf(g)}</MenuItem>
            ))}
          </TextField>
          {form.groupId === AI_TEST_GROUP_ID && renderAiVerify(createAiTargets)}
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
          {t('users_reset_for', { user: resetUser?.username || '' })}
        </Typography>
        {resetMsg && resetMsg.startsWith('✓') && (
          <Alert severity="success" sx={{ mb: 2 }}>{resetMsg}</Alert>
        )}
        <TextField label={t('users_f_new_pwd')} type="password" size="small" fullWidth autoFocus
          value={resetPwd} onChange={(e) => setResetPwd(e.target.value)}
          name="u_reset_pwd" autoComplete="new-password" />
      </FormDialog>
      {confirmDialog}
    </Box>
  );
}
