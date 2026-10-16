/**
 * pickai.work 业务中台 · 工作流排序（独立二级页，2026-10-08）
 *
 * 由工作流列表页工具行「排序」进入（替换原排序弹窗）。
 * 列表范围：向导可见的工作流（正常 active + 已锁定）——它们的顺序就是**用户端新项目向导卡片顺序**。
 *
 * 两种检索维度（均为**用户端**口径，与工作流「可见范围」同源）：
 *   · 按分组 —— 命中「可见范围」里勾选了该分组的工作流（config.audience.groupIds）
 *   · 按人员 —— 命中「可见范围」里指定了该**用户端用户**的工作流（config.audience.userIds）
 * 两条件 AND 叠加（再叠加关键词搜索）；已选条件以 Chip 展示、可单独 ×，或一键「重置」。
 *
 * 排序操作（置顶 / 上移 / 下移）作用于**全量顺序**（含被筛掉的行），落库后重拉 —— 顺序即所见即所得；
 * 因此行内序号取「全量顺序」中的位置，首/末禁用判断也基于全量，不受筛选影响。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell,
  Button, Stack, Chip, Tooltip, IconButton, TextField, MenuItem, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { fmtDateTime } from '@shared/utils/format';
import { workflowStatusColor, workflowFlowColor } from '../constants';
import { api } from '../api';
import { useT } from '../i18n';
import CrudPage from '../components/CrudPage';
import { useCrudList } from '@shared/hooks/useCrudList';

// 「未分组」系统组固定 id（与 server/db.cjs UNGROUPED_USER_GROUP_ID 对应）：只有它显示专有文案
const GROUP_NONE = 'ug_uncategorized';
const ellipsis = { maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/** 向导可见 = 正常（active）或已锁定（草稿/停用不下发用户端，不占视觉位） */
const isWizardVisible = (m) => (m.config?.status || 'active') === 'active' || !!m.locked;

export default function WorkflowSortPage({ onBack }) {
  const t = useT();
  const [groups, setGroups] = useState([]);
  const [users, setUsers] = useState([]); // 用户端用户（人员筛选口径）
  const [groupId, setGroupId] = useState('');
  const [userId, setUserId] = useState('');

  const crud = useCrudList({
    fetcher: async () => (await api.listModes()).modes || [],
    // 分组 / 人员是外部 state，filterFn 闭包每次渲染都读最新值 → 两条件 AND 叠加（+ 仅向导可见）
    filterFn: () => (row) => {
      if (!isWizardVisible(row)) return false;
      const aud = row.config?.audience || {};
      if (groupId && !(aud.groupIds || []).map(String).includes(groupId)) return false;
      if (userId && !(aud.userIds || []).map(String).includes(userId)) return false;
      return true;
    },
    searchFn: (kw) => (row) => [row.mode, row.meta?.name, row.meta?.desc]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  // 分组 + 用户端用户（下拉选项）；取不到时下拉只剩「全部」，不影响排序
  useEffect(() => {
    api.listUserGroups().then((r) => setGroups(r.groups || [])).catch(() => { /* 静默 */ });
    api.listUsers().then((r) => setUsers(r.users || [])).catch(() => { /* 静默 */ });
  }, []);

  // 全量可见顺序（不受筛选影响）→ 行序号与「是否首/末」都取这里，保证排序语义正确
  const allVisible = useMemo(() => crud.rows.filter(isWizardVisible), [crud.rows]);
  const orderOf = useMemo(() => new Map(allVisible.map((m, i) => [m.mode, i])), [allVisible]);
  const total = allVisible.length;

  const groupName = (id) => {
    const g = groups.find((x) => String(x.id) === String(id));
    return g ? (g.id === GROUP_NONE ? t('ugroup_none') : g.name) : id;
  };
  const userName = (id) => {
    const u = users.find((x) => String(x.id) === String(id));
    return u ? u.username : id;
  };
  /** 可见范围文案：公开 / 按分组（N）/ 按用户（N） */
  const audienceLabel = (a) => {
    const scope = a?.scope || 'public';
    if (scope === 'group') return t('wf_aud_group', { n: (a.groupIds || []).length });
    if (scope === 'user') return t('wf_aud_user', { n: (a.userIds || []).length });
    return t('wf_aud_public');
  };

  const move = async (mode, dir) => {
    try { await api.moveMode(mode, dir); crud.load(); } // 顺序即语义，重拉保证与服务端一致
    catch (e) { crud.setError(e.message); }
  };
  const clearGroup = () => { setGroupId(''); crud.setPage(0); };
  const clearUser = () => { setUserId(''); crud.setPage(0); };
  const clearQ = () => { crud.setQ(''); crud.setPage(0); };
  const reset = () => { setGroupId(''); setUserId(''); crud.setQ(''); crud.setPage(0); };
  const hasFilter = !!groupId || !!userId || !!crud.q.trim();

  return (
    <CrudPage
      list={crud}
      banners={hasFilter ? (
        /* 已选条件 Chip（可单独移除）+ 一键重置 */
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2, flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary">{t('wf_sort_filtered')}</Typography>
          {groupId && <Chip size="small" label={`${t('wf_sort_by_group')}：${groupName(groupId)}`} onDelete={clearGroup} />}
          {userId && <Chip size="small" label={`${t('wf_sort_by_user')}：${userName(userId)}`} onDelete={clearUser} />}
          {!!crud.q.trim() && <Chip size="small" label={`${t('wf_search_ph')}：${crud.q.trim()}`} onDelete={clearQ} />}
          <Button size="small" onClick={reset}>{t('wf_sort_reset')}</Button>
        </Stack>
      ) : null}
      primary={(
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={onBack}>{t('btn_back')}</Button>
          <Typography variant="caption" color="text.secondary">{t('wf_sort_page_hint')}</Typography>
        </Stack>
      )}
      filters={(
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField select size="small" sx={{ width: 168 }} label={t('wf_sort_by_group')} value={groupId}
            onChange={(e) => { setGroupId(e.target.value); crud.setPage(0); }}>
            <MenuItem value="">{t('wf_sort_group_all')}</MenuItem>
            {groups.map((g) => (
              <MenuItem key={g.id} value={g.id}>{g.id === GROUP_NONE ? t('ugroup_none') : g.name}</MenuItem>
            ))}
          </TextField>
          <TextField select size="small" sx={{ width: 168 }} label={t('wf_sort_by_user')} value={userId}
            onChange={(e) => { setUserId(e.target.value); crud.setPage(0); }}>
            <MenuItem value="">{t('wf_sort_user_all')}</MenuItem>
            {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.username}</MenuItem>)}
          </TextField>
        </Stack>
      )}
      searchPlaceholder={t('wf_search_ph')}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
    >
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 64 }}>{t('wf_sort_order')}</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('wf_flow_col')}</TableCell>
            <TableCell>{t('wf_audience')}</TableCell>
            <TableCell>{t('wf_meta_name')}</TableCell>
            <TableCell>{t('wf_meta_desc')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.total === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {hasFilter ? t('wf_sort_empty') : t('wf_empty')}
            </TableCell></TableRow>
          )}
          {/* 行变量必须叫 row（叫 t 会遮蔽 i18n 的 t） */}
          {crud.pagedRows.map((row) => {
            const order = orderOf.get(row.mode); // 全量顺序中的位置（0 基）
            const first = order === 0;
            const last = order === total - 1;
            return (
              <TableRow key={row.mode} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={t('wf_sort_top')}><span>
                    <IconButton size="small" disabled={first} onClick={() => move(row.mode, 'top')}><VerticalAlignTopIcon fontSize="small" /></IconButton>
                  </span></Tooltip>
                  <Tooltip title={t('wf_sort_up')}><span>
                    <IconButton size="small" disabled={first} onClick={() => move(row.mode, 'up')}><ArrowUpwardIcon fontSize="small" /></IconButton>
                  </span></Tooltip>
                  <Tooltip title={t('wf_sort_down')}><span>
                    <IconButton size="small" disabled={last} onClick={() => move(row.mode, 'down')}><ArrowDownwardIcon fontSize="small" /></IconButton>
                  </span></Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                  {Number.isInteger(order) ? order + 1 : '-'}
                </TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={workflowStatusColor(row.config?.status)}
                    label={t(`wf_status_${row.config?.status || 'active'}`)} />
                </TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={workflowFlowColor(row.config?.flow)}
                    label={t(`wf_flow_${row.config?.flow || 'full'}`)} />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Typography variant="caption" color="text.secondary">{audienceLabel(row.config?.audience)}</Typography>
                </TableCell>
                <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {row.meta?.name || row.mode}
                  {row.locked && <LockOutlinedIcon sx={{ fontSize: 13, ml: 0.5, verticalAlign: 'middle', color: 'text.disabled' }} />}
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', ...ellipsis }}>
                  <Tooltip title={row.meta?.desc || ''}><span>{row.meta?.desc}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                  {row.createdAt ? fmtDateTime(row.createdAt) : '-'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </CrudPage>
  );
}
