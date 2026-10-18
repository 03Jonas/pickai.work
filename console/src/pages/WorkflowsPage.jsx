/**
 * pickai.work 业务中台 · 工作流（v2.1）
 * - 列表形态与「模型管理」一致：工具行 + 分页表格（CrudPage / useCrudList）
 * - 行内操作：进编辑器 / 改文案 / 恢复内置文案 / 上移下移排序 / 删除（仅自定义）
 * - 排序直接决定**用户端向导卡片的顺序**；新建 = 派生自定义模式（主流程不变，差异靠提示词 + Skill）
 * - 2026-10-08：排序由弹窗改**独立二级页**（工具行「排序」进入，见 pages/WorkflowSortPage）——
 *   支持按分组 / 按人员（用户端用户）两种检索维度，排序操作作用于全量顺序
 */
import React, { useState, useRef, useMemo, useEffect } from 'react';
import RowActions from '@shared/components/RowActions';
import {
  Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Button, Stack, Chip, Alert, Tooltip, IconButton, Snackbar,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, CircularProgress,
  Checkbox, FormControlLabel, Box, Menu, MenuItem,
} from '@mui/material';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import SortOutlinedIcon from '@mui/icons-material/SortOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import { fmtDateTime } from '@shared/utils/format';
import { workflowStatusColor, workflowFlowColor, FLOW_PRESET, WORKFLOW_FLOWS, flowLabelKey, flowDescKey } from '../constants';
import { api } from '../api';
import { useT } from '../i18n';
import { usePerm } from '../perm';
import PageToolbar from '@shared/components/PageToolbar';
import PagedList from '../components/PagedList';
import GroupSidebar from '../components/GroupSidebar';
import ErrorAlert from '@shared/components/ErrorAlert';
import FilterChips from '@shared/components/FilterChips';
import UnlockDialog from '../components/UnlockDialog';
import BatchWorkflowDialog from '../components/BatchWorkflowDialog';
import WorkflowMarketDialog from '../components/WorkflowMarketDialog';
import WorkflowFolderIcon, { WorkflowMarketIcon } from '../components/WorkflowFolderIcon';
import { useCrudList } from '@shared/hooks/useCrudList';
import WorkflowEditor from './WorkflowEditor';
import WorkflowSortPage from './WorkflowSortPage';

const ellipsis = { maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
// 新建模式不再让管理员选「派生自」：主流程固定，统一以官网（site）为基础，
// 页面结构 / 提问方式 / 领域知识包走 site，差异全部由提示词 + Skill 承载。
const EMPTY_DRAFT = { key: '', name: '', desc: '' };

export default function WorkflowsPage() {
  const t = useT();
  const { canFeature } = usePerm();

  // ---- V2.2 · 内容分发：上传到终端 ----
  // 按钮显示条件：① 实例已接入终端（Agent 有心跳地址）② 套餐开通了 uploadToTerminal 功能位。
  // 后端另有守卫（perms.FEATURE_GUARDS）兜底 —— 前端只是体验层。
  const [termReady, setTermReady] = useState(false);
  const [uploading, setUploading] = useState('');     // 正在上传的工作流 mode
  const [uploadMsg, setUploadMsg] = useState(null);   // { type, text }
  useEffect(() => {
    let alive = true;
    api.agentStatus()
      .then((r) => { if (alive) setTermReady(!!(r && r.agent && r.agent.terminalUrl)); })
      .catch(() => { if (alive) setTermReady(false); });
    return () => { alive = false; };
  }, []);
  const canUploadToTerminal = termReady && canFeature('workflows', 'uploadToTerminal');

  /** 上传：把该工作流 + 它挂载的 Skill / 知识库打包**出站**发给终端（终端再分发给其他实例） */
  const doUploadToTerminal = async (row) => {
    setUploading(row.mode);
    try {
      const r = await api.uploadWorkflowToTerminal(row.mode);
      const miss = (((r.missing && r.missing.skills) || []).length)
        + (((r.missing && r.missing.knowledgeBases) || []).length);
      setUploadMsg(miss
        ? { type: 'warning', text: t('wf_up_ok_missing', { n: miss }) }
        : { type: 'success', text: t('wf_up_ok', { s: (r.uploaded && r.uploaded.skills) || 0, k: (r.uploaded && r.uploaded.knowledgeBases) || 0 }) });
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setUploading('');
    }
  };

  // 列表状态（拉取 / 分页 / 状态筛选 / 搜索）统一交给公共 hook
  // ---- 工作流分组（2026-10-12）：左栏管理 + 归属筛选 ----
  // 分组是**组织维度**（中台左栏 + 用户端标签），不参与授权：可见性逐条由工作流 audience 决定。
  // ⚠️ 与「可见范围」里的用户分组（audience.groupIds）是两回事，字段名刻意区分（wfGroupId）。
  const WF_UNGROUPED = 'wg_uncategorized'; // 系统兜底组（与 server UNGROUPED_WF_GROUP_ID 对应）
  const [curGroup, setCurGroup] = useState('all'); // 'all' | 分组 id
  const curGroupRef = useRef('all');
  const [groupList, setGroupList] = useState([]);
  const [allTotal, setAllTotal] = useState(0);
  const [groupDialog, setGroupDialog] = useState(null); // { id?, name }
  const [groupError, setGroupError] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);
  // 批量移动到分组（对齐用户管理「批量调整分组」：工具栏进按钮 → 列表勾选 → 弹窗选目标组）
  const [newMenuEl, setNewMenuEl] = useState(null); // 「新建工作流」下拉菜单锚点
  const [moveMode, setMoveMode] = useState(false);
  const [sel, setSel] = useState(() => new Map()); // mode → row
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveToId, setMoveToId] = useState(WF_UNGROUPED);
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);
  const [delGroupTarget, setDelGroupTarget] = useState(null);

  const crud = useCrudList({
    fetcher: async () => {
      const all = (await api.listModes()).modes || [];
      const g = curGroupRef.current;
      if (g === 'all') return all;
      if (g === WF_UNGROUPED) return all.filter((m) => !m.wfGroupId);
      return all.filter((m) => m.wfGroupId === g);
    },
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      if (f === 'locked') return !!row.locked;
      return (row.config?.status || 'active') === f;
    },
    searchFn: (kw) => (row) => [row.mode, row.meta?.name, row.meta?.desc]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const loadGroups = async () => {
    try {
      const r = await api.listWorkflowGroups();
      setGroupList(r.groups || []);
      setAllTotal(r.total || 0);
    } catch { /* 分组加载失败不影响主列表 */ }
  };
  useEffect(() => { loadGroups(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** 左栏项：虚拟「全部」+ 各分组（含系统兜底组） */
  const groupSidebarItems = useMemo(() => ([
    { id: 'all', name: t('wf_group_all'), count: allTotal, virtual: true },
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
    if (!nm) { setGroupError(t('wf_group_name_required')); return; }
    setGroupSaving(true);
    try {
      await api.saveWorkflowGroup({ id: groupDialog.id || undefined, name: nm });
      setGroupDialog(null);
      await loadGroups();
    } catch (e) { setGroupError(e.message); } finally { setGroupSaving(false); }
  };

  const doDelGroup = async () => {
    const g = delGroupTarget;
    setDelGroupTarget(null);
    if (!g) return;
    try {
      await api.deleteWorkflowGroup(g.id);
      if (curGroupRef.current === g.id) changeGroup('all'); else crud.load();
      loadGroups();
    } catch (e) { crud.setError(e.message); }
  };

  // ---- 批量移动到分组 ----
  const toggleRow = (row) => setSel((m) => {
    const n = new Map(m);
    if (n.has(row.mode)) n.delete(row.mode); else n.set(row.mode, row);
    return n;
  });
  const allChecked = crud.pagedRows.length > 0 && crud.pagedRows.every((r) => sel.has(r.mode));
  const toggleAll = () => setSel(allChecked ? new Map() : new Map(crud.pagedRows.map((r) => [r.mode, r])));
  const exitMoveMode = () => { setMoveMode(false); setSel(new Map()); };

  const doBatchMove = async () => {
    setMoveError('');
    setMoving(true);
    try {
      const r = await api.batchMoveWorkflowsToGroup([...sel.keys()], moveToId === WF_UNGROUPED ? '' : moveToId);
      if (!r || !r.ok) throw new Error((r && r.error) || t('wf_group_move_fail'));
      setMoveOpen(false);
      exitMoveMode();
      crud.load();
      loadGroups(); // 分组计数变化
    } catch (e) { setMoveError(e.message); } finally { setMoving(false); }
  };

  const [editing, setEditing] = useState(null);   // 进入工作流编辑器的模式
  const [metaEdit, setMetaEdit] = useState(null); // 文案编辑弹窗 {mode, meta}
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false); // 新建弹窗
  const [batchOpen, setBatchOpen] = useState(false);   // 批量建工作流弹窗
  const [marketOpen, setMarketOpen] = useState(false); // V2.2 · 工作流市场弹窗
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  // v3：AI 生成草稿（scene = 场景描述；pendingDraft = AI 返回的完整配置，创建时一并提交）
  const [scene, setScene] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftMsg, setDraftMsg] = useState(null);
  const [pendingDraft, setPendingDraft] = useState(null);
  const [autoSkills, setAutoSkills] = useState(true);  // 自动创建所需 skill（AI 识别 + 同名复用 + 挂载节点）
  const [draftFlow, setDraftFlow] = useState('full');   // 新建工作流的形态（AI 建议 → 人工可覆盖）
  const [flowEdited, setFlowEdited] = useState(false);  // 人工是否手动改过形态（改过则用形态预设覆盖 AI 的 disabledNodes）
  const [createMsg, setCreateMsg] = useState(null);   // 创建结果提示（含技能创建/复用/失败明细）
  const [delTarget, setDelTarget] = useState(null);    // 删除确认的目标模式
  const [sortView, setSortView] = useState(false);     // 排序二级页（正常+锁定的工作流；顺序即用户端向导顺序）
  const [unlockTarget, setUnlockTarget] = useState(null); // 解锁双重验证的目标模式
  const [copying, setCopying] = useState(null);      // 正在复制的工作流（防重复点击）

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

  /** 封面图：上传即落库（独立接口，不与文案保存绑定）；预览与卡片一致用 objectFit:cover 等比裁剪 */
  const doCoverUpload = async (file) => {
    if (!file || !metaEdit) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) { crud.setError(t('wf_meta_cover_type')); return; }
    if (file.size > 2 * 1024 * 1024) { crud.setError(t('wf_meta_cover_too_big')); return; }
    setSaving(true);
    try {
      const dataUrl = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => rej(new Error('read fail'));
        fr.readAsDataURL(file);
      });
      const r = await api.setWorkflowCover(metaEdit.mode, { dataUrl });
      setMetaEdit((s) => ({ ...s, meta: { ...s.meta, cover: r.cover } }));
      crud.load(); // modeMeta 已带 cover，重拉保证列表数据新鲜
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doCoverRemove = async () => {
    if (!metaEdit) return;
    setSaving(true);
    try {
      await api.setWorkflowCover(metaEdit.mode, { cover: '' });
      setMetaEdit((s) => ({ ...s, meta: { ...s.meta, cover: null } }));
      crud.load();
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

  /**
   * 复制工作流：副本命名「原名(1)」「原名(2)」递增且不与现存名称重复；
   * 内容（提示词 / Skill / 知识库 / 输入方式 / 产出物 / 可见范围）与原工作流完全一致，
   * 初始状态为草稿（不发布、不启用，用户端向导不展示），确认无误后在列表里点「启用」即可发布。
   */
  const doCopy = async (row) => {
    setCopying(row.mode);
    setCreateMsg(null);
    try {
      const r = await api.copyMode(row.mode);
      setCreateMsg({ type: 'success', text: t('wf_copy_ok', { name: r.name }) });
      crud.load(); // 顺序被重排 + 新增一行，直接重拉保证与服务端一致
    } catch (e) {
      setCreateMsg({ type: 'error', text: e.message });
    } finally {
      setCopying(null);
    }
  };
  /**
   * 批量建工作流完成回调：刷新列表 + 按「全成功 / 部分失败 / 全失败」给出结果反馈。
   * 服务端返回 created[]（成功）与 failed[]（失败原因）；批量创建为部分成功不阻断。
   */
  const onBatchDone = (r) => {
    const created = (r.created || []).length;
    const failed = r.failed || [];
    const sk = r.skills || { created: [], reused: [] };
    // Skill 处理结果（新建 / 复用）附在成功提示后；批量建的工作流带提示词 + 领域知识包
    const skText = (sk.created.length || sk.reused.length)
      ? t('wf_batch_ok_skills', { created: sk.created.length, reused: sk.reused.length })
      : '';
    crud.load(); // 批量新增若干行 + 顺序重排，直接重拉保证与服务端一致
    if (!failed.length) {
      setCreateMsg({ type: 'success', text: t('wf_batch_ok', { created }) + skText });
    } else if (created) {
      setCreateMsg({
        type: 'warning',
        text: t('wf_batch_ok', { created }) + skText
          + t('wf_batch_partial', { failed: failed.length, names: failed.map((x) => `${x.name}（${x.error}）`).join('、') }),
      });
    } else {
      setCreateMsg({ type: 'error', text: t('wf_batch_all_failed', { names: failed.map((x) => `${x.name}（${x.error}）`).join('、') }) });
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
      setDraftFlow(r.draft.flow || 'full'); // AI 建议的形态（下方可人工覆盖）
      setFlowEdited(false);
      const n = (r.draft.suggestedSkills || []).length;
      setDraftMsg({
        type: 'success',
        text: t('wf_ai_ok', { model: r.model || '-' })
          + `（建议形态：${t(flowLabelKey(r.draft.flow || 'full'))}）`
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
          flow: draftFlow,
          // 需求澄清（A/D 方案）：直接用 AI 按场景给的建议（之后可在「工作流设置 → 需求澄清」里改）
          clarify: pendingDraft.clarify,
          // ⚠️ baseMode 必须显式带上：否则归一化兜底成 site，AI 判定的交付形态丢失（文档/工具类会被当建站）
          baseMode: pendingDraft.baseMode,
          // 形态：人工改过 → 用形态预设；没改 → 尊重 AI 给的节点开关（AI 未给则按形态预设兜底）
          disabledNodes: flowEdited
            ? (FLOW_PRESET[draftFlow] || [])
            : (pendingDraft.disabledNodes && pendingDraft.disabledNodes.length
              ? pendingDraft.disabledNodes
              : (FLOW_PRESET[draftFlow] || [])),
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
      setDraftFlow('full');
      setFlowEdited(false);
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
      await api.deleteMode(delTarget.mode);
      setDelTarget(null);
      crud.load();
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  // 排序二级页（由工具行「排序」进入；返回时重拉列表，顺序已在页内落库）
  if (sortView) {
    return <WorkflowSortPage onBack={() => { setSortView(false); crud.load(); }} />;
  }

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
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
      primary={(
        <Stack direction="row" spacing={1} alignItems="center">
          {/* 新建：下拉菜单（单个 / 批量），避免顶部堆积过多按钮 */}
          <Button variant="contained" startIcon={<AddIcon />} endIcon={<ArrowDropDownIcon />}
            onClick={(e) => { setCreateMsg(null); setNewMenuEl(e.currentTarget); }}>
            {t('wf_new')}
          </Button>
          <Button variant="outlined" startIcon={<SortOutlinedIcon />} onClick={() => setSortView(true)}>
            {t('wf_sort')}
          </Button>
          {moveMode ? (
            <>
              <Button variant="contained" color="primary" disabled={sel.size === 0 || moving}
                startIcon={<FolderOutlinedIcon />}
                onClick={() => { setMoveError(''); setMoveToId(WF_UNGROUPED); setMoveOpen(true); }}>
                {t('wf_group_move')}（{sel.size}）
              </Button>
              <Button variant="text" onClick={exitMoveMode}>{t('btn_cancel')}</Button>
            </>
          ) : (
            <Button variant="outlined" startIcon={<FolderOutlinedIcon />}
              onClick={() => { setSel(new Map()); setMoveMode(true); }}>
              {t('wf_group_move')}
            </Button>
          )}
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
        search={{ placeholder: t('wf_search_ph'), value: crud.q, onChange: (e) => crud.setQ(e.target.value) }}
      />
      {createMsg && (
        <Alert severity={createMsg.type} sx={{ mb: 2, flexShrink: 0 }} onClose={() => setCreateMsg(null)}>
          {createMsg.text}
        </Alert>
      )}
      {crud.error && <ErrorAlert error={crud.error} sx={{ flexShrink: 0 }} onClose={() => crud.setError('')} />}
      {(
        <>
          {/* 「新建工作流」下拉：单个 / 批量（方案 A：图标底衬 + 说明行，悬停高亮） */}
          <Menu
            anchorEl={newMenuEl} open={!!newMenuEl} onClose={() => setNewMenuEl(null)}
            slotProps={{
              paper: {
                sx: {
                  mt: 0.75, minWidth: 264, p: 0.75, borderRadius: '14px',
                  border: '1px solid', borderColor: 'divider',
                  boxShadow: '0 12px 32px rgba(31,41,55,0.12)',
                  '& .MuiList-root': { p: 0 },
                },
              },
            }}
          >
            <MenuItem sx={{
                alignItems: 'flex-start', gap: 1.25, py: 1, px: 1.25, borderRadius: '10px',
                '&:hover': { bgcolor: 'rgba(255,102,51,0.07)' },
                '&:hover .wf-new-ico': { bgcolor: '#FFE3D6', color: '#FF6633' },
                '&:hover .wf-new-title': { color: '#FF6633' },
            }} onClick={() => {
              setNewMenuEl(null);
              setDraft(EMPTY_DRAFT); setDraftFlow('full'); setFlowEdited(false);
              setPendingDraft(null); setScene(''); setDraftMsg(null); setCreateMsg(null);
              setCreateOpen(true);
            }}>
              <Box className="wf-new-ico" sx={{
  width: 32, height: 32, borderRadius: '9px', flexShrink: 0,
  bgcolor: 'action.hover', color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'center',
  transition: 'all 0.15s ease',
              }}>
                <AddIcon sx={{ fontSize: 17 }} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography className="wf-new-title" sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}>
                  {t('wf_new_single')}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                  {t('wf_new_single_desc')}
                </Typography>
              </Box>
            </MenuItem>
            <MenuItem sx={{
                alignItems: 'flex-start', gap: 1.25, py: 1, px: 1.25, borderRadius: '10px',
                '&:hover': { bgcolor: 'rgba(255,102,51,0.07)' },
                '&:hover .wf-new-ico': { bgcolor: '#FFE3D6', color: '#FF6633' },
                '&:hover .wf-new-title': { color: '#FF6633' },
            }} onClick={() => {
              setNewMenuEl(null);
              setCreateMsg(null); setBatchOpen(true);
            }}>
              <Box className="wf-new-ico" sx={{
  width: 32, height: 32, borderRadius: '9px', flexShrink: 0,
  bgcolor: 'action.hover', color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'center',
  transition: 'all 0.15s ease',
              }}>
                <AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography className="wf-new-title" sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}>
                  {t('wf_new_batch')}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                  {t('wf_new_batch_desc')}
                </Typography>
              </Box>
            </MenuItem>
            {/* V2.2 · 工作流市场（2026-10-17）：终端已上架的工作流货架，浏览 + 下载到本实例。
                与「上传到终端」互为反向 —— 上传是出站投递，这里是入站领取。
                未接终端时不显示（市场数据源在终端，接了才有货架）。 */}
            {termReady && (
              <MenuItem sx={{
                  alignItems: 'flex-start', gap: 1.25, py: 1, px: 1.25, borderRadius: '10px',
                  '&:hover': { bgcolor: 'rgba(255,102,51,0.07)' },
                  '&:hover .wf-new-ico': { bgcolor: '#FFE3D6', color: '#FF6633' },
                  '&:hover .wf-new-title': { color: '#FF6633' },
              }} onClick={() => {
                setNewMenuEl(null);
                setMarketOpen(true);
              }}>
                <Box className="wf-new-ico" sx={{
  width: 32, height: 32, borderRadius: '9px', flexShrink: 0,
  bgcolor: 'action.hover', color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'center',
  transition: 'all 0.15s ease',
                }}>
                  <WorkflowMarketIcon size={18} />
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography className="wf-new-title" sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}>
                    {t('wf_market_entry')}
                  </Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                    {t('wf_market_entry_desc')}
                  </Typography>
                </Box>
              </MenuItem>
            )}
          </Menu>

          {/* 分组：新建 / 重命名（组名唯一，系统分组不可改） */}
          <Dialog open={!!groupDialog} onClose={() => setGroupDialog(null)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{groupDialog?.id ? t('wf_group_rename') : t('wf_group_add')}</DialogTitle>
            <DialogContent>
              <TextField label={t('wf_group_name')} size="small" fullWidth sx={{ mt: 1 }} autoFocus
                value={groupDialog?.name || ''}
                onChange={(e) => { setGroupDialog((s) => ({ ...s, name: e.target.value })); setGroupError(''); }}
                error={!!groupError} helperText={groupError || ' '} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setGroupDialog(null)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={groupSaving} onClick={saveGroup}>{t('save')}</Button>
            </DialogActions>
          </Dialog>

          {/* 分组：删除确认（组内工作流自动回到「未分组」） */}
          <Dialog open={!!delGroupTarget} onClose={() => setDelGroupTarget(null)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_group_del')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2">{t('wf_group_del_confirm', { name: delGroupTarget?.name || '', n: delGroupTarget?.count || 0 })}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDelGroupTarget(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={doDelGroup}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* 批量移动到分组：确认目标分组（对齐用户管理交互） */}
          <Dialog open={moveOpen} onClose={() => setMoveOpen(false)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_group_move')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2" sx={{ mb: 2 }}>{t('wf_group_move_for', { n: sel.size })}</Typography>
              <TextField select size="small" fullWidth autoFocus label={t('wf_group_col')}
                value={moveToId} onChange={(e) => { setMoveToId(e.target.value); setMoveError(''); }}>
                {groupList.filter((g) => !g.system).map((g) => (
                  <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>
                ))}
                <MenuItem value={WF_UNGROUPED}>{t('wf_group_none')}</MenuItem>
              </TextField>
              {moveError && <Alert severity="error" sx={{ mt: 1.5 }}>{moveError}</Alert>}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setMoveOpen(false)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={moving} onClick={doBatchMove}>{t('btn_confirm')}</Button>
            </DialogActions>
          </Dialog>

          {/* 新建工作流（派生自定义模式：主流程不变，差异靠提示词 + Skill） */}
          <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_new_title')}</DialogTitle>
            <DialogContent>
              <Stack spacing={2} sx={{ mt: 1 }}>
                {/* v3：AI 生成草稿 —— 描述场景 → 生成 → 自动填入下方表单 */}
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <TextField label={t('wf_ai_scene')} size="small" multiline minRows={2} maxRows={6} fullWidth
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
                {/* 工作形态（v4）：AI 会按场景给建议，这里可人工覆盖 */}
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                    <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{t('wf_flow')}</Typography>
                    {pendingDraft && !flowEdited && (
                      <Chip size="small" variant="outlined" color="info" label={t('wf_ai_flow_suggested')} />
                    )}
                  </Stack>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {WORKFLOW_FLOWS.map((k) => {
                      const on = draftFlow === k;
                      return (
                        <Chip key={k} size="small" clickable
                          label={t(flowLabelKey(k))}
                          color={on ? workflowFlowColor(k) : 'default'}
                          variant={on ? 'filled' : 'outlined'}
                          onClick={() => { setDraftFlow(k); setFlowEdited(true); }} />
                      );
                    })}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                    {t(flowDescKey(draftFlow))}
                  </Typography>
                </Box>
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

          {/* 批量建工作流（2026-10-05）：三项信息 → AI 拆分清单 → 勾选/改名 → 选可见范围 → 批量创建 */}
          <BatchWorkflowDialog
            open={batchOpen}
            onClose={() => setBatchOpen(false)}
            onDone={onBatchDone}
          />

          {/* V2.2 · 工作流市场（2026-10-17）：浏览终端已上架的货架 → 下载到本实例（落地后全量可改） */}
          <WorkflowMarketDialog
            open={marketOpen}
            onClose={() => setMarketOpen(false)}
            onDownloaded={() => { setCreateMsg(null); }}
          />

          {/* 删除确认（除「继续迭代」外均可删；锁定的行按钮已禁用） */}
          <Dialog open={!!delTarget} onClose={() => setDelTarget(null)} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_delete')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2">{t('wf_delete_confirm')}</Typography>
              <Typography variant="body2" sx={{ mt: 1, fontWeight: 700 }}>
                {delTarget?.meta?.name || delTarget?.name || delTarget?.mode}
              </Typography>
              <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>
                {delTarget?.mode}
              </Typography>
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
                  {/* 封面图：用户端「新工作」卡片封面；展示区 68×56（与默认文件夹图同位同尺寸） */}
                  <Box>
                    <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_meta_cover')}</Typography>
                    <Stack direction="row" spacing={1.5} alignItems="flex-start">
                      {metaEdit.meta.cover ? (
                        <Box component="img" src={metaEdit.meta.cover} alt={t('wf_meta_cover')}
                          sx={{ width: 102, height: 84, objectFit: 'cover', borderRadius: '10px',
                            border: '1px solid', borderColor: 'divider', flexShrink: 0 }} />
                      ) : (
                        <Box sx={{ width: 102, height: 84, borderRadius: '10px', border: '1px dashed',
                          borderColor: 'divider', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Typography variant="caption" color="text.secondary">{t('wf_meta_cover_none')}</Typography>
                        </Box>
                      )}
                      <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={1}>
                          <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />} disabled={saving} sx={{ whiteSpace: 'nowrap' }}>
                            {t('wf_meta_cover_upload')}
                            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
                              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; doCoverUpload(f); }} />
                          </Button>
                          {metaEdit.meta.cover && (
                            <Button size="small" color="error" onClick={doCoverRemove} disabled={saving}>{t('wf_meta_cover_remove')}</Button>
                          )}
                        </Stack>
                        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.6 }}>{t('wf_meta_cover_hint')}</Typography>
                      </Stack>
                    </Stack>
                  </Box>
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
      {/* V2.2 · 上传到终端的结果提示（含「引用失效」告警 —— 需多看几秒） */}
      <Snackbar
        open={!!uploadMsg}
        autoHideDuration={uploadMsg && uploadMsg.type === 'warning' ? 9000 : 3200}
        onClose={() => setUploadMsg(null)}
        message={uploadMsg ? uploadMsg.text : ''}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />

      {/* 左右两栏：左分组 / 右工作流表 */}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2 }}>
        <GroupSidebar
          items={groupSidebarItems}
          selected={curGroup}
          onSelect={changeGroup}
          onAdd={openGroupAdd}
          addLabel={t('wf_group_add')}
          onEdit={openGroupRename}
          editLabel={t('wf_group_rename')}
          onDelete={(g) => setDelGroupTarget(g)}
          delLabel={t('wf_group_del')}
          renderName={(g) => (g.virtual ? g.name : (g.system ? (
            <Stack direction="row" spacing={0.75} alignItems="center">
              <span>{g.name}</span>
              <Typography component="span" sx={{ fontSize: 10, color: 'text.disabled', border: '1px solid', borderColor: 'divider', borderRadius: '4px', px: 0.5 }}>
                {t('wf_group_sys')}
              </Typography>
            </Stack>
          ) : g.name))}
        />
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <PagedList
            page={crud.page}
            rowsPerPage={crud.rowsPerPage}
            count={crud.total}
            loading={crud.loading}
            onPageChange={crud.setPage}
            onRowsPerPageChange={crud.changeRowsPerPage}
          >
      {/* minWidth：列较多时给表格一个下限宽度，窄屏由外层 TableContainer 横向滚动（左右滑动查看） */}
      <Table size="small" stickyHeader sx={{ minWidth: 1280 }}>
        <TableHead>
          <TableRow>
            {moveMode && (
              <TableCell sx={{ width: 44, pr: 0 }}>
                <Checkbox size="small" checked={allChecked}
                  indeterminate={!allChecked && crud.pagedRows.some((r) => sel.has(r.mode))}
                  onChange={toggleAll} />
              </TableCell>
            )}
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('wf_flow_col')}</TableCell>
            <TableCell>{t('wf_audience')}</TableCell>
            <TableCell>{t('wf_group_col')}</TableCell>
            <TableCell>{t('wf_meta_name')}</TableCell>
            <TableCell>{t('wf_meta_desc')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('wf_max_fix')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.rows.length === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={moveMode ? 11 : 10} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {t('wf_empty')}
            </TableCell></TableRow>
          )}
          {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
          {crud.pagedRows.map((row, idx) => {
            const globalIdx = crud.page * crud.rowsPerPage + idx;
            return (
              <TableRow key={row.mode} hover selected={moveMode && sel.has(row.mode)}>
                {moveMode && (
                  <TableCell sx={{ width: 44, pr: 0 }}>
                    <Checkbox size="small" checked={sel.has(row.mode)} onChange={() => toggleRow(row)} />
                  </TableCell>
                )}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <RowActions actions={[
                    { icon: <TuneOutlinedIcon fontSize="small" />, title: t('wf_edit_flow'), onClick: () => setEditing(row.mode) },
                    { icon: <EditOutlinedIcon fontSize="small" />, title: t('wf_edit_meta'), onClick: () => setMetaEdit({ mode: row.mode, meta: { ...row.meta } }) },
                    {
                      icon: <ContentCopyOutlinedIcon fontSize="small" />,
                      title: t('wf_copy'),
                      disabled: copying === row.mode,
                      onClick: () => doCopy(row),
                    },
                    {
                      icon: row.config?.status === 'active' ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />,
                      title: row.config?.status === 'active' ? t('wf_disable') : t('wf_enable'),
                      color: row.config?.status === 'active' ? 'warning' : 'success',
                      onClick: () => toggleStatus(row),
                    },
                    {
                      icon: row.locked ? <LockOutlinedIcon fontSize="small" /> : <LockOpenOutlinedIcon fontSize="small" />,
                      title: row.locked ? t('wf_unlock') : t('wf_lock'),
                      color: row.locked ? 'warning' : 'default',
                      onClick: () => (row.locked ? setUnlockTarget(row) : doLock(row)),
                    },
                    // V2.2 · 上传到终端 —— 未接终端 / 套餐未开该功能位时**整项不显示**
                    ...(canUploadToTerminal ? [{
                      icon: <CloudUploadOutlinedIcon fontSize="small" />,
                      title: uploading === row.mode ? t('wf_up_busy') : t('wf_up_to_terminal'),
                      disabled: uploading === row.mode,
                      onClick: () => doUploadToTerminal(row),
                    }] : []),
                    {
                      icon: <DeleteOutlineIcon fontSize="small" />,
                      title: row.builtin ? t('wf_builtin_locked') : (row.locked ? t('wf_locked_delete') : t('wf_delete')),
                      danger: true,
                      disabled: row.builtin || row.locked,
                      onClick: () => setDelTarget(row),
                    },
                  ]} />
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{globalIdx + 1}</TableCell>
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
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {row.wfGroupName
                    ? <Chip size="small" variant="outlined" label={row.wfGroupName} />
                    : <Typography variant="caption" color="text.disabled">{t('wf_group_none')}</Typography>}
                </TableCell>
                <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {row.meta.name}
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', ...ellipsis }}>
                  <Tooltip title={row.meta.desc || ''}><span>{row.meta.desc}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.config.maxFixAttempts}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                  {row.createdAt ? fmtDateTime(row.createdAt) : '-'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
          </PagedList>
        </Box>
      </Box>
    </Box>
  );
}
