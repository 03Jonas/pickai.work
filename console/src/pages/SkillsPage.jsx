/**
 * pickai.work 业务中台 · Skill 仓库
 * skill = markdown 提示词片段（领域知识包），供工作流 LLM 节点挂载，执行时注入模型。
 * 支持：新建（粘贴文本 / 上传 .md/.txt 文件）、编辑、启停、删除。
 * 列表形态与「模型管理」一致：工具行 + 分页表格（CrudPage / useCrudList）。
 */
import React, { useState, useRef, useMemo, useEffect } from 'react';
import RowActions from '@shared/components/RowActions';
import GroupSidebar from '@shared/components/GroupSidebar';
import {
  Table, TableHead, TableBody, TableRow, TableCell, Box, MenuItem,
  Button, Chip, Alert, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, IconButton, Tooltip, Stack, Typography, InputAdornment, CircularProgress, Checkbox,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { fmtDateTime } from '@shared/utils/format';
import { api } from '../api';
import { useT } from '../i18n';
import CrudPage from '../components/CrudPage';
import FilterChips from '@shared/components/FilterChips';
import UnlockDialog from '../components/UnlockDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useFilePicker } from '@shared/hooks/useFilePicker';

const EMPTY = { id: '', name: '', description: '', content: '', enabled: true, groupId: '' };
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const SK_UNGROUPED = 'skg_uncategorized'; // 系统兜底组（与 server UNGROUPED_SK_GROUP_ID 对应）

export default function SkillsPage() {
  const t = useT();

  // ---- Skill 分组（2026-10-15）：左栏管理 + 归属筛选 ----
  // 分组是**纯组织维度**（仅用于整理，不参与任何授权/受众判定 —— 与工作流分组不同）
  const [curGroup, setCurGroup] = useState('all'); // 'all' | 分组 id
  const curGroupRef = useRef('all');
  const [groupList, setGroupList] = useState([]);
  const [allTotal, setAllTotal] = useState(0);
  const [groupDialog, setGroupDialog] = useState(null); // { id?, name }
  const [groupError, setGroupError] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);
  const [delGroupTarget, setDelGroupTarget] = useState(null);

  // 列表状态（拉取 / 分页）统一交给公共 hook；分组筛选在 fetcher 内做（数据一次全拉）
  const crud = useCrudList({
    fetcher: async () => {
      const all = (await api.listSkills()).skills || [];
      const g = curGroupRef.current;
      if (g === 'all') return all;
      if (g === SK_UNGROUPED) return all.filter((s) => !s.groupId);
      return all.filter((s) => s.groupId === g);
    },
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      if (f === 'enabled') return !!row.enabled;
      return !row.enabled;
    },
    searchFn: (kw) => (row) => [row.name, row.description]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const loadGroups = async () => {
    try {
      const r = await api.listSkillGroups();
      setGroupList(r.groups || []);
      setAllTotal(r.total || 0);
    } catch { /* 分组加载失败不影响主列表 */ }
  };
  useEffect(() => { loadGroups(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** 左栏项：虚拟「全部」+ 各分组（含系统兜底组） */
  const groupSidebarItems = useMemo(() => ([
    { id: 'all', name: t('sk_group_all'), count: allTotal, virtual: true },
    ...groupList.map((g) => ({ id: g.id, name: g.name, count: g.count, system: !!g.system })),
  ]), [groupList, allTotal, t]);

  const changeGroup = (gid) => {
    curGroupRef.current = gid;
    setCurGroup(gid);
    crud.setPage(0);
    crud.load();
  };

  const openGroupAdd = () => { setGroupDialog({ id: null, name: '' }); setGroupError(''); };
  const openGroupRename = (g) => { setGroupDialog({ id: g.id, name: g.name }); setGroupError(''); };
  const saveGroup = async () => {
    const nm = String(groupDialog?.name || '').trim();
    if (!nm) { setGroupError(t('sk_group_name_required')); return; }
    setGroupSaving(true);
    try {
      await api.saveSkillGroup({ id: groupDialog.id || undefined, name: nm });
      setGroupDialog(null);
      await loadGroups();
    } catch (e) { setGroupError(e.message); } finally { setGroupSaving(false); }
  };

  const doDelGroup = async () => {
    const g = delGroupTarget;
    setDelGroupTarget(null);
    if (!g) return;
    try {
      await api.deleteSkillGroup(g.id);
      if (curGroupRef.current === g.id) changeGroup('all'); else crud.load();
      loadGroups();
    } catch (e) { crud.setError(e.message); }
  };

  /** 分组名（空/未知 → 返回空串，由调用方显示「未分组」） */
  const groupNameOf = (gid) => (groupList.find((g) => g.id === gid) || {}).name || '';

  const [editing, setEditing] = useState(null); // {id?, name...} | null
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  // AI 生成草稿（仅新建；与「新建工作流」同款交互：描述场景 → 兜底模型生成 → 自动填表单）
  const [aiScene, setAiScene] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState(null); // { type, text }

  const openAdd = () => {
    setEditing({ ...EMPTY });
    setAiScene('');
    setAiMsg(null);
  };

  const doAiDraft = async () => {
    const scene = aiScene.trim();
    if (!scene) return;
    setAiBusy(true);
    setAiMsg(null);
    try {
      const r = await api.draftSkill(scene);
      if (!r.ok) { setAiMsg({ type: 'error', text: r.error || t('sk_ai_fail') }); return; }
      setEditing((s) => ({ ...(s || EMPTY), name: r.draft.name, description: r.draft.description, content: r.draft.content }));
      setAiMsg({ type: 'success', text: t('sk_ai_ok', { model: r.model || '-' }) });
    } catch (e) {
      setAiMsg({ type: 'error', text: e.message });
    } finally {
      setAiBusy(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.saveSkill(editing);
      // 顺序由服务端决定（创建时间倒序）→ 重拉保证与列表一致（编辑旧 Skill 不会错误置顶）
      crud.load();
      loadGroups(); // 分组计数可能变化（新建/改归属）
      setEditing(null);
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s) => {
    try {
      await api.saveSkill({ ...s, enabled: !s.enabled });
      crud.setRows((l) => l.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      crud.setError(e.message);
    }
  };

  /** 锁定 = 自由操作；解锁走 UnlockDialog 双重验证（密码 + 管理员邮箱验证码） */
  const doLock = async (s) => {
    try {
      const r = await api.lockSkill(s.id);
      crud.setRows((l) => l.map((x) => (x.id === s.id ? { ...x, locked: r.skill?.locked } : x)));
    } catch (e) {
      crud.setError(e.message);
    }
  };
  const doUnlock = async (creds) => api.unlockSkill(unlockTarget.id, creds);
  const [unlockTarget, setUnlockTarget] = useState(null);

  // ---- 批量调整分组（对齐工作流 / 用户管理：工具栏进按钮 → 列表勾选 → 弹窗选目标组）----
  // ⚠️ 分组只在**列表上**调整，新建 / 编辑弹窗**不再出现分组字段**（用户 2026-10-17 定）
  const [moveMode, setMoveMode] = useState(false);
  const [sel, setSel] = useState(() => new Map()); // id → row
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveToId, setMoveToId] = useState('');    // '' = 未分组（Skill 的 groupId 为空即未分组）
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);

  const remove = async (id) => {
    try {
      await api.deleteSkill(id);
      crud.setRows((l) => l.filter((x) => x.id !== id));
      loadGroups(); // 分组计数 -1
      setConfirmDel(null);
    } catch (e) {
      crud.setError(e.message);
    }
  };

  // ---- 批量调整分组（与工作流同款交互）----
  const toggleRow = (row) => setSel((n) => {
    const m = new Map(n);
    if (m.has(row.id)) m.delete(row.id); else m.set(row.id, row);
    return m;
  });
  const allChecked = crud.pagedRows.length > 0 && crud.pagedRows.every((r) => sel.has(r.id));
  const toggleAll = () => setSel(allChecked ? new Map() : new Map(crud.pagedRows.map((r) => [r.id, r])));
  const exitMoveMode = () => { setMoveMode(false); setSel(new Map()); };

  const doBatchMove = async () => {
    setMoveError('');
    setMoving(true);
    try {
      const r = await api.batchMoveSkillsToGroup([...sel.keys()], moveToId);
      if (!r || !r.ok) throw new Error((r && r.error) || t('sk_group_move_fail'));
      setMoveOpen(false);
      exitMoveMode();
      crud.load();
      loadGroups(); // 分组计数变化
    } catch (e) { setMoveError(e.message); } finally { setMoving(false); }
  };

  // 上传 .md/.txt → 填入编辑器内容（useFilePicker 统一文件选择读取）
  const filePicker = useFilePicker({
    accept: '.md,.markdown,.txt', mode: 'text',
    validate: (f) => (f.size > 64 * 1024 ? t('sk_file_too_big') : undefined),
    onPick: (text, f) => {
      setEditing((s) => ({ ...(s || EMPTY), content: text, name: (s?.name || f.name.replace(/\.(md|txt|markdown)$/i, '')) }));
    },
    onError: (msg) => { crud.setError(msg); },
  });

  return (
    /* ⚠️ 左栏必须放在 CrudPage **之外**：CrudPage 内部已渲染 PagedList（自带分页器与滚动容器），
       若把「左栏 + 又一个 PagedList」塞进 children，会出现**两个分页器**，且左栏被卷进表格滚动区。
       （2026-10-16 修复：分组侧栏上提一层，children 只留 <Table>。） */
    <Box sx={{ display: 'flex', gap: 2, flex: 1, minHeight: 0 }}>
      <GroupSidebar
        items={groupSidebarItems}
        selected={curGroup}
        onSelect={changeGroup}
        onAdd={openGroupAdd}
        addLabel={t('sk_group_add')}
        onEdit={openGroupRename}
        editLabel={t('sk_group_rename')}
        onDelete={(g) => setDelGroupTarget(g)}
        delLabel={t('sk_group_del')}
        renderName={(g) => (g.virtual ? g.name : (g.system ? (
          <Stack direction="row" spacing={0.75} alignItems="center">
            <span>{g.name}</span>
            <Typography component="span" sx={{ fontSize: 10, color: 'text.disabled', border: '1px solid', borderColor: 'divider', borderRadius: '4px', px: 0.5 }}>
              {t('sk_group_sys')}
            </Typography>
          </Stack>
        ) : g.name))}
      />
    <CrudPage
      list={crud}
      primary={(
        <>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>
            {t('sk_new')}
          </Button>
          <Button variant="outlined" startIcon={<UploadOutlinedIcon />} onClick={filePicker.open}>
            {t('sk_upload')}
          </Button>
          <input {...filePicker.inputProps} />
          {/* 批量调整分组：与工作流 / 用户管理同款交互（进入移动模式 → 列表勾选 → 选目标组） */}
          {moveMode ? (
            <>
              <Button variant="contained" color="primary" disabled={sel.size === 0 || moving}
                startIcon={<FolderOutlinedIcon />}
                onClick={() => { setMoveError(''); setMoveToId(''); setMoveOpen(true); }}>
                {t('sk_group_move')}（{sel.size}）
              </Button>
              <Button variant="text" onClick={exitMoveMode}>{t('btn_cancel')}</Button>
            </>
          ) : (
            <Button variant="outlined" startIcon={<FolderOutlinedIcon />}
              onClick={() => { setSel(new Map()); setMoveMode(true); }}>
              {t('sk_group_move')}
            </Button>
          )}
        </>
      )}
      filters={(
        <FilterChips
          options={[
            { key: 'all', label: t('sk_filter_all') },
            { key: 'enabled', label: t('st_normal') },
            { key: 'disabled', label: t('st_disabled') },
          ]}
          value={crud.filter}
          onChange={crud.setFilter}
        />
      )}
      searchPlaceholder={t('sk_search_ph')}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      dialogs={(
        <>
          {/* 新建 / 编辑弹窗 */}
          <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{editing?.id ? t('sk_edit') : t('sk_new')}</DialogTitle>
            <DialogContent>
              {editing && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  {/* AI 生成草稿（仅新建）：描述场景 → 平台兜底模型生成 → 自动填入下方表单 */}
                  {!editing.id && (
                    <>
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <TextField label={t('sk_ai_scene')} size="small" multiline minRows={2} maxRows={6} fullWidth
                          value={aiScene} placeholder={t('sk_ai_scene_ph')}
                          onChange={(e) => setAiScene(e.target.value)} />
                        <Button variant="outlined" onClick={doAiDraft} disabled={aiBusy || !aiScene.trim()}
                          startIcon={aiBusy ? <CircularProgress size={14} /> : <AutoAwesomeOutlinedIcon />}
                          sx={{ mt: 0.5, whiteSpace: 'nowrap', flexShrink: 0 }}>
                          {aiBusy ? t('sk_ai_generating') : t('sk_ai_btn')}
                        </Button>
                      </Stack>
                      {aiMsg && <Alert severity={aiMsg.type} sx={{ py: 0.25 }}>{aiMsg.text}</Alert>}
                    </>
                  )}
                  {/* 分组**不在这里**调整 —— 走列表工具栏的「调整分组」（与工作流 / 用户管理一致，
                      用户 2026-10-17 定：新建 / 编辑弹窗只填内容，归类在列表上批量做） */}
                  <TextField label={t('sk_name')} size="small" value={editing.name} required
                    onChange={(e) => setEditing((s) => ({ ...s, name: e.target.value }))} />
                  <TextField label={t('sk_desc')} size="small" value={editing.description}
                    onChange={(e) => setEditing((s) => ({ ...s, description: e.target.value }))} />
                  <TextField label={t('sk_content')} multiline minRows={10} maxRows={22} value={editing.content} required
                    placeholder={t('sk_content_ph')}
                    onChange={(e) => setEditing((s) => ({ ...s, content: e.target.value }))}
                    InputProps={{
                      endAdornment: (
                        <InputAdornment position="end" sx={{ alignSelf: 'flex-start', mt: 1 }}>
                          <Tooltip title={t('sk_upload')}>
                            <IconButton size="small" onClick={filePicker.open}><UploadOutlinedIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        </InputAdornment>
                      ),
                    }} />
                  <Alert severity="info" sx={{ py: 0.5 }}>{t('sk_content_hint')}</Alert>
                </Stack>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setEditing(null)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={saving || !editing?.name?.trim() || !editing?.content?.trim()} onClick={save}>
                {t('save')}
              </Button>
            </DialogActions>
          </Dialog>

          {/* 删除确认 */}
          <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)}>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('sk_del_title')}</DialogTitle>
            <DialogContent>
              <Typography>{t('sk_del_msg', { name: confirmDel?.name || '' })}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDel(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={() => remove(confirmDel.id)}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* 分组：新建 / 重命名 */}
          <Dialog open={!!groupDialog} onClose={() => setGroupDialog(null)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{groupDialog?.id ? t('sk_group_rename') : t('sk_group_add')}</DialogTitle>
            <DialogContent>
              <TextField autoFocus fullWidth size="small" sx={{ mt: 1 }} label={t('sk_group_name')}
                value={groupDialog?.name || ''} error={!!groupError} helperText={groupError}
                onChange={(e) => { setGroupDialog((s) => ({ ...s, name: e.target.value })); setGroupError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') saveGroup(); }} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setGroupDialog(null)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={groupSaving} onClick={saveGroup}>{t('save')}</Button>
            </DialogActions>
          </Dialog>

          {/* 分组：删除确认（组内 Skill 回「未分组」，不删 Skill） */}
          <Dialog open={!!delGroupTarget} onClose={() => setDelGroupTarget(null)}>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('sk_group_del')}</DialogTitle>
            <DialogContent>
              <Typography>{t('sk_group_del_confirm', { name: delGroupTarget?.name || '', n: delGroupTarget?.count || 0 })}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDelGroupTarget(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={doDelGroup}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* 批量调整分组：确认目标分组（与工作流 / 用户管理同款交互） */}
          <Dialog open={moveOpen} onClose={() => setMoveOpen(false)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('sk_group_move')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2" sx={{ mb: 2 }}>{t('sk_group_move_for', { n: sel.size })}</Typography>
              <TextField select size="small" fullWidth autoFocus label={t('sk_group_col')}
                value={moveToId} onChange={(e) => { setMoveToId(e.target.value); setMoveError(''); }}>
                {groupList.filter((g) => !g.system).map((g) => (
                  <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>
                ))}
                <MenuItem value="">{t('sk_group_none')}</MenuItem>
              </TextField>
              {moveError && <Alert severity="error" sx={{ mt: 1.5 }}>{moveError}</Alert>}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setMoveOpen(false)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={moving} onClick={doBatchMove}>{t('btn_confirm')}</Button>
            </DialogActions>
          </Dialog>

          {/* 解锁双重验证（Skill 锁定后须先解锁） */}
          <UnlockDialog
            open={!!unlockTarget} onClose={() => setUnlockTarget(null)} onUnlocked={crud.load}
            target={unlockTarget?.name || ''}
            unlock={doUnlock}
          />
        </>
      )}
    >
      {/* minWidth：列较多时给表格一个下限宽度，窄屏由外层 TableContainer 横向滚动 */}
      <Table size="small" stickyHeader sx={{ minWidth: 1120 }}>
        <TableHead>
          <TableRow>
            {moveMode && (
              <TableCell sx={{ width: 44, pr: 0 }}>
                <Checkbox size="small" checked={allChecked}
                  indeterminate={!allChecked && crud.pagedRows.some((r) => sel.has(r.id))}
                  onChange={toggleAll} />
              </TableCell>
            )}
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell sx={{ minWidth: 140 }}>{t('sk_name')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_group_col')}</TableCell>
            <TableCell>{t('sk_col_desc')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_col_size')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_col_mount')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.rows.length === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={moveMode ? 10 : 9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {t('sk_empty')}
            </TableCell></TableRow>
          )}
          {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
          {crud.pagedRows.map((row, idx) => {
            return (
              <TableRow key={row.id} hover selected={moveMode && sel.has(row.id)}>
                {moveMode && (
                  <TableCell sx={{ width: 44, pr: 0 }}>
                    <Checkbox size="small" checked={sel.has(row.id)} onChange={() => toggleRow(row)} />
                  </TableCell>
                )}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <RowActions actions={[
                    { icon: <EditOutlinedIcon fontSize="small" />, title: t('edit'), onClick: () => setEditing({ ...row }) },
                    {
                      icon: row.enabled ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />,
                      title: row.enabled ? t('sk_disable') : t('sk_enable'),
                      color: row.enabled ? 'warning' : 'success',
                      onClick: () => toggle(row),
                    },
                    {
                      icon: row.locked ? <LockOutlinedIcon fontSize="small" /> : <LockOpenOutlinedIcon fontSize="small" />,
                      title: row.locked ? t('sk_unlock') : t('sk_lock'),
                      color: row.locked ? 'warning' : 'default',
                      onClick: () => (row.locked ? setUnlockTarget(row) : doLock(row)),
                    },
                    {
                      icon: <DeleteOutlineIcon fontSize="small" />,
                      title: row.locked ? t('sk_locked_delete') : t('delete'),
                      danger: true,
                      disabled: row.locked,
                      onClick: () => setConfirmDel(row),
                    },
                  ]} />
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={row.enabled ? 'success' : 'default'}
                    label={row.enabled ? t('st_normal') : t('st_disabled')} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600, maxWidth: 280, ...ellipsis }}>
                  <span>{row.name}</span>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {row.groupId && groupNameOf(row.groupId) ? (
                    <Chip size="small" variant="outlined" color="primary" label={groupNameOf(row.groupId)} />
                  ) : (
                    <Typography variant="caption" color="text.secondary">{t('sk_group_none')}</Typography>
                  )}
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', maxWidth: 260, ...ellipsis }}>
                  <Tooltip title={row.description || ''}><span>{row.description || '-'}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12, color: 'text.secondary' }}>
                  {t('sk_size', { n: (row.content || '').length })}
                </TableCell>
                {/* 挂载数量：被多少个「工作流节点」挂载（同一工作流挂多节点会算多）；悬停看明细 */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {row.mountCount ? (
                    <Tooltip title={(row.mounts || []).map((m) => `${m.name}（${t(`wf_node_${m.node}`)}）`).join('、')}>
                      <Chip size="small" variant="outlined" color="primary"
                        label={t('sk_mount_n', { n: row.mountCount })} />
                    </Tooltip>
                  ) : (
                    <Typography variant="caption" color="text.secondary">{t('sk_mount_none')}</Typography>
                  )}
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
    </Box>
  );
}
