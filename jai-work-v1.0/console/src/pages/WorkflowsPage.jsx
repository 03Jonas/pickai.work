/**
 * JAI-work 业务中台 · 工作流（v2.1）
 * - 列表形态与「模型管理」一致：工具行 + 分页表格（CrudPage / useCrudList）
 * - 行内操作：进编辑器 / 改文案 / 恢复内置文案 / 上移下移排序 / 删除（仅自定义）
 * - 排序直接决定**用户端向导卡片的顺序**；新建 = 派生自定义模式（主流程不变，差异靠提示词 + Skill）
 */
import React, { useState } from 'react';
import {
  Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Button, Stack, Chip, Alert, Tooltip, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, CircularProgress,
  Checkbox, FormControlLabel,
} from '@mui/material';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import SortOutlinedIcon from '@mui/icons-material/SortOutlined';
import AutoGrowTextField from '@shared/components/AutoGrowTextField';
import { api } from '../api';
import { useT } from '../i18n';
import CrudPage from '../components/CrudPage';
import FilterChips from '../components/FilterChips';
import UnlockDialog from '../components/UnlockDialog';
import WorkflowSortDialog from '../components/WorkflowSortDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import WorkflowEditor from './WorkflowEditor';

const ellipsis = { maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
// 新建模式不再让管理员选「派生自」：主流程固定，统一以官网（site）为基础，
// 页面结构 / 提问方式 / 领域知识包走 site，差异全部由提示词 + Skill 承载。
const EMPTY_DRAFT = { key: '', name: '', desc: '' };

export default function WorkflowsPage() {
  const t = useT();

  // 列表状态（拉取 / 分页 / 状态筛选 / 搜索）统一交给公共 hook
  const crud = useCrudList({
    fetcher: async () => (await api.listModes()).modes || [],
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      if (f === 'locked') return !!row.locked;
      return (row.config?.status || 'active') === f;
    },
    searchFn: (kw) => (row) => [row.mode, row.meta?.name, row.meta?.desc]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const [editing, setEditing] = useState(null);   // 进入工作流编辑器的模式
  const [metaEdit, setMetaEdit] = useState(null); // 文案编辑弹窗 {mode, meta}
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false); // 新建弹窗
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  // v3：AI 生成草稿（scene = 场景描述；pendingDraft = AI 返回的完整配置，创建时一并提交）
  const [scene, setScene] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftMsg, setDraftMsg] = useState(null);
  const [pendingDraft, setPendingDraft] = useState(null);
  const [autoSkills, setAutoSkills] = useState(true);  // 自动创建所需 skill（AI 识别 + 同名复用 + 挂载节点）
  const [createMsg, setCreateMsg] = useState(null);   // 创建结果提示（含技能创建/复用/失败明细）
  const [delTarget, setDelTarget] = useState(null);    // 删除确认的目标模式
  const [sortOpen, setSortOpen] = useState(false);     // 排序弹窗（正常+锁定的工作流）
  const [unlockTarget, setUnlockTarget] = useState(null); // 解锁双重验证的目标模式

  const saveMeta = async (meta) => {
    setSaving(true);
    try {
      const r = await api.saveMode(metaEdit.mode, { meta });
      crud.setRows((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)));
      setMetaEdit(null);
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const move = async (mode, dir) => {
    try {
      await api.moveMode(mode, dir);
      crud.load(); // 顺序即语义，直接重拉保证与服务端一致
    } catch (e) {
      crud.setError(e.message);
    }
  };

  // v3 生命周期状态 → Chip 配色（正常 / 草稿 / 已禁用）
  const STATUS_COLOR = { active: 'success', draft: 'warning', disabled: 'default' };

  /** 可见范围文案：公开 / 按分组（N）/ 按用户（N）；存量 role 配置已归一化公开 */
  const audienceLabel = (a) => {
    const scope = a?.scope || 'public';
    if (scope === 'role') return t('wf_aud_public');
    if (scope === 'group') return t('wf_aud_group', { n: (a.groupIds || []).length });
    if (scope === 'user') return t('wf_aud_user', { n: (a.userIds || []).length });
    return t('wf_aud_public');
  };

  /** 启用 / 停用（v3 生命周期）：停用后用户端向导不再展示该工作流 */
  const toggleStatus = async (row) => {
    const next = row.config?.status === 'active' ? 'disabled' : 'active';
    try {
      const r = await api.saveMode(row.mode, { config: { ...row.config, status: next } });
      crud.setRows((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)));
    } catch (e) {
      crud.setError(e.message);
    }
  };

  /** 锁定 = 自由操作；解锁走 UnlockDialog 双重验证（密码 + 管理员邮箱验证码） */
  const doLock = async (row) => {
    try {
      const r = await api.lockMode(row.mode);
      crud.setRows((list) => list.map((m) => (m.mode === r.mode ? { ...m, locked: r.locked } : m)));
    } catch (e) {
      crud.setError(e.message);
    }
  };
  const doUnlock = async (creds) => api.unlockMode(unlockTarget.mode, creds);

  /** v3：AI 生成草稿（走平台兜底 Key；只填表单不落库，管理员改完再创建） */
  const doDraft = async () => {
    if (!scene.trim()) return;
    setDrafting(true);
    setDraftMsg(null);
    try {
      const r = await api.draftWorkflow(scene.trim(), autoSkills);
      setDraft({ key: r.draft.key, name: r.draft.name, desc: r.draft.desc });
      setPendingDraft(r.draft);
      const n = (r.draft.suggestedSkills || []).length;
      setDraftMsg({
        type: 'success',
        text: t('wf_ai_ok', { model: r.model || '-' })
          + (autoSkills && n ? t('wf_ai_skills_found', { n }) : ''),
      });
    } catch (e) {
      setDraftMsg({ type: 'error', text: e.message });
    } finally {
      setDrafting(false);
    }
  };

  const doCreate = async () => {
    setSaving(true);
    setCreateMsg(null);
    try {
      // AI 草稿带入 input / outputs / nodePrompts；勾选「自动创建所需 skill」时一并带上技能清单
      const payload = pendingDraft
        ? {
          ...draft,
          input: pendingDraft.input,
          outputs: pendingDraft.outputs,
          nodePrompts: pendingDraft.nodePrompts,
          ...(autoSkills && pendingDraft.suggestedSkills?.length ? { skills: pendingDraft.suggestedSkills } : {}),
        }
        : draft;
      const r = await api.createMode(payload);
      // 技能创建/复用/挂载结果提示（失败不阻断工作流创建）
      if (payload.skills) {
        const sk = r.skills || { created: [], reused: [], mounted: [], failed: [] };
        setCreateMsg({
          type: sk.failed.length ? 'warning' : 'success',
          text: t('wf_ai_skills_done', { created: sk.created.length, reused: sk.reused.length, mounted: sk.mounted.length })
            + (sk.failed.length
              ? t('wf_ai_skills_failed', { names: sk.failed.map((x) => `${x.name}（${x.error}）`).join('、') })
              : ''),
        });
      }
      // 新建工作流默认只对内测组可见（内测期策略），提示一句免得以为没生效
      if (r.config && r.config.audience && r.config.audience.scope === 'group' && (r.config.audience.groupIds || []).length) {
        setCreateMsg({ type: 'info', text: t('wf_new_default_audience') });
      }
      setCreateOpen(false);
      setDraft(EMPTY_DRAFT);
      setScene('');
      setPendingDraft(null);
      setDraftMsg(null);
      crud.load();
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    setSaving(true);
    try {
      await api.deleteMode(delTarget);
      setDelTarget(null);
      crud.load();
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  // 编辑器视图
  if (editing) {
    const cur = crud.rows.find((m) => m.mode === editing);
    return (
      <WorkflowEditor
        mode={editing}
        meta={cur?.meta}
        initialConfig={cur?.config}
        onBack={() => { setEditing(null); crud.load(); }}
        onSaved={(r) => crud.setRows((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)))}
      />
    );
  }

  return (
    <CrudPage
      list={crud}
      banners={createMsg ? (
        <Alert severity={createMsg.type} sx={{ mb: 2, flexShrink: 0 }} onClose={() => setCreateMsg(null)}>
          {createMsg.text}
        </Alert>
      ) : null}
      primary={(
        <Stack direction="row" spacing={1} alignItems="center">
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setDraft(EMPTY_DRAFT); setCreateMsg(null); setCreateOpen(true); }}>
            {t('wf_new')}
          </Button>
          <Button variant="outlined" startIcon={<SortOutlinedIcon />} onClick={() => setSortOpen(true)}>
            {t('wf_sort')}
          </Button>
        </Stack>
      )}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      filters={(
        <FilterChips
          options={[
            { key: 'all', label: t('wf_filter_all') },
            { key: 'active', label: t('wf_status_active') },
            { key: 'draft', label: t('wf_status_draft') },
            { key: 'disabled', label: t('wf_status_disabled') },
            { key: 'locked', label: t('wf_filter_locked') },
          ]}
          value={crud.filter}
          onChange={crud.setFilter}
        />
      )}
      searchPlaceholder={t('wf_search_ph')}
      dialogs={(
        <>
          {/* 新建工作流（派生自定义模式：主流程不变，差异靠提示词 + Skill） */}
          <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_new_title')}</DialogTitle>
            <DialogContent>
              <Stack spacing={2} sx={{ mt: 1 }}>
                {/* v3：AI 生成草稿 —— 描述场景 → 生成 → 自动填入下方表单 */}
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <AutoGrowTextField label={t('wf_ai_scene')} size="small" minRows={2} maxRows={6} fullWidth
                    value={scene} placeholder={t('wf_ai_scene_ph')}
                    onChange={(e) => setScene(e.target.value)} />
                  <Button variant="outlined" onClick={doDraft} disabled={drafting || !scene.trim()}
                    startIcon={drafting ? <CircularProgress size={14} /> : <AutoAwesomeOutlinedIcon />}
                    sx={{ mt: 0.5, whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {drafting ? t('wf_ai_generating') : t('wf_ai_generate')}
                  </Button>
                </Stack>
                {draftMsg && <Alert severity={draftMsg.type} sx={{ py: 0.25 }}>{draftMsg.text}</Alert>}
                {/* 自动创建所需 skill：AI 识别各节点所需知识包 → 同名复用/新建 → 自动挂载到对应节点 */}
                <FormControlLabel sx={{ ml: 0, mt: -0.5 }}
                  control={<Checkbox size="small" checked={autoSkills} onChange={(e) => setAutoSkills(e.target.checked)} />}
                  label={<Typography sx={{ fontSize: 13.5 }}>{t('wf_ai_autoskills')}</Typography>} />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1, mb: 0.5 }}>
                  {t('wf_ai_autoskills_hint')}
                </Typography>
                {/* 模式标识由系统自动生成（wf-xxx），不再让用户填 —— 避免为命名格式纠结 */}
                <TextField label={t('wf_new_name')} size="small" required value={draft.name}
                  onChange={(e) => setDraft((s) => ({ ...s, name: e.target.value }))} />
                <TextField label={t('wf_meta_desc')} size="small" multiline minRows={2} value={draft.desc}
                  onChange={(e) => setDraft((s) => ({ ...s, desc: e.target.value }))} />
                <Alert severity="info" sx={{ py: 0.5 }}>{t('wf_new_note')}</Alert>
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setCreateOpen(false)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={saving || !draft.key || !draft.name} onClick={doCreate}>{t('save')}</Button>
            </DialogActions>
          </Dialog>

          {/* 删除确认（除「继续迭代」外均可删；锁定的行按钮已禁用） */}
          <Dialog open={!!delTarget} onClose={() => setDelTarget(null)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_delete')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2">{t('wf_delete_confirm')}</Typography>
              <Typography variant="body2" sx={{ mt: 1, fontFamily: 'monospace' }}>{delTarget}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDelTarget(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" disabled={saving} onClick={doDelete}>{t('btn_delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* 解锁双重验证（工作流被锁定后删除/需先解锁） */}
          <UnlockDialog
            open={!!unlockTarget} onClose={() => setUnlockTarget(null)} onUnlocked={crud.load}
            target={unlockTarget ? `${unlockTarget.meta?.name || ''}（${unlockTarget.mode}）` : ''}
            unlock={doUnlock}
          />

          {/* 排序弹窗（正常 + 锁定的工作流；排序即用户端向导卡片顺序） */}
          <WorkflowSortDialog open={sortOpen} onClose={() => { setSortOpen(false); crud.load(); }} />

          {/* 文案编辑弹窗（保存后同步用户端向导卡片） */}
          <Dialog open={!!metaEdit} onClose={() => setMetaEdit(null)} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_edit_meta')}</DialogTitle>
            <DialogContent>
              {metaEdit && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  <TextField label={t('wf_meta_name')} size="small" value={metaEdit.meta.name}
                    onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, name: e.target.value } }))} />
                  <TextField label={t('wf_meta_desc')} size="small" multiline minRows={2} value={metaEdit.meta.desc}
                    onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, desc: e.target.value } }))} />
                  <Alert severity="info" sx={{ py: 0.5 }}>{t('wf_meta_sync_hint')}</Alert>
                </Stack>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setMetaEdit(null)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={saving} onClick={() => saveMeta(metaEdit.meta)}>{t('save')}</Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    >
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('wf_audience')}</TableCell>
            <TableCell>{t('wf_meta_name')}</TableCell>
            <TableCell>{t('wf_meta_desc')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('wf_max_fix')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.rows.length === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {t('wf_empty')}
            </TableCell></TableRow>
          )}
          {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
          {crud.pagedRows.map((row, idx) => {
            const globalIdx = crud.page * crud.rowsPerPage + idx;
            return (
              <TableRow key={row.mode} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={t('wf_edit_flow')}>
                    <IconButton size="small" onClick={() => setEditing(row.mode)}>
                      <TuneOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('wf_edit_meta')}>
                    <IconButton size="small" onClick={() => setMetaEdit({ mode: row.mode, meta: { ...row.meta } })}>
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={row.config?.status === 'active' ? t('wf_disable') : t('wf_enable')}>
                    <IconButton size="small" color={row.config?.status === 'active' ? 'warning' : 'success'} onClick={() => toggleStatus(row)}>
                      {row.config?.status === 'active'
                        ? <BlockOutlinedIcon fontSize="small" />
                        : <PlayCircleOutlineIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={row.locked ? t('wf_unlock') : t('wf_lock')}>
                    <span>
                      <IconButton size="small" color={row.locked ? 'warning' : 'default'}
                        onClick={() => (row.locked ? setUnlockTarget(row) : doLock(row))}>
                        {row.locked ? <LockOutlinedIcon fontSize="small" /> : <LockOpenOutlinedIcon fontSize="small" />}
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title={row.builtin ? t('wf_builtin_locked') : (row.locked ? t('wf_locked_delete') : t('wf_delete'))}>
                    <span>
                      <IconButton size="small" color="error" disabled={row.builtin || row.locked} onClick={() => setDelTarget(row.mode)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{globalIdx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={STATUS_COLOR[row.config?.status] || 'default'}
                    label={t(`wf_status_${row.config?.status || 'active'}`)} />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Typography variant="caption" color="text.secondary">{audienceLabel(row.config?.audience)}</Typography>
                </TableCell>
                <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {row.meta.name}
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', ...ellipsis }}>
                  <Tooltip title={row.meta.desc || ''}><span>{row.meta.desc}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.config.maxFixAttempts}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </CrudPage>
  );
}
