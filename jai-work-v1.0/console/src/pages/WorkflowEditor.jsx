/**
 * JAI-work 业务中台 · 工作流编辑器（v3 布局改版）
 * 布局参考主流编排器：
 *   顶栏   —— 返回 / 模式名 + 面包屑 / 检查 · 试跑 · 保存 等操作
 *   左栏   —— 画布：固定拓扑的纵向节点流（不可增删），底部浮层为 撤销·缩放 工具条
 *   中栏   —— 节点配置面板：模型设置 / 规则（提示词 + Skill）/ 输出
 *   右栏   —— 预览与调试：试跑结果以会话气泡呈现
 * 语义不变：LLM 节点提示词覆盖（D4 整体替换 system）+ 挂载 skill；参数节点按语义承载
 * 节点提示词与挂载 Skill / 探测检查项 / 修复策略；保存即对「下一次构建」生效（进行中任务用快照）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, IconButton, Stack, TextField, Tooltip,
  FormControlLabel, Checkbox, Radio, Divider, Alert, Chip, Slider,
  CircularProgress, useTheme,
  Dialog, DialogTitle, DialogContent, DialogActions,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import TaskAltOutlinedIcon from '@mui/icons-material/TaskAltOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import RedoOutlinedIcon from '@mui/icons-material/RedoOutlined';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import FitScreenOutlinedIcon from '@mui/icons-material/FitScreenOutlined';
import CloseIcon from '@mui/icons-material/Close';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import HowToRegOutlinedIcon from '@mui/icons-material/HowToRegOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import SkillPicker from '../components/SkillPicker';

// 节点定义：kind=llm 可配提示词+skill；params 指定该节点承载的参数区块；outputs=只读产物字段
const NODES = [
  { key: 'chat', labelKey: 'wf_node_chat', kind: 'llm', icon: <ChatBubbleOutlineIcon />, descKey: 'wf_node_chat_desc', params: ['input'], outputs: [['conversation', 'String']] },
  { key: 'prd', labelKey: 'wf_node_prd', kind: 'llm', icon: <DescriptionOutlinedIcon />, descKey: 'wf_node_prd_desc', outputs: [['prd', 'JSON']] },
  { key: 'confirm', labelKey: 'wf_node_confirm', kind: 'human', icon: <HowToRegOutlinedIcon />, descKey: 'wf_node_confirm_desc', outputs: [] },
  { key: 'generate', labelKey: 'wf_node_generate', kind: 'llm', icon: <AutoAwesomeOutlinedIcon />, descKey: 'wf_node_generate_desc', outputs: [['files', 'Array<File>'], ['summary', 'String']] },
  { key: 'probe', labelKey: 'wf_node_probe', kind: 'fixed', icon: <FactCheckOutlinedIcon />, descKey: 'wf_node_probe_desc', params: ['checks'], outputs: [['report', 'JSON']] },
  { key: 'fix', labelKey: 'wf_node_fix', kind: 'llm', icon: <BuildOutlinedIcon />, descKey: 'wf_node_fix_desc', params: ['maxFixAttempts'], outputs: [['files', 'Array<File>'], ['attemptsLog', 'Array']] },
  { key: 'package', labelKey: 'wf_node_package', kind: 'fixed', icon: <Inventory2OutlinedIcon />, descKey: 'wf_node_package_desc', params: ['outputs'], outputs: [['zip', 'File']] },
];

const LLM_NODE_KEYS = NODES.filter((n) => n.kind === 'llm').map((n) => n.key);
const CHECK_KEYS = ['content', 'placeholder', 'assets'];
// 单节点可挂载 Skill 数上限 —— 与后端 build-orchestrator 的 nodeSkills[k].slice(0, 10) 对齐
const MAX_NODE_SKILLS = 10;
// B13：单节点可挂载知识库数上限 —— 与后端 build-orchestrator 的 nodeKnowledge[k].slice(0, 5) 对齐
const MAX_NODE_KB = 5;
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 1.4;
const ZOOM_STEP = 0.1;
const MONO = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace';

// v3 生命周期状态 → Chip 配色（与 WorkflowsPage 保持一致）
const STATUS_COLOR = { active: 'success', draft: 'warning', disabled: 'default' };
// 上传素材可选的文件类型（「输入方式 = 上传素材」时的 accept 多选）
const ACCEPT_OPTIONS = ['.md', '.txt', '.docx', '.pdf', '.xlsx', '.xls', '.csv', '.pptx', '.png', '.jpg'];

const nodeTone = (kind, dark) => {
  if (kind === 'llm') return { bg: dark ? 'rgba(59,130,246,0.16)' : '#EFF6FF', border: dark ? 'rgba(96,165,250,0.55)' : '#93C5FD', text: dark ? '#BFDBFE' : '#1E40AF' };
  if (kind === 'human') return { bg: dark ? 'rgba(148,163,184,0.14)' : '#F8FAFC', border: dark ? 'rgba(148,163,184,0.45)' : '#CBD5E1', text: dark ? '#CBD5E1' : '#475569' };
  return { bg: dark ? 'rgba(16,185,129,0.14)' : '#F0FDF4', border: dark ? 'rgba(52,211,153,0.5)' : '#86EFAC', text: dark ? '#A7F3D0' : '#166534' };
};

const clone = (o) => JSON.parse(JSON.stringify(o));

/** 配置分组（小标题 + 右侧引导线），对齐编排器面板的视觉分组 */
function Group({ title, hint, children }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: hint ? 0.5 : 1 }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{title}</Typography>
        <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
      </Stack>
      {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>{hint}</Typography>}
      {children}
    </Box>
  );
}

/** 只读产物字段行（对齐截图「输出」区的字段 + 类型） */
function FieldRow({ name, type }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center"
      sx={{ px: 1.25, py: 0.6, mb: 0.75, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <Typography sx={{ fontFamily: MONO, fontSize: 12, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</Typography>
      <Typography sx={{ fontSize: 11, color: 'text.secondary', fontFamily: MONO }}>{type}</Typography>
    </Stack>
  );
}

export default function WorkflowEditor({ mode, meta, initialConfig, onBack, onSaved }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';

  // 配置历史（撤销 / 重做）：hist[hi] 即当前配置，单一数据源
  const [hist, setHist] = useState(() => [clone(initialConfig)]);
  const [hi, setHi] = useState(0);
  const config = hist[hi];
  const lastAt = useRef(0);
  const baseline = useRef(JSON.stringify(initialConfig));

  const commit = (next, merge = false) => {
    const now = Date.now();
    const canMerge = merge && hi > 0 && now - lastAt.current < 800; // 连续输入合并为一步
    lastAt.current = now;
    setHist((h) => {
      if (canMerge) { const c = h.slice(); c[hi] = next; return c; }
      return [...h.slice(0, hi + 1), next];
    });
    if (!canMerge) setHi((i) => i + 1);
  };
  const applyConfig = (c) => { setHist([clone(c)]); setHi(0); lastAt.current = 0; baseline.current = JSON.stringify(c); };

  const patch = (p, merge) => commit({ ...config, ...p }, merge);
  const patchNodePrompt = (k, v) => commit({ ...config, nodePrompts: { ...config.nodePrompts, [k]: v } }, true);
  const patchCheck = (k, v) => commit({ ...config, checks: { ...config.checks, [k]: v } });
  // Skill 挂载：接收组件回传的全量 id 数组（顺序 = 后端拼进模型上下文的顺序）
  const setNodeSkills = (k, ids) => commit({ ...config, nodeSkills: { ...config.nodeSkills, [k]: ids } });
  // B13：知识库挂载（与 Skill 并列，注入顺序在其后）
  const setNodeKnowledge = (k, ids) => commit({
    ...config,
    nodeKnowledge: { ...(config.nodeKnowledge || {}), [k]: ids },
  });
  // ---- v3 配置面：输入方式 / 产出物形态 / 元数据 ----
  const patchInput = (p) => commit({ ...config, input: { ...config.input, ...p } }, true);
  const patchAudience = (p) => commit({ ...config, audience: { ...config.audience, ...p } }, true);
  const toggleAccept = (ext) => {
    const cur = config.input?.accept || [];
    patchInput({ accept: cur.includes(ext) ? cur.filter((x) => x !== ext) : [...cur, ext] });
  };
  // 产出物多选：至少保留一项（全空会被归一化回退成 html，语义上等于没配）
  const toggleOutput = (id, on) => {
    const cur = config.outputs || [];
    const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    commit({ ...config, outputs: next.length ? next : cur });
  };
  const undo = () => { if (hi > 0) { setHi(hi - 1); lastAt.current = 0; } };
  const redo = () => { if (hi < hist.length - 1) { setHi(hi + 1); lastAt.current = 0; } };

  const [skills, setSkills] = useState([]);
  const [kbases, setKbases] = useState([]); // B13 知识库（挂载用）
  const [openNode, setOpenNode] = useState('chat');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkWarns, setCheckWarns] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [preview, setPreview] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1500);
  const [zoom, setZoom] = useState(1);
  const [modelName, setModelName] = useState(null);
  const [artifactOptions, setArtifactOptions] = useState([]); // v3 产出物形态清单（后端下发）
  const [metaOpen, setMetaOpen] = useState(false);            // v3 工作流设置弹窗（状态 + 可见范围）

  useEffect(() => {
    api.listSkills().then((d) => setSkills(d.skills || [])).catch(() => {});
    api.listKnowledge().then((d) => setKbases(d.bases || [])).catch(() => {}); // B13
    api.listArtifacts().then((d) => setArtifactOptions(d.artifacts || [])).catch(() => {});
    api.listModels()
      .then((d) => {
        const list = (d.models || []).filter((m) => m.status === 'active');
        setModelName((list.find((m) => m.is_default) || list[0])?.model || '');
      })
      .catch(() => setModelName(''));
  }, []);

  const enabledSkillIds = useMemo(() => skills.map((s) => s.id), [skills]);
  const dirty = useMemo(() => JSON.stringify(config) !== baseline.current, [config]);
  const nodeIcon = (n, size = 'small') => React.cloneElement(n.icon, { fontSize: size });
  const cur = NODES.find((n) => n.key === openNode);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api.saveMode(mode, { config });
      applyConfig(r.config);
      setMsg({ type: 'success', text: t('wf_saved') });
      if (onSaved) onSaved(r);
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const resetAll = async () => {
    if (!window.confirm(t('wf_reset_all_confirm', { name: meta?.name || mode }))) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api.saveMode(mode, { config: {} }); // 空配置 → 服务端回退内置默认
      applyConfig(r.config);
      setMsg({ type: 'success', text: t('wf_reset_ok') });
      if (onSaved) onSaved(r);
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const runCheck = async () => {
    setCheckBusy(true); setCheckWarns(null);
    const warns = [];
    NODES.filter((n) => n.kind === 'llm').forEach((n) => {
      (config.nodeSkills?.[n.key] || []).forEach((id) => {
        if (!enabledSkillIds.includes(id)) warns.push(t('wf_chk_skill_missing', { node: t(n.labelKey) }));
      });
    });
    let active = null;
    try {
      const d = await api.listModels();
      active = (d.models || []).filter((m) => m.status === 'active');
      setModelName((active.find((m) => m.is_default) || active[0])?.model || '');
    } catch { /* 检查失败不阻塞其余项 */ }
    // 唯一产物路径是 LLM：平台模型仅影响「中台试跑」，用户端构建用用户自己的 Key
    if (active && !active.length) warns.push(t('wf_chk_no_model'));
    // 生成节点没挂任何领域知识包 → 产物结构不稳定
    if (!(config.nodeSkills?.generate || []).length) warns.push(t('wf_chk_no_skill'));
    setCheckWarns(warns);
    setCheckBusy(false);
  };

  const runTest = async () => {
    setPreview(true); setTestBusy(true); setTestResult(null);
    try {
      const r = await api.testWorkflow(mode);
      setTestResult({ ok: true, data: r });
    } catch (e) {
      setTestResult({ ok: false, data: { error: e.message } });
    } finally {
      setTestBusy(false);
    }
  };

  const startNode = NODES[0];
  const endNode = NODES[NODES.length - 1];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* ===== 顶栏 ===== */}
      <Stack direction="row" alignItems="center" spacing={1.25}
        sx={{ mb: 2, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0, flexWrap: 'wrap', rowGap: 1 }}>
        <Tooltip title={t('btn_back')}>
          <IconButton size="small" onClick={onBack}><ArrowBackIcon fontSize="small" /></IconButton>
        </Tooltip>
        <Typography sx={{ fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap' }}>
          {meta?.name || mode}
        </Typography>
        <ChevronRightIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
        <Typography sx={{ fontSize: 13, color: 'text.secondary', whiteSpace: 'nowrap' }}>{t('wf_breadcrumb')}</Typography>
        <Chip size="small" variant="outlined" label={t('wf_fixed_pipeline')} />
        <Chip size="small" variant="outlined" color={STATUS_COLOR[config.status] || 'default'}
          label={t(`wf_status_${config.status || 'active'}`)} />
        <Button size="small" variant="text" startIcon={<SettingsOutlinedIcon />} onClick={() => setMetaOpen(true)}>
          {t('wf_settings')}
        </Button>
        {dirty && <Chip size="small" color="warning" variant="outlined" label={t('wf_unsaved')} />}
        <Box sx={{ flex: 1, minWidth: 8 }} />
        <Button size="small" variant="outlined" startIcon={<RestartAltOutlinedIcon />} onClick={resetAll} disabled={busy}>
          {t('wf_reset_all')}
        </Button>
        <Button size="small" variant="outlined"
          startIcon={checkBusy ? <CircularProgress size={14} /> : <TaskAltOutlinedIcon />} onClick={runCheck} disabled={checkBusy}>
          {checkBusy ? t('wf_checking') : t('wf_ui_check')}
        </Button>
        <Button size="small" variant="outlined"
          startIcon={testBusy ? <CircularProgress size={14} /> : <PlayArrowOutlinedIcon />} onClick={runTest} disabled={testBusy}>
          {testBusy ? t('wf_testing') : t('wf_test')}
        </Button>
        <Button size="small" variant="contained" startIcon={<SaveOutlinedIcon />} onClick={save} disabled={busy}>
          {t('save')}
        </Button>
        <Tooltip title={t('wf_preview')}>
          <IconButton size="small" color={preview ? 'primary' : 'default'} onClick={() => setPreview((p) => !p)}>
            <ChatBubbleOutlineIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      {msg && <Alert severity={msg.type} sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {checkWarns && (
        <Alert severity={checkWarns.length ? 'warning' : 'success'} sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setCheckWarns(null)}>
          {checkWarns.length === 0 ? t('wf_chk_ok') : (
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>{t('wf_chk_title', { n: checkWarns.length })}</Typography>
              {checkWarns.map((w, i) => <Typography key={i} sx={{ fontSize: 12.5, lineHeight: 1.6 }}>· {w}</Typography>)}
            </Box>
          )}
        </Alert>
      )}

      {/* ===== 主体三栏 ===== */}
      <Box sx={{ display: 'flex', gap: 2, flex: 1, minHeight: 0 }}>

        {/* --- 左：画布 --- */}
        <Paper variant="outlined"
          sx={{ flex: 1, minWidth: 0, position: 'relative', display: 'flex', flexDirection: 'column', bgcolor: 'action.hover' }}>
          <Typography variant="caption" color="text.secondary"
            sx={{ px: 2, pt: 1.25, flexShrink: 0, display: 'block' }}>
            {t('wf_graph_hint')}
          </Typography>
          <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', pt: 3, pb: 9, px: 2 }}>
            <Box style={{ zoom: zoom }} sx={{ width: '100%', maxWidth: 320, mx: 'auto' }}>
              <Chip size="small" label={t('wf_start_node')}
                sx={{ display: 'flex', width: 'fit-content', mx: 'auto', mb: 1, height: 20, fontSize: 11 }} />
              {NODES.map((n, i) => {
                const tone = nodeTone(n.kind, dark);
                const active = openNode === n.key;
                const hasCfg = n.kind === 'llm'
                  ? (String(config.nodePrompts?.[n.key] || '').trim() || (config.nodeSkills?.[n.key] || []).length)
                  : (n.params || []).length;
                const kindLabel = n.kind === 'llm' ? t('wf_kind_llm') : (n.kind === 'human' ? t('wf_kind_human') : t('wf_kind_fixed'));
                return (
                  <Box key={n.key}>
                    {i > 0 && (
                      <Box sx={{ position: 'relative', height: 30, display: 'flex', justifyContent: 'center' }}>
                        <Box sx={{ width: '1.5px', height: '100%', bgcolor: 'divider' }} />
                        <Box sx={{
                          position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
                          width: 7, height: 7, borderRadius: '50%', bgcolor: 'background.paper',
                          border: '1.5px solid', borderColor: 'divider',
                        }} />
                      </Box>
                    )}
                    <Paper elevation={0} onClick={() => setOpenNode(n.key)} data-jai-node={n.key}
                      sx={{
                        p: 1.25, borderRadius: 2, cursor: 'pointer', position: 'relative',
                        bgcolor: active ? tone.bg : 'background.paper',
                        border: '1.5px solid', borderColor: active ? 'primary.main' : 'divider',
                        boxShadow: active ? 2 : 0,
                        transition: 'border-color .15s, box-shadow .15s',
                        '&:hover': { boxShadow: 2 },
                      }}>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Box sx={{
                          width: 24, height: 24, borderRadius: 1, flexShrink: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          bgcolor: tone.bg, color: tone.text,
                        }}>
                          {nodeIcon(n)}
                        </Box>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{t(n.labelKey)}</Typography>
                        {!!hasCfg && <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />}
                      </Stack>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.6, lineHeight: 1.5 }}>
                        {t(n.descKey)}
                      </Typography>
                      <Typography sx={{ fontSize: 10.5, color: tone.text, mt: 0.5, fontWeight: 600 }}>{kindLabel}</Typography>
                    </Paper>
                  </Box>
                );
              })}
              <Chip size="small" label={t('wf_end_node')}
                sx={{ display: 'flex', width: 'fit-content', mx: 'auto', mt: 1, height: 20, fontSize: 11 }} />
            </Box>
          </Box>

          {/* 画布底部工具条 */}
          <Paper elevation={3} data-jai-canvasbar sx={{
            position: 'absolute', bottom: 14, left: '50%', transform: 'translateX(-50%)',
            display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.5, borderRadius: 2,
            border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper',
          }}>
            <Tooltip title={t('wf_undo')}>
              <span><IconButton size="small" disabled={hi === 0} onClick={undo}><UndoOutlinedIcon fontSize="small" /></IconButton></span>
            </Tooltip>
            <Tooltip title={t('wf_redo')}>
              <span><IconButton size="small" disabled={hi >= hist.length - 1} onClick={redo}><RedoOutlinedIcon fontSize="small" /></IconButton></span>
            </Tooltip>
            <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
            <Tooltip title={t('wf_zoom_out')}>
              <span><IconButton size="small" disabled={zoom <= ZOOM_MIN + 1e-6} onClick={() => setZoom((z) => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2)))}><RemoveIcon fontSize="small" /></IconButton></span>
            </Tooltip>
            <Typography data-jai-zoom sx={{ fontSize: 12, width: 40, textAlign: 'center', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
              {Math.round(zoom * 100)}%
            </Typography>
            <Tooltip title={t('wf_zoom_in')}>
              <span><IconButton size="small" disabled={zoom >= ZOOM_MAX - 1e-6} onClick={() => setZoom((z) => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2)))}><AddIcon fontSize="small" /></IconButton></span>
            </Tooltip>
            <Tooltip title={t('wf_zoom_fit')}>
              <span><IconButton size="small" disabled={zoom === 1} onClick={() => setZoom(1)}><FitScreenOutlinedIcon fontSize="small" /></IconButton></span>
            </Tooltip>
          </Paper>
        </Paper>

        {/* --- 中：节点配置面板 --- */}
        <Paper variant="outlined" data-jai-config sx={{ width: 380, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {!cur ? (
            <Box sx={{ m: 'auto', px: 3, textAlign: 'center', color: 'text.secondary' }}>
              <TuneIcon />
              <Typography variant="body2" sx={{ mt: 1 }}>{t('wf_panel_empty')}</Typography>
            </Box>
          ) : (
            <>
              <Stack direction="row" spacing={1} alignItems="flex-start"
                sx={{ p: 2, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
                <Box sx={{
                  width: 30, height: 30, borderRadius: 1.5, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  bgcolor: nodeTone(cur.kind, dark).bg, color: nodeTone(cur.kind, dark).text,
                }}>
                  {nodeIcon(cur)}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{t(cur.labelKey)}</Typography>
                    <Chip size="small" variant="outlined"
                      label={cur.kind === 'llm' ? t('wf_kind_llm') : (cur.kind === 'human' ? t('wf_kind_human') : t('wf_kind_fixed'))} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, lineHeight: 1.5 }}>
                    {t(cur.descKey)}
                  </Typography>
                </Box>
                <IconButton size="small" onClick={() => setOpenNode(null)}><CloseIcon fontSize="small" /></IconButton>
              </Stack>

              <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 2 }}>
                {/* 模型设置：只读展示平台模型（仅中台试跑用；用户端构建消耗用户自己的 Key） */}
                {cur.kind === 'llm' && (
                  <Group title={t('wf_group_model')} hint={t('wf_model_hint')}>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{t('wf_model_current')}</Typography>
                    <FieldRow name={modelName || t('wf_model_none')} type="Model" />
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, lineHeight: 1.5 }}>
                      {t('wf_model_note')}
                    </Typography>
                  </Group>
                )}

                {/* 规则：系统提示词 + 挂载 Skill */}
                {cur.kind === 'llm' && (
                  <Group title={t('wf_group_rule')}>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{t('wf_prompt')}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>
                      {t('wf_prompt_hint')}
                    </Typography>
                    <TextField
                      multiline minRows={5} maxRows={12} fullWidth size="small"
                      value={config.nodePrompts?.[cur.key] || ''}
                      onChange={(e) => patchNodePrompt(cur.key, e.target.value)}
                      placeholder={t('wf_prompt_ph')}
                    />
                    {!!String(config.nodePrompts?.[cur.key] || '').trim() && (
                      <Button size="small" sx={{ mt: 0.75 }} startIcon={<RestartAltOutlinedIcon />}
                        onClick={() => patchNodePrompt(cur.key, '')}>
                        {t('wf_prompt_reset')}
                      </Button>
                    )}
                  </Group>
                )}

                {cur.kind === 'llm' && (
                  <Group title={t('wf_group_skill')} hint={t('wf_skills_hint')}>
                    <SkillPicker
                      all={skills}
                      selected={config.nodeSkills?.[cur.key] || []}
                      onChange={(ids) => setNodeSkills(cur.key, ids)}
                      max={MAX_NODE_SKILLS}
                    />
                  </Group>
                )}

                {/* B13 知识库：**排在 Skill 之后** —— Skill 定「怎么做」，知识库给「依据什么」 */}
                {cur.kind === 'llm' && (
                  <Group title={t('wf_group_knowledge')} hint={t('wf_kb_hint')}>
                    <SkillPicker
                      all={kbases}
                      selected={config.nodeKnowledge?.[cur.key] || []}
                      onChange={(ids) => setNodeKnowledge(cur.key, ids)}
                      max={MAX_NODE_KB}
                      textPrefix="wf_kb"
                    />
                  </Group>
                )}

                {/* 输入方式（v3 配置面 1）—— 决定"信息怎么进来" */}
                {(cur.params || []).includes('input') && (
                  <Group title={t('wf_input_mode')} hint={t('wf_input_mode_hint')}>
                    <Stack spacing={0.5}>
                      {['qa', 'card', 'material'].map((k) => (
                        <FormControlLabel key={k} sx={{ display: 'flex', ml: 0, mt: -0.5 }}
                          control={<Radio size="small" checked={config.input?.kind === k}
                            onChange={() => patchInput({ kind: k })} />}
                          label={<Typography sx={{ fontSize: 13.5 }}>{t(`wf_input_${k}`)}</Typography>} />
                      ))}
                    </Stack>
                    {config.input?.kind === 'card' && (
                      <Box sx={{ mt: 1.5 }}>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{t('wf_input_card_skill')}</Typography>
                        <SkillPicker
                          all={skills}
                          selected={config.input?.cardSkill ? [config.input.cardSkill] : []}
                          onChange={(ids) => patchInput({ cardSkill: ids[ids.length - 1] || null })}
                          max={1}
                        />
                      </Box>
                    )}
                    {config.input?.kind === 'material' && (
                      <Box sx={{ mt: 1.5 }}>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{t('wf_input_accept')}</Typography>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                          {ACCEPT_OPTIONS.map((ext) => {
                            const on = (config.input?.accept || []).includes(ext);
                            return (
                              <Chip key={ext} size="small" label={ext} clickable
                                color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                                onClick={() => toggleAccept(ext)} />
                            );
                          })}
                        </Box>
                        <FormControlLabel sx={{ display: 'flex', ml: 0, mt: 1 }}
                          control={<Checkbox size="small" checked={!!config.input?.multiple}
                            onChange={(e) => patchInput({ multiple: e.target.checked })} />}
                          label={<Typography sx={{ fontSize: 13.5 }}>{t('wf_input_multiple')}</Typography>} />
                      </Box>
                    )}
                  </Group>
                )}

                {/* 产出物形态（v3 配置面 4）—— 决定"结果怎么出去" */}
                {(cur.params || []).includes('outputs') && (
                  <Group title={t('wf_outputs')} hint={t('wf_outputs_hint')}>
                    <Stack spacing={0.5}>
                      {artifactOptions.map((a) => (
                        <FormControlLabel key={a.id} sx={{ display: 'flex', ml: 0, mt: -0.5 }}
                          control={<Checkbox size="small" checked={(config.outputs || []).includes(a.id)}
                            onChange={(e) => toggleOutput(a.id, e.target.checked)} />}
                          label={<Typography sx={{ fontSize: 13.5 }}>{a.label}</Typography>} />
                      ))}
                    </Stack>
                    {(config.outputs || []).length > 1 && (
                      <Alert severity="info" sx={{ mt: 1.5, py: 0.25 }}>
                        <Typography sx={{ fontSize: 12, lineHeight: 1.5 }}>{t('wf_outputs_multi')}</Typography>
                      </Alert>
                    )}
                  </Group>
                )}

                {/* 探测检查项 */}
                {(cur.params || []).includes('checks') && (
                  <Group title={t('wf_checks')} hint={t('wf_checks_hint')}>
                    {CHECK_KEYS.map((k) => (
                      <FormControlLabel key={k} sx={{ display: 'flex', ml: 0, mt: -0.5 }}
                        control={<Checkbox size="small" checked={!!config.checks?.[k]} onChange={(e) => patchCheck(k, e.target.checked)} />}
                        label={<Typography sx={{ fontSize: 13.5 }}>{t(`wf_check_${k}`)}</Typography>} />
                    ))}
                    <Typography variant="caption" color="text.secondary">{t('wf_check_200_always')}</Typography>
                  </Group>
                )}

                {/* 修复策略 */}
                {(cur.params || []).includes('maxFixAttempts') && (
                  <Group title={t('wf_group_repair')} hint={t('wf_max_fix_hint')}>
                    <Stack direction="row" spacing={2} alignItems="center">
                      <Slider size="small" min={1} max={5} step={1} value={config.maxFixAttempts}
                        onChange={(e, v) => patch({ maxFixAttempts: v }, true)} sx={{ flex: 1 }} />
                      <Typography sx={{ fontWeight: 700, width: 20, textAlign: 'center' }}>{config.maxFixAttempts}</Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, lineHeight: 1.5 }}>
                      {t('wf_max_fix_note')}
                    </Typography>
                  </Group>
                )}

                {/* 输出（只读产物字段） */}
                {!!(cur.outputs || []).length && (
                  <Group title={t('wf_group_output')} hint={t('wf_output_hint')}>
                    {cur.outputs.map(([name, type]) => <FieldRow key={name} name={name} type={type} />)}
                  </Group>
                )}

                {cur.kind !== 'llm' && !(cur.params || []).length && (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('wf_no_config')}</Typography>
                )}
              </Box>

              <Stack direction="row" justifyContent="flex-end" spacing={1}
                sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
                <Button size="small" onClick={() => setOpenNode(null)}>{t('btn_close')}</Button>
                <Button size="small" variant="contained" onClick={save} disabled={busy}>{t('save')}</Button>
              </Stack>
            </>
          )}
        </Paper>

        {/* --- 右：预览与调试 --- */}
        {preview && (
          <Paper variant="outlined" data-jai-preview sx={{ width: 320, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Stack direction="row" alignItems="center" spacing={0.5}
              sx={{ pl: 2, pr: 1, py: 1, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
              <Typography sx={{ fontWeight: 700, fontSize: 13.5, flex: 1 }}>{t('wf_preview')}</Typography>
              <Button size="small" startIcon={<AddIcon fontSize="small" />} onClick={() => setTestResult(null)} disabled={testBusy}>
                {t('wf_preview_new')}
              </Button>
              <IconButton size="small" onClick={() => setPreview(false)}><CloseIcon fontSize="small" /></IconButton>
            </Stack>

            <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 1.5, bgcolor: 'action.hover' }}>
              {testBusy ? (
                <Stack alignItems="center" spacing={1.5} sx={{ py: 6 }}>
                  <CircularProgress size={22} />
                  <Typography variant="caption" color="text.secondary">{t('wf_preview_running')}</Typography>
                </Stack>
              ) : !testResult ? (
                <Stack alignItems="center" spacing={1} sx={{ py: 6, px: 1 }}>
                  <ChatBubbleOutlineIcon sx={{ fontSize: 30, color: 'text.disabled' }} />
                  <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center', lineHeight: 1.6 }}>
                    {t('wf_preview_empty')}
                  </Typography>
                </Stack>
              ) : (
                <Stack spacing={1.5}>
                  {/* 用户消息（固定样例需求） */}
                  <Box sx={{ alignSelf: 'flex-end', maxWidth: '90%', bgcolor: 'primary.main', color: 'primary.contrastText', borderRadius: 2, px: 1.25, py: 1 }}>
                    <Typography sx={{ fontSize: 12.5, lineHeight: 1.5 }}>{t('wf_preview_sample')}</Typography>
                    <Typography sx={{ fontSize: 11, opacity: 0.8, mt: 0.5 }}>{t('wf_preview_req')}</Typography>
                  </Box>
                  {/* 助手消息（生成结果） */}
                  <Box sx={{ alignSelf: 'flex-start', maxWidth: '94%', width: '100%', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 2, px: 1.25, py: 1 }}>
                    {testResult.ok ? (
                      <>
                        <Typography sx={{ fontSize: 12.5, lineHeight: 1.6 }}>
                          {t('wf_test_ok', {
                            n: testResult.data.files,
                            ms: testResult.data.ms,
                            model: testResult.data.model || '-',
                            extra: [
                              testResult.data.promptOverridden ? t('wf_test_prompt_custom') : '',
                              (testResult.data.skills || []).length ? t('wf_test_skills', { n: testResult.data.skills.length }) : '',
                            ].filter(Boolean).join('，'),
                          })}
                        </Typography>
                        {!!(testResult.data.fileList || []).length && (
                          <Box sx={{ mt: 1 }}>
                            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 0.5 }}>
                              {t('wf_preview_files', { n: testResult.data.fileList.length })}
                            </Typography>
                            <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1, maxHeight: 180, overflow: 'auto' }}>
                              {testResult.data.fileList.map((p) => (
                                <Typography key={p} sx={{ fontFamily: MONO, fontSize: 11, lineHeight: 1.7 }}>{p}</Typography>
                              ))}
                            </Box>
                          </Box>
                        )}
                      </>
                    ) : (
                      <Typography sx={{ fontSize: 12.5, color: 'error.main', lineHeight: 1.6 }}>
                        {t('wf_test_fail', { err: testResult.data.error || '' })}
                      </Typography>
                    )}
                  </Box>
                </Stack>
              )}
            </Box>

            <Box sx={{ p: 1.25, borderTop: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
              <TextField size="small" fullWidth disabled placeholder={t('wf_preview_input_ph')} />
            </Box>
          </Paper>
        )}
      </Box>

      {/* 工作流设置（v3）：生命周期 + 可见范围 —— 见 13-可配置工作流框架 §三 */}
      <Dialog open={metaOpen} onClose={() => setMetaOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_settings')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_status')}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>
                {t('wf_status_hint')}
              </Typography>
              <Stack direction="row" spacing={1}>
                {['draft', 'active', 'disabled'].map((k) => (
                  <Chip key={k} label={t(`wf_status_${k}`)} clickable
                    color={config.status === k ? 'primary' : 'default'}
                    variant={config.status === k ? 'filled' : 'outlined'}
                    onClick={() => commit({ ...config, status: k })} />
                ))}
              </Stack>
            </Box>
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_audience')}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>
                {t('wf_audience_hint')}
              </Typography>
              <Stack direction="row" spacing={1}>
                {['public', 'role', 'user'].map((k) => (
                  <Chip key={k} label={t(`wf_scope_${k}`)} clickable
                    color={config.audience?.scope === k ? 'primary' : 'default'}
                    variant={config.audience?.scope === k ? 'filled' : 'outlined'}
                    onClick={() => patchAudience({ scope: k })} />
                ))}
              </Stack>
              {config.audience?.scope === 'role' && (
                <TextField sx={{ mt: 1.5 }} size="small" fullWidth label={t('wf_aud_roles')}
                  value={(config.audience.roles || []).join(',')}
                  onChange={(e) => patchAudience({ roles: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                  helperText={t('wf_aud_roles_hint')} />
              )}
              {config.audience?.scope === 'user' && (
                <TextField sx={{ mt: 1.5 }} size="small" fullWidth label={t('wf_aud_users')}
                  value={(config.audience.userIds || []).join(',')}
                  onChange={(e) => patchAudience({
                    userIds: e.target.value.split(',')
                      .map((s) => parseInt(s.trim(), 10))
                      .filter((n) => Number.isInteger(n)),
                  })}
                  helperText={t('wf_aud_users_hint')} />
              )}
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMetaOpen(false)}>{t('btn_close')}</Button>
          <Button variant="contained" onClick={save} disabled={busy}>{t('save')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** 配置面板空态图标 */
function TuneIcon() {
  return <AutoAwesomeOutlinedIcon sx={{ fontSize: 30, color: 'text.disabled' }} />;
}
