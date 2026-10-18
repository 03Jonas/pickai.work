/**
 * pickai.work V2.2 · 终端 · 内容库（工作流 / Skill / 知识库）
 *
 * 终端侧定位 = **二次加工 + 分发中心**：**能看 / 能改 / 能推**，但**不做「新建」**
 * —— 内容只从中台「上传到终端」而来（`POST /api/agent/upload-content`）。
 *
 * 「改」的范围 = **元信息级**（名称 / 描述 / 正文 / 启用 / 挂载关系）：
 * 工作流的**节点配置本体**不在可改范围（那是中台 `WorkflowEditor` 的职责，整体搬运成本过高）。
 *
 * 「推」= 选目标（实例多选 / 组织分组）→ 后端写各实例期望态 + bump 版本 →
 * 既有心跳对账送达（≤60s、离线不丢、幂等）。**分配与推送是同一个动作**。
 *
 * ⚠️ 两种「分组」别混淆：
 *   · 本页左栏 = **内容分组**（`content_groups`，仅终端整理用，**不参与推送**）
 *   · 分发弹窗里的分组 = **组织分组**（`org_groups`，实例归组 → 决定「推给谁」）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Stack, Tabs, Tab, Button, IconButton, Chip, Typography, Table, TableHead,
  TableBody, TableRow, TableCell, TextField, FormControlLabel, Checkbox, Divider, Alert,
  CircularProgress, Snackbar, Dialog, DialogTitle, DialogContent, DialogActions, MenuItem,
} from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import StorefrontIcon from '@mui/icons-material/Storefront';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import AddIcon from '@mui/icons-material/Add';
import GroupSidebar from '../components/GroupSidebar';
import FormShell from '../components/FormShell';
import ListShell from '../components/ListShell';
import RowActions from '@shared/components/RowActions';
import FilterChips from '@shared/components/FilterChips';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useConfirm } from '@shared/components/ConfirmDialog';
import { api } from '../api';
import { useT } from '../i18n';

const TYPES = ['workflow', 'skill', 'knowledge', 'logs'];
const UNGROUPED = '__ungrouped__';
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
/** 分发日志的动作 → Chip 色（分发=主色 / 下载=信息蓝 / 撤回=警示） */
const LOG_ACTION_COLOR = { assign: 'primary', download: 'info', revoke: 'warning' };

const fmtTime = (s) => {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function ContentPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();

  const [type, setType] = useState('workflow');
  const [groups, setGroups] = useState([]);
  const [err, setErr] = useState('');
  const [snack, setSnack] = useState('');

  const [editing, setEditing] = useState(null);      // 详情对象（编辑弹窗）
  const [assigning, setAssigning] = useState(null);  // 详情对象（单条分发弹窗）
  const [groupDlg, setGroupDlg] = useState(null);    // { id?, name }（分组新建/改名）
  const [busy, setBusy] = useState(false);

  // ---- 批量操作（对齐中台：工具行进按钮 → 列表勾选 → 弹窗确认）----
  // 一个统一的批量模式覆盖三种动作（分发 / 调整分组 / 删除）—— 勾选一次即可做任一操作
  const [batchMode, setBatchMode] = useState(false);
  const [sel, setSel] = useState(() => new Set());   // 选中的内容 id
  const [batchBusy, setBatchBusy] = useState(false);
  const [moveDlg, setMoveDlg] = useState(false);     // 调整分组弹窗
  const [moveToId, setMoveToId] = useState(UNGROUPED);
  const [moveErr, setMoveErr] = useState('');
  const [batchAssignOpen, setBatchAssignOpen] = useState(false);

  const notify = (m) => { setSnack(m); window.setTimeout(() => setSnack(''), 2400); };

  const isLogs = type === 'logs';
  // 工作流 / Skill / 知识库 都有内容分组（分发记录没有）
  // ⚠️ 2026-10-17：知识库原本被排除 —— 后端 `content.moveToGroup(type)` 与 `content_groups.type`
  //    本就是**按 type 通用**的（表列、批量接口、i18n 都已就位），前端只需放开这一个开关。
  const hasGroups = type === 'workflow' || type === 'skill' || type === 'knowledge';

  // ---- 列表骨架（设计规范 §6）：`useCrudList` + `ListShell`（工具行 + 分页表格），与其他终端列表页同款 ----
  // ⚠️ 左栏「内容分组」直接复用 `list.filter` 作为选中项 —— 切换分组即重算筛选，并自动回到第 1 页
  const list = useCrudList({
    fetcher: async () => {
      // 分发记录：与内容无关的独立数据源（只读流水）
      if (isLogs) return (await api.contentLogs()).items || [];
      const r = await api.contentList(type);
      if (hasGroups) {
        const g = await api.contentGroups(type);
        setGroups(g.groups || []);
      } else {
        setGroups([]);
      }
      return r.items || [];
    },
    filterFn: (f) => (row) => {
      // 分发记录：`filter` 复用为「内容类型」筛选
      if (isLogs) return f === 'all' || row.contentType === f;
      if (!hasGroups || f === 'all') return true;
      return f === UNGROUPED ? !row.groupId : String(row.groupId || '') === f;
    },
    searchFn: (kw) => (row) => (isLogs
      // 分发记录：按内容名 / 目标名 / 送达实例名搜
      ? [row.contentName, row.targetName, (row.instanceIds || []).join(' ')]
      : [row.name, row.description, row.mode]
    ).some((s) => String(s || '').toLowerCase().includes(kw)),
  });
  const load = list.load;   // 编辑 / 删除 / 撤回 / 分发后刷新

  // 切换 Tab：重置分组与关键词后重新拉取（挂载时 `useCrudList` 已自动拉一次，故按「type 变化」判断，避免重复请求）
  const prevType = useRef(type);
  useEffect(() => {
    if (prevType.current === type) return;
    prevType.current = type;
    list.setFilter('all');
    list.setQ('');
    list.load();
    // 类型变了 → 已选 id 属于旧类型，必须清空（否则会拿旧 id 去删/推）
    setBatchMode(false);
    setSel(new Set());
  }, [type]);   // 依赖只放 type：list 的 setFilter / setQ / load 都是 useCallback([]) 的稳定引用

  const groupItems = useMemo(() => {
    // ⚠️ 虚拟项（全部 / 未分组）必须带 `virtual: true` —— 否则会显示编辑/删除按钮（它们不可改不可删）
    return [
      { id: 'all', name: t('content_group_all'), count: list.rows.length, virtual: true, depth: 0 },
      ...groups.map((g) => ({ id: g.id, name: g.name, count: g.count || 0, depth: 0 })),
      {
        id: UNGROUPED,
        name: t('content_group_ungrouped'),
        count: list.rows.filter((r) => !r.groupId).length,
        virtual: true,
        depth: 0,
      },
    ];
  }, [list.rows, groups, t]);

  // 空态 colSpan：内容列表 = 操作 / # / 名称 / 更新时间（4）+ 形态（工作流）+ 市场（工作流）+ 条目（知识库）+ 分组（工作流 / Skill / 知识库）
  //            分发记录 = # / 时间 / 动作 / 内容 / 目标 / 送达实例 / 操作人（7）
  const colCount = isLogs
    ? 9 // 分发记录：操作 / # / 时间 / 动作 / 内容 / 目标 / 对外地址码 / 实例 / 操作人
    : 4 + (type === 'workflow' ? 2 : 0) + (type === 'knowledge' ? 1 : 0) + (hasGroups ? 1 : 0);

  // ---- 批量：勾选范围为**当前页**（与中台工作流「调整分组」一致，避免跨页盲选）----
  const pageIds = list.pagedRows.map((r) => r.id);
  const allChecked = pageIds.length > 0 && pageIds.every((id) => sel.has(id));
  const someChecked = pageIds.some((id) => sel.has(id));
  const toggleRow = (id) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleAll = () => setSel((s) => {
    const n = new Set(s);
    if (allChecked) pageIds.forEach((id) => n.delete(id));
    else pageIds.forEach((id) => n.add(id));
    return n;
  });
  const enterBatch = () => { setSel(new Set()); setBatchMode(true); };
  const exitBatch = () => { setBatchMode(false); setSel(new Set()); };

  /** 批量允许部分成功 → 把失败条数回显成错误条 */
  const notePartial = (failed) => {
    if (failed && failed.length) setErr(t('content_batch_partial', { n: failed.length }));
  };

  const doBatchDelete = async () => {
    const okc = await confirm({
      title: t('content_batch_delete'),
      message: t('content_batch_delete_confirm', { n: sel.size }),
      danger: true,
      confirmLabel: t('btn_delete'),
    });
    if (!okc) return;
    setBatchBusy(true);
    setErr('');
    try {
      const r = await api.contentBatchDelete(type, [...sel]);
      notePartial(r.failed);
      notify(t('content_batch_deleted', { n: r.deleted }));
      exitBatch();
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBatchBusy(false); }
  };

  const doBatchMove = async () => {
    setMoveErr('');
    setBatchBusy(true);
    try {
      const r = await api.contentBatchMoveGroup(type, [...sel], moveToId === UNGROUPED ? '' : moveToId);
      if (!r || !r.ok) throw new Error((r && r.error) || t('content_batch_move_fail'));
      setMoveDlg(false);
      exitBatch();
      notePartial(r.failed);
      notify(t('content_batch_moved', { n: r.moved }));
      load();
    } catch (e) { setMoveErr(String((e && e.message) || e)); } finally { setBatchBusy(false); }
  };

  // ---- 工作流市场：上架 / 下架（**与分发正交** —— 只改市场可见性，不影响已下载实例）----
  /** 单条上架 / 下架 */
  const toggleMarket = async (row, visible) => {
    setBusy(true);
    try {
      await api.contentSetMarket(type, row.id, visible);
      notify(t(visible ? 'content_market_published_1' : 'content_market_unpublished_1', { name: row.name }));
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  /** 批量上架 / 下架（允许部分成功） */
  const doBatchMarket = async (visible) => {
    setBatchBusy(true);
    setErr('');
    try {
      const r = await api.contentBatchMarket(type, [...sel], visible);
      if (!r || !r.ok) throw new Error((r && r.error) || t('content_market_fail'));
      notePartial(r.failed);
      notify(t(visible ? 'content_market_published' : 'content_market_unpublished', { n: r.changed }));
      exitBatch();
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBatchBusy(false); }
  };

  // ---- 打开编辑（拉详情，knowledge 需要 docs）----
  const openEdit = async (row) => {
    setBusy(true);
    try {
      const r = await api.contentGet(type, row.id);
      setEditing({ ...r.item, _type: type });
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  const saveEdit = async () => {
    setBusy(true);
    setErr('');
    try {
      const patch = { name: editing.name, description: editing.description };
      if (type === 'skill') patch.content = editing.content;
      if (type === 'knowledge') patch.docs = editing.docs;
      await api.contentUpdate(type, editing.id, patch);
      setEditing(null);
      notify(t('content_saved'));
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  // ---- 分发 ----
  const openAssign = async (row) => {
    setBusy(true);
    try {
      const r = await api.contentGet(type, row.id);
      setAssigning({ ...r.item, _type: type, _targets: r.assignments || [] });
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  const remove = async (row) => {
    const okc = await confirm({ message: t('content_delete_confirm', { name: row.name }), danger: true });
    if (!okc) return;
    setBusy(true);
    try {
      await api.contentDelete(type, row.id);
      notify(t('content_deleted'));
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  /**
   * 撤回**单条分发记录**（2026-10-17；取代原「撤回该内容全部分发」）。
   * 一次只撤「内容 × 目标」这一条；目标是分组时，把该分组展开到的实例**一起**摘除。
   * ⚠️ 只从实例期望配置里摘除，**不删实例本地内容**（设计说明 §4.4）。
   */
  const revokeLog = async (logRow) => {
    const okc = await confirm({
      title: t('content_revoke'),
      message: t('content_revoke_log_confirm', {
        content: `${t(`content_type_${logRow.contentType}`)}「${logRow.contentName}」`,
        target: `${t(logRow.targetType === 'instance' ? 'content_log_target_instance' : 'content_log_target_group')}「${logRow.targetName}」`,
        n: (logRow.instances || []).length,
      }),
      danger: true,
    });
    if (!okc) return;
    setBusy(true);
    try {
      const r = await api.contentRevoke(logRow.id);
      notify(t('content_revoked_n', { n: (r && r.removed) || 1 }));
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  /**
   * 每条「内容 × 目标」四元组的**最新动作**（列表按 created_at DESC → 首见即最新）。
   * `assign` = 该分发仍有效、可撤回；`revoke` = 已撤过、不能再撤。
   */
  const revokeState = useMemo(() => {
    const m = new Map();
    for (const l of list.rows) {
      const k = `${l.contentType}:${l.contentId}:${l.targetType}:${l.targetId}`;
      if (!m.has(k)) m.set(k, l.action);
    }
    return m;
  }, [list.rows]);

  // ---- 内容分组 ----
  const saveGroup = async () => {
    setBusy(true);
    try {
      await api.contentSaveGroup(type, { id: groupDlg.id || undefined, name: groupDlg.name });
      setGroupDlg(null);
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  const delGroup = async (g) => {
    const okc = await confirm({ message: t('content_group_delete_confirm', { name: g.name }), danger: true });
    if (!okc) return;
    setBusy(true);
    try {
      await api.contentDeleteGroup(g.id);
      if (list.filter === g.id) list.setFilter('all');
      load();
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  // ==========================================================================
  return (
    <Stack spacing={1.5} sx={{ flex: 1, minHeight: 0 }}>
      <Tabs value={type} onChange={(_, v) => setType(v)} sx={{ minHeight: 38 }}>
        {TYPES.map((ty) => (
          <Tab key={ty} value={ty} label={t(`content_tab_${ty}`)} sx={{ minHeight: 38, textTransform: 'none', fontWeight: 600 }} />
        ))}
      </Tabs>

      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}

      {/* 左右两栏：左内容分组 / 右列表 */}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2 }}>
        {/* 左栏：**内容分组**（仅终端整理用，不参与推送）。
            ⚠️ 必须放在 `ListShell` **之外** —— 放 children 会被卷进列表的滚动容器导致错位（硬规范） */}
        {hasGroups && (
          <GroupSidebar
            items={groupItems}
            selected={list.filter}
            onSelect={list.setFilter}
            onAdd={() => setGroupDlg({ id: '', name: '' })}
            addLabel={t('content_group_new')}
            onEdit={(g) => setGroupDlg({ id: g.id, name: g.name })}
            editLabel={t('btn_edit')}
            onDelete={delGroup}
            delLabel={t('btn_delete')}
          />
        )}

        {/* 右侧列表：标准骨架（工具行 + 分页表格）
            列顺序（设计规范 §6.2，固定不随页面变）：操作列 → # → 名称 → 其余属性 → 时间列（最右）
            （Skill 无「状态」概念 —— 用户 2026-10-16 定 → 不设状态列） */}
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <ListShell
            list={list}
            primary={isLogs ? null : (
              batchMode ? (
                <>
                  <Button variant="contained" disabled={batchBusy || sel.size === 0}
                    startIcon={<SendOutlinedIcon />} onClick={() => setBatchAssignOpen(true)}>
                    {t('content_assign')}（{sel.size}）
                  </Button>
                  {hasGroups && (
                    <Button variant="outlined" disabled={batchBusy || sel.size === 0}
                      startIcon={<FolderOutlinedIcon />}
                      onClick={() => { setMoveErr(''); setMoveToId(UNGROUPED); setMoveDlg(true); }}>
                      {t('content_move_group')}（{sel.size}）
                    </Button>
                  )}
                  {/* 工作流专有：批量上架 / 批量下架（市场可见性） */}
                  {type === 'workflow' && (
                    <>
                      <Button variant="outlined" disabled={batchBusy || sel.size === 0}
                        startIcon={<StorefrontIcon />} onClick={() => doBatchMarket(true)}>
                        {t('content_market_publish')}（{sel.size}）
                      </Button>
                      <Button variant="outlined" disabled={batchBusy || sel.size === 0}
                        startIcon={<StorefrontOutlinedIcon />} onClick={() => doBatchMarket(false)}>
                        {t('content_market_unpublish')}（{sel.size}）
                      </Button>
                    </>
                  )}
                  <Button variant="contained" color="error" disabled={batchBusy || sel.size === 0}
                    startIcon={<DeleteOutlineIcon />} onClick={doBatchDelete}>
                    {t('content_batch_delete')}（{sel.size}）
                  </Button>
                  <Button variant="text" disabled={batchBusy} onClick={exitBatch}>{t('btn_cancel')}</Button>
                </>
              ) : (
                <Button variant="outlined" startIcon={<DeleteSweepOutlinedIcon />}
                  disabled={list.rows.length === 0} onClick={enterBatch}>
                  {t('content_batch')}
                </Button>
              )
            )}
            filters={isLogs ? (
              <FilterChips
                options={[
                  { key: 'all', label: t('content_group_all') },
                  { key: 'workflow', label: t('content_tab_workflow') },
                  { key: 'skill', label: t('content_tab_skill') },
                  { key: 'knowledge', label: t('content_tab_knowledge') },
                ]}
                value={list.filter}
                onChange={list.setFilter}
              />
            ) : null}
            banners={!isLogs && batchMode ? (
              <Alert severity="info" sx={{ mb: 2, flexShrink: 0 }}>{t('content_batch_selected', { n: sel.size })}</Alert>
            ) : null}
            searchPlaceholder={isLogs ? t('content_log_search_ph') : t('content_search_ph')}
            right={(
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                {t('content_total', { n: list.total })}
              </Typography>
            )}
          >
            {isLogs ? (
              /* 分发记录：只读流水（无操作列）—— 什么内容 · 何时 · 分发/撤回 · 给了哪个目标 · 实际落到哪些实例 */
              <Table size="small" stickyHeader sx={{ minWidth: 1140 }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
                    <TableCell sx={{ width: 56 }}>#</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_log_time')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_log_action')}</TableCell>
                    <TableCell sx={{ minWidth: 200 }}>{t('content_log_content')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_log_target')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_log_slug')}</TableCell>
                    <TableCell sx={{ minWidth: 220 }}>{t('content_log_instances')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_log_operator')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!list.loading && list.pagedRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={colCount} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                        <Typography sx={{ fontSize: 13.5 }}>{t('content_log_empty')}</Typography>
                        <Typography sx={{ fontSize: 12, mt: 0.75, color: 'text.disabled' }}>{t('content_log_empty_hint')}</Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {/* ⚠️ 行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（白屏根因） */}
                  {list.pagedRows.map((row, idx) => (
                    <TableRow key={row.id} hover>
                      {/* 撤回：只有「分发」/「下载」记录可撤 —— 四元组最新动作仍是 assign|download，且**目标仍存在** */}
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <RowActions actions={[
                          ((row.action === 'assign' || row.action === 'download') && row.targetExists !== false
                            && revokeState.get(`${row.contentType}:${row.contentId}:${row.targetType}:${row.targetId}`) === row.action)
                            ? {
                                icon: <UndoOutlinedIcon fontSize="small" />, title: t('content_revoke'),
                                color: 'warning', disabled: busy, onClick: () => revokeLog(row),
                              }
                            : { icon: <UndoOutlinedIcon fontSize="small" />, title: t('content_revoked_row'), disabled: true },
                        ]} />
                      </TableCell>
                      <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                        {list.page * list.rowsPerPage + idx + 1}
                      </TableCell>
                      <TableCell sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>{fmtTime(row.createdAt)}</TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined" color={LOG_ACTION_COLOR[row.action] || 'default'}
                          label={t(`content_log_action_${row.action}`)} />
                      </TableCell>
                      <TableCell sx={{ maxWidth: 280, ...ellipsis }}>
                        <Typography component="span" sx={{ fontSize: 11.5, color: 'text.secondary', mr: 0.75 }}>
                          {t(`content_type_${row.contentType}`)}
                        </Typography>
                        <Box component="span" sx={{ fontWeight: 600 }}>{row.contentName}</Box>
                      </TableCell>
                      <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                        {t(row.targetType === 'instance' ? 'content_log_target_instance' : 'content_log_target_group')}
                        ：{row.targetName}
                        {/* 目标已删除（实例管理里删了 / 分组删了）→ 标出来，且不给撤回（撤了也没对象） */}
                        {row.targetExists === false && (
                          <Typography component="span" sx={{ ml: 0.5, fontSize: 11.5, color: 'error.main' }}>
                            {t('content_log_target_deleted')}
                          </Typography>
                        )}
                      </TableCell>
                      {/* 对外地址码（slug）：仅实例目标有；分组无 → — */}
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                        {row.targetSlug || '—'}
                      </TableCell>
                      <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', maxWidth: 320, ...ellipsis }}>
                        {(row.instances || []).length ? row.instances.map((x) => x.name).join('、') : '—'}
                      </TableCell>
                      <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{row.operator || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
            <Table size="small" stickyHeader sx={{ minWidth: 880 }}>
              <TableHead>
                <TableRow>
                  {/* 批量模式下操作列表头变「全选」（范围为**当前页**）*/}
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {batchMode ? (
                      <Checkbox size="small" sx={{ p: 0 }} checked={allChecked}
                        indeterminate={!allChecked && someChecked} onChange={toggleAll} />
                    ) : t('col_op')}
                  </TableCell>
                  <TableCell sx={{ width: 56 }}>#</TableCell>
                  <TableCell sx={{ minWidth: 200 }}>{t('content_col_name')}</TableCell>
                  {type === 'workflow' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_col_flow')}</TableCell>}
                  {type === 'workflow' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_col_market')}</TableCell>}
                  {type === 'knowledge' && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_col_docs')}</TableCell>}
                  {hasGroups && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_col_group')}</TableCell>}
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('content_col_updated')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {!list.loading && list.pagedRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={colCount} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                      <Typography sx={{ fontSize: 13.5 }}>{t('content_empty')}</Typography>
                      <Typography sx={{ fontSize: 12, mt: 0.75, color: 'text.disabled' }}>{t('content_empty_hint')}</Typography>
                    </TableCell>
                  </TableRow>
                )}
                {/* ⚠️ 行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（白屏根因） */}
                {list.pagedRows.map((row, idx) => (
                  <TableRow key={row.id} hover selected={batchMode && sel.has(row.id)}>
                    {/* 操作列：最左。批量模式 → 勾选框；常态 → 仅图标（`RowActions` 已内置 Tooltip） */}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {batchMode ? (
                        <Checkbox size="small" sx={{ p: 0.5 }} checked={sel.has(row.id)} onChange={() => toggleRow(row.id)} />
                      ) : (
                        <RowActions actions={[
                          { icon: <EditOutlinedIcon fontSize="small" />, title: t('content_edit'), disabled: busy, onClick: () => openEdit(row) },
                          // 工作流专有：上架 / 下架（市场可见性）—— 已上架用高亮图标，未上架用普通图标
                          ...(type === 'workflow' ? [{
                            icon: row.marketVisible
                              ? <StorefrontIcon fontSize="small" />
                              : <StorefrontOutlinedIcon fontSize="small" />,
                            title: t(row.marketVisible ? 'content_market_unpublish' : 'content_market_publish'),
                            color: row.marketVisible ? 'primary' : 'default',
                            disabled: busy,
                            onClick: () => toggleMarket(row, !row.marketVisible),
                          }] : []),
                          { icon: <SendOutlinedIcon fontSize="small" />, title: t('content_assign'), color: 'primary', disabled: busy, onClick: () => openAssign(row) },
                          { icon: <DeleteOutlineIcon fontSize="small" />, title: t('btn_delete'), danger: true, disabled: busy, onClick: () => remove(row) },
                        ]} />
                      )}
                    </TableCell>
                    {/* 序号：跨页连续 */}
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                      {list.page * list.rowsPerPage + idx + 1}
                    </TableCell>
                    <TableCell sx={{ maxWidth: 280, ...ellipsis }}>
                      <Box
                        component="span"
                        sx={{ fontWeight: 600, cursor: 'pointer', '&:hover': { color: 'primary.main' } }}
                        onClick={() => openEdit(row)}
                      >
                        {row.name}
                      </Box>
                      {row.description ? (
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', ...ellipsis }}>{row.description}</Typography>
                      ) : null}
                    </TableCell>
                    {/* 形态（full / result / answer）→ 中文；⚠️ mode key 是英文标识，不在这里展示 */}
                    {type === 'workflow' && (
                      <TableCell>
                        <Chip size="small" variant="outlined" label={t(`content_flow_${row.flow || 'full'}`)} />
                      </TableCell>
                    )}
                    {/* 市场（上架状态）：已上架=主色 / 未上架=默认；点击列内文字也可直接切换 */}
                    {type === 'workflow' && (
                      <TableCell>
                        <Chip size="small" variant="outlined"
                          color={row.marketVisible ? 'primary' : 'default'}
                          label={t(row.marketVisible ? 'content_market_on' : 'content_market_off')}
                          onClick={busy ? undefined : () => toggleMarket(row, !row.marketVisible)}
                          sx={{ cursor: busy ? 'default' : 'pointer' }}
                        />
                      </TableCell>
                    )}
                    {type === 'knowledge' && (
                      <TableCell sx={{ fontSize: 12.5, color: 'text.secondary' }}>{row.docCount || 0}</TableCell>
                    )}
                    {hasGroups && (
                      <TableCell sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                        {row.groupId
                          ? ((groups.find((g) => g.id === row.groupId) || {}).name || '—')
                          : t('content_group_ungrouped')}
                      </TableCell>
                    )}
                    <TableCell sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>{fmtTime(row.updatedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            )}
          </ListShell>
        </Box>
      </Box>

      {/* ---- 编辑（元信息级）---- */}
      <FormShell
        open={!!editing} onClose={() => setEditing(null)}
        title={`${t('content_edit')} · ${t(`content_type_${type}`)}`}
        busy={busy} onSubmit={saveEdit} submitLabel={t('btn_save')} maxWidth="sm"
      >
        {editing && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('content_f_name')} value={editing.name || ''} required
              onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <TextField label={t('content_f_desc')} value={editing.description || ''} multiline minRows={2}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
            {/* Skill 无「状态」概念（用户 2026-10-16 定）→ 只改名称 / 描述 / 正文 */}
            {type === 'skill' && (
              <TextField label={t('content_f_body')} value={editing.content || ''} multiline minRows={8}
                onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
            )}
            {type === 'knowledge' && (
              <Box>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{t('content_f_docs')}</Typography>
                  <Button size="small" startIcon={<AddIcon />}
                    onClick={() => setEditing({ ...editing, docs: [...(editing.docs || []), { title: '', content: '' }] })}>
                    {t('content_f_add_doc')}
                  </Button>
                </Stack>
                <Stack spacing={1.25}>
                  {(editing.docs || []).map((d, i) => (
                    <Box key={i} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                        <TextField size="small" fullWidth label={t('content_f_doc_title')} value={d.title || ''}
                          onChange={(e) => setEditing({ ...editing, docs: editing.docs.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)) })} />
                        <IconButton size="small" onClick={() => setEditing({ ...editing, docs: editing.docs.filter((_, k) => k !== i) })}>
                          <DeleteOutlineIcon sx={{ fontSize: 17 }} />
                        </IconButton>
                      </Stack>
                      <TextField size="small" fullWidth multiline minRows={3} label={t('content_f_doc_content')} value={d.content || ''}
                        onChange={(e) => setEditing({ ...editing, docs: editing.docs.map((x, k) => (k === i ? { ...x, content: e.target.value } : x)) })} />
                    </Box>
                  ))}
                </Stack>
              </Box>
            )}
            {type === 'workflow' && (
              <Alert severity="info" sx={{ py: 0.5 }}>{t('content_edit_scope_hint')}</Alert>
            )}
          </Stack>
        )}
      </FormShell>

      {/* ---- 分发（单条 / 批量共用同一个弹窗）---- */}
      <AssignDialog
        open={!!assigning || batchAssignOpen}
        onClose={() => { setAssigning(null); setBatchAssignOpen(false); }}
        item={assigning}
        ids={batchAssignOpen ? [...sel] : null}
        type={type} t={t}
        onDone={(n) => {
          const wasBatch = batchAssignOpen;
          setAssigning(null);
          setBatchAssignOpen(false);
          if (wasBatch) { exitBatch(); notify(t('content_batch_assigned', { n })); }
          else notify(t('content_assigned'));
          load();
        }}
        setErr={setErr}
      />

      {/* ---- 批量调整分组（对齐中台工作流「调整分组」交互：弹窗里选目标分组）---- */}
      <Dialog open={moveDlg} onClose={() => setMoveDlg(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('content_move_group')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>{t('content_move_group_for', { n: sel.size })}</Typography>
          <TextField select size="small" fullWidth autoFocus label={t('content_col_group')}
            value={moveToId} onChange={(e) => { setMoveToId(e.target.value); setMoveErr(''); }}>
            {groups.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
            <MenuItem value={UNGROUPED}>{t('content_group_ungrouped')}</MenuItem>
          </TextField>
          {moveErr && <Alert severity="error" sx={{ mt: 1.5 }}>{moveErr}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMoveDlg(false)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={batchBusy} onClick={doBatchMove}>{t('btn_confirm')}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- 内容分组新建 / 改名 ---- */}
      <FormShell
        open={!!groupDlg} onClose={() => setGroupDlg(null)}
        title={groupDlg && groupDlg.id ? t('content_group_rename') : t('content_group_new')}
        busy={busy} onSubmit={saveGroup} submitLabel={t('btn_save')} maxWidth="xs"
      >
        {groupDlg && (
          <TextField sx={{ mt: 1 }} fullWidth label={t('content_group_name')} value={groupDlg.name}
            onChange={(e) => setGroupDlg({ ...groupDlg, name: e.target.value })} />
        )}
      </FormShell>

      {confirmDialog}
      <Snackbar open={!!snack} message={snack} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
    </Stack>
  );
}

// ===========================================================================
// 分发弹窗：选目标（实例多选 + 组织分组多选）→ 写各实例期望态
// 单条（item）与批量（ids）共用：批量 = 对每条内容做同一组目标的 assign（replace 语义）
// ===========================================================================
function AssignDialog({ open, onClose, item, ids, type, t, onDone, setErr }) {
  const [instances, setInstances] = useState([]);
  const [orgGroups, setOrgGroups] = useState([]);
  const [sel, setSel] = useState(new Set());   // "instance:<id>" / "group:<id>"
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const isBatch = Array.isArray(ids) && ids.length > 0;
  const count = isBatch ? ids.length : 1;
  // ⚠️ 依赖里不能用 `ids` 数组本身（调用方每次渲染都会新建 → effect 反复执行）→ 用拼串做键
  const idKey = isBatch ? ids.join(',') : '';

  useEffect(() => {
    if (!open) return undefined;
    if (!isBatch && !item) return undefined;
    let alive = true;
    setLoading(true);
    // 单条：回显当前目标；批量：**不回显**（replace 语义下以本次勾选为准，弹窗内有明确提示）
    setSel(isBatch ? new Set() : new Set((item._targets || []).map((a) => `${a.targetType}:${a.targetId}`)));
    (async () => {
      try {
        const [r1, r2] = await Promise.all([api.instances(), api.groups()]);
        if (!alive) return;
        setInstances(r1.instances || []);
        // 组织分组是**两级树**（listGroupTree → { tree, ungrouped }）→ 摊平供多选，子分组加缩进
        const flat = [];
        for (const g of (r2.tree || [])) {
          flat.push({ id: g.id, name: g.name });
          for (const c of (g.children || [])) flat.push({ id: c.id, name: `　${c.name}` });
        }
        setOrgGroups(flat);
      } catch (e) { setErr(String((e && e.message) || e)); } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [open, item, idKey, isBatch, setErr]);

  const toggle = (key) => {
    const next = new Set(sel);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSel(next);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const targets = [...sel].map((k) => {
        const [targetType, targetId] = k.split(':');
        return { targetType, targetId };
      });
      if (isBatch) {
        const r = await api.contentBatchAssign(type, ids, targets);
        onDone(r.assigned || 0);
      } else {
        await api.contentAssign(type, item.id, targets);
        onDone(1);
      }
    } catch (e) { setErr(String((e && e.message) || e)); } finally { setBusy(false); }
  };

  return (
    <FormShell
      open={open} onClose={onClose} busy={busy} onSubmit={submit}
      title={isBatch
        ? `${t('content_assign')} · ${t('content_batch_selected', { n: count })}`
        : `${t('content_assign')} · ${item ? item.name : ''}`}
      submitLabel={t('content_assign_submit')} maxWidth="sm"
    >
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <Alert severity="info" sx={{ py: 0.5 }}>{t('content_assign_hint')}</Alert>
        {/* 批量 = replace 语义 → 必须显式告知会覆盖原有目标 */}
        {isBatch && <Alert severity="warning" sx={{ py: 0.5 }}>{t('content_batch_assign_hint', { n: count })}</Alert>}
        {loading ? (
          <Box sx={{ py: 5, textAlign: 'center' }}><CircularProgress size={20} /></Box>
        ) : (
          <>
            <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }}>{t('content_assign_groups')}</Typography>
            {orgGroups.length === 0
              ? <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>—</Typography>
              : orgGroups.map((g) => (
                <FormControlLabel key={g.id}
                  control={<Checkbox size="small" checked={sel.has(`group:${g.id}`)} onChange={() => toggle(`group:${g.id}`)} />}
                  label={<Typography sx={{ fontSize: 13 }}>{g.name}</Typography>}
                />
              ))}
            <Divider />
            <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }}>{t('content_assign_instances')}</Typography>
            <Box sx={{ maxHeight: 240, overflow: 'auto' }}>
              {instances.length === 0
                ? <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>—</Typography>
                : instances.map((i) => (
                  <FormControlLabel key={i.id}
                    control={<Checkbox size="small" checked={sel.has(`instance:${i.id}`)} onChange={() => toggle(`instance:${i.id}`)} />}
                    label={<Typography sx={{ fontSize: 13 }}>{i.name}{i.slug ? ` · ${i.slug}` : ''}</Typography>}
                  />
                ))}
            </Box>
          </>
        )}
      </Stack>
    </FormShell>
  );
}
