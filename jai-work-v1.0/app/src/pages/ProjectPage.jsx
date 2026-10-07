/**
 * JAI-work · 首页 · 项目管理中心（风格2 · 三栏）
 *
 * 左栏「我的项目」：搜索 + 新建（加号）+ 项目列表（可选中，hover 出删除）
 * 中栏「版本」    ：增加版本（加号）+ 该项目的全部版本（createdAt 倒序，可选中）
 * 右栏「版本详情」：版本标识 / 项目描述 / 交付物 / 版本评论
 * 新建态          ：中栏收起，右栏整块切换为「新建项目」两步 ——
 *                   ① 选工作流：沿用原「新工作」首页的工作流卡片（白卡 + 双色文件夹封面，一排 4~5 个）
 *                   ② 填信息  ：起名 / 一句话描述 / 称呼 / 素材上传 / 产出物（即原向导第 2 步）
 *                   选完工作流即按原流程走：项目型进对话 → 摘要 → 需求书 → 开发；单次型进任务页；问答型进问答页。
 *
 * 选中联动：点项目 → 中栏换成该项目的版本列表 + 右栏跳该项目最新版本；点版本 → 右栏整块切换。
 * 选中键一律用**稳定主键**（项目名 / taskId），不用数组下标 —— 下标在列表重排/新增后会指错人。
 * 数据源：api.myTasks() 一次拉全，前端按 projectName 分组 —— 切项目 / 切版本**零请求**。
 *
 * 2026-10-06：本页由「项目详情页」升级为**用户端首页**（替换原向导首屏 + 我的项目卡片网格）。
 * 为不丢原首页能力，补齐三件事：新建时可上传素材 / 选产出物形态；项目可删除（同名全版本，输入项目名二次确认）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress, Alert,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { statusKey, ACTIVE } from '@shared/constants/taskStatus';
import { CARD_SX, CARD_SHADOW } from '@shared/theme/styles';
import { MONO_FAMILY } from '@shared/theme';
import ArtifactRow from '../components/ArtifactRow';
import VersionComments from '../components/VersionComments';
import QaPanel from '../components/QaPanel';
import WorkflowCards from '../components/WorkflowCards';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PROJECT_DESC_MAX } from '../components/ui';
import { fmtDateTime, fmtMsgTime } from '@shared/utils/format';

/** 构建进行中的状态：这些版本不允许被删除（须先停止，服务端同样拦截） */
const BUSY_STATES = new Set(['BUILDING', 'TESTING', 'PACKAGING']);

/** 列表行：预留 3px 透明左条 → 选中时换成品牌橙，文字不会横向跳动（与消息中心 ROW_SX 同款） */
const ROW_SX = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1.25,
  px: 1.5,
  py: 1.25,
  cursor: 'pointer',
  position: 'relative',
  borderLeft: '3px solid transparent',
  borderBottom: '1px solid',
  borderBottomColor: 'divider',
  '&:last-of-type': { borderBottom: 'none' },
};

/** 栏标题行里的方形实色按钮（新建项目 / 增加版本共用）：彩色实底 + 白色图标 */
const SOLID_BTN = (color) => ({
  width: 26, height: 26, borderRadius: '8px', flexShrink: 0,
  bgcolor: `${color}.main`,
  color: '#fff',
  '&:hover': { bgcolor: `${color}.dark` },
  '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'action.disabled' },
});

/** 搜索按钮：无外框纯图标，hover 才浮出浅底 */
const GHOST_BTN = {
  width: 26, height: 26, borderRadius: '8px', flexShrink: 0,
  color: 'text.secondary',
  '&:hover': { bgcolor: 'action.hover' },
};

/**
 * 栏底色：白纸按不透明度 p 铺开（p = 1 即纯白；p < 1 则整栏一起透出界面背景）。
 * p 由用户在「界面背景 → 栏位不透明度」里自调，服务端存 0-100、缺省 = 100（不透明）。
 * ⚠️ 整栏「一处设置、整块生效」—— 标题栏与选中行都不得另铺实色纸，
 *    否则调低透明度时会出现「这块透、那块实」的割裂感。
 */
const barBg = (p) => (th) => alpha(th.palette.background.paper, p);

/**
 * 选中行底色：一层品牌橙 6% 压在同为 p 的白纸之上。
 * 两层共用同一个 p，所以选中行的背景透出程度与整栏一致，只是多了一层橙调，不会比周围更透或更实。
 * ⚠️ 多背景只能走 `background`，走 `bgcolor`（background-color）会被上层的纸层盖住。
 */
const selBg = (p) => (th) => (
  `linear-gradient(0deg, ${alpha(th.palette.primary.main, 0.06)}, ${alpha(th.palette.primary.main, 0.06)}), `
  + alpha(th.palette.background.paper, p)
);

/**
 * 首页三栏卡片：在共用白卡（CARD_SX）基础上加柔和投影，让白卡从浅灰底上浮起来。
 * 浅色下去掉可见边线 —— 1px divider 会与投影边缘叠成一圈「黑描边」，参考稿是无边白卡；
 * 这里用 `transparent` 而非 `border: none`，仍占住 1px，卡片尺寸不变、不会跳版。
 * 暗色下 divider 是浅色低透明（起发光线作用）→ 保留，去掉反而糊成一团。
 */
const RAISED_SX = {
  boxShadow: CARD_SHADOW,
  borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),
};

const byNewest = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);

export default function ProjectPage({
  user, brand, barOpacity, versOpacity, onIterate, onOpenBuild, onOpenQa, onPickType, onFeedback,
}) {
  const t = useT();
  const dark = useTheme().palette.mode === 'dark';
  // 两栏底色的透明度（0-1，由 App 从 user.barOpacity / user.versOpacity 换算后传入；缺省 1 = 不透明）
  const barP = Number.isFinite(barOpacity) ? barOpacity : 1;
  const versP = Number.isFinite(versOpacity) ? versOpacity : 1;
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // ---- 数据（一次拉全）----
  const [tasks, setTasks] = useState(null);   // null = 加载中
  const [meta, setMeta] = useState(null);     // { appTypes, artifacts }
  // ---- 选中（稳定主键）----
  const [selProject, setSelProject] = useState(null);
  const [selTaskId, setSelTaskId] = useState(null);
  // ---- 左栏搜索 ----
  const [qOpen, setQOpen] = useState(false);
  const [q, setQ] = useState('');
  // ---- 新建态：右栏出工作流卡片列表，点卡片交给新建向导页（风格1 流程 UI）----
  const [creating, setCreating] = useState(false);
  // ---- 描述编辑 ----
  const [descDraft, setDescDraft] = useState(null); // null = 非编辑态
  // ---- 版本评论 ----
  const [cmDraft, setCmDraft] = useState('');
  // ---- 删除项目 ----
  const [delTarget, setDelTarget] = useState(null); // 待确认删除的项目分组
  const [delName, setDelName] = useState('');       // 手动输入项目名（一致才能删）
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let alive = true;
    api.myTasks()
      .then((d) => { if (alive) setTasks(d.tasks || []); })
      .catch((e) => { if (alive) { setTasks([]); setError(e?.message || String(e)); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    api.meta().then((d) => { if (alive) setMeta(d); }).catch(() => { /* 工作流列表取不到时新建表单只显示名称/描述 */ });
    return () => { alive = false; };
  }, []);

  // ---- 分组：同名项目聚合，版本按 createdAt 倒序，项目按「最近活动」倒序 ----
  const groups = useMemo(() => {
    const m = new Map();
    for (const it of (tasks || [])) {
      const g = m.get(it.projectName) || { name: it.projectName, versions: [] };
      g.versions.push(it);
      m.set(it.projectName, g);
    }
    return [...m.values()]
      .map((g) => {
        const versions = [...g.versions].sort(byNewest);
        return { ...g, versions, latest: versions[0], busy: versions.some((v) => BUSY_STATES.has(v.status)) };
      })
      .sort((a, b) => new Date(b.latest?.createdAt || 0) - new Date(a.latest?.createdAt || 0));
  }, [tasks]);

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return groups;
    return groups.filter((g) => String(g.name || '').toLowerCase().includes(kw));
  }, [groups, q]);

  const proj = useMemo(
    () => groups.find((g) => g.name === selProject) || groups[0] || null,
    [groups, selProject],
  );
  const ver = useMemo(() => {
    if (!proj) return null;
    return proj.versions.find((v) => v.taskId === selTaskId) || proj.versions[0];
  }, [proj, selTaskId]);

  // 单次任务型（flow=result）：增加版本走「单次任务型」流程（直接出结果），弹窗文案与项目型区分
  const isResult = ver?.flow === 'result';

  // 选中项目失效（删除/首次加载）→ 落到第一个项目
  useEffect(() => {
    if (creating || !groups.length) return;
    if (!groups.some((g) => g.name === selProject)) setSelProject(groups[0].name);
  }, [groups, selProject, creating]);

  // 选中版本失效（切项目/新增版本）→ 落到该项目最新版本
  useEffect(() => {
    if (!proj) return;
    if (!proj.versions.some((v) => v.taskId === selTaskId)) setSelTaskId(proj.versions[0].taskId);
  }, [proj, selTaskId]);

  // 新建时可用的工作流（排除「继续迭代」——它是版本栏的事，不能当新建入口）
  const newTypes = useMemo(() => (meta?.appTypes || []).filter((tp) => tp.key !== 'iterate'), [meta]);

  // ---- 交互 ----
  const pickProject = (name) => {
    setCreating(false);
    setDescDraft(null);
    setCmDraft('');
    setSelProject(name);
  };
  const pickVersion = (taskId) => {
    if (taskId === selTaskId) return;
    setSelTaskId(taskId);
    setDescDraft(null);
    setCmDraft('');
  };
  /** 点「新建项目」：右栏切换为工作流卡片列表（点哪张卡片由用户决定） */
  const startCreate = () => { setCreating(true); setError(null); };
  const cancelCreate = () => { setCreating(false); setError(null); };

  // ---- 删除项目（物理删除，同名一次清掉全部版本；串行，SQLite 写并发限制）----
  const doDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    setError(null);
    try {
      for (const v of delTarget.versions) {
        const r = await api.deleteProject(v.taskId);
        if (!r.ok) throw new Error(r.error || t('proj_delete_fail'));
      }
      setTasks((list) => (list || []).filter((x) => x.projectName !== delTarget.name));
      setDelTarget(null);
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setDeleting(false);
    }
  };

  // ---- 项目描述（跟随选中版本）----
  const curDesc = ver?.description || '';
  /** 保存描述；返回是否成功 —— 问答型面板据此决定「保存后退出编辑态」还是「留在编辑态让用户改」 */
  const saveDesc = async (text) => {
    if (!ver) return false;
    setBusy(true); setError(null);
    try {
      const r = await api.updateTaskDescription(ver.taskId, String(text ?? '').trim());
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      const next = r.description || '';
      setTasks((list) => (list || []).map((x) => (x.taskId === ver.taskId ? { ...x, description: next } : x)));
      return true;
    } catch (e) { setError(e?.message || String(e)); return false; }
    finally { setBusy(false); }
  };

  // ---- 版本评论 ----
  const addComment = async (taskId, text) => {
    setBusy(true); setError(null);
    try {
      const r = await api.addBuildComment(taskId, text);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setTasks((list) => (list || []).map((x) => (x.taskId === taskId
        ? { ...x, comments: [...(x.comments || []), r.comment] } : x)));
      setCmDraft('');
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  };
  const delComment = async (taskId, cid) => {
    setBusy(true); setError(null);
    try {
      const r = await api.delBuildComment(taskId, cid);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setTasks((list) => (list || []).map((x) => (x.taskId === taskId ? { ...x, comments: r.comments || [] } : x)));
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  };

  const download = async (taskId, name) => {
    setError(null);
    try { await api.downloadBuild(taskId, name || undefined); }
    catch (e) { setError(e?.message || String(e)); }
  };

  // ---- 增加版本（中栏加号）：项目型 → 弹窗写本轮需求；问答型 → 直接开新一轮（新版本）----
  const [iterOpen, setIterOpen] = useState(false);
  const [iterText, setIterText] = useState('');
  const [docBusy, setDocBusy] = useState(false);
  const [docInfo, setDocInfo] = useState(null);
  const [roundBusy, setRoundBusy] = useState(false); // 问答型「开启新一轮对话」进行中（防重复点击）
  /**
   * 问答型：**就地**开启新一轮对话（= 新版本）—— 不跳页，建好后重拉列表并直接定位到新版本。
   * ⚠️ mode 必须传**原项目自己的工作流 mode**，不能传 'iterate'：
   *    /api/qa/project 会校验该 mode 的形态必须是 answer，传 'iterate' 必被判「该工作流不是问答型」。
   * ⚠️ 用 `v0` 快照：await 期间用户可能切了项目/版本，不能让结果落到别的项目头上。
   */
  const newQaRound = async () => {
    if (!ver || roundBusy) return;
    const v0 = ver;
    setRoundBusy(true); setError(null);
    try {
      const r = await api.createQaProject({
        mode: v0.mode || v0.type,
        project_name: v0.projectName,
        description: v0.description || '',
        iterateOf: v0.taskId,
      });
      if (!r.ok) throw new Error(r.error || t('qa_new_round_fail'));
      const d = await api.myTasks();   // 新版本要出现在中栏列表里，必须重拉
      setTasks(d.tasks || []);
      setSelProject(v0.projectName);   // 留在当前项目
      setSelTaskId(r.taskId);          // 直接定位到新版本
      setDescDraft(null); setCmDraft('');
    } catch (e) { setError(e?.message || String(e)); }
    finally { setRoundBusy(false); }
  };
  const openIterate = () => {
    if (!ver) return;
    if (ver.flow === 'answer') { newQaRound(); return; } // 问答型：新一轮对话即新版本，就地开、不跳页
    // 项目型（full）/ 单次任务型（result）都弹窗收集本轮输入；区别在后续流程 ——
    // result 走单次任务型（提交输入后直接出结果，见 App.startIterate），弹窗文案按形态区分。
    setIterText(''); setDocInfo(null); setError(null); setIterOpen(true);
  };
  const pickDoc = (file) => {
    if (!file || docBusy) return;
    setDocBusy(true); setError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const b64 = String(reader.result || '').split(',')[1] || '';
        const r = await api.parseDoc(file.name, b64);
        if (!r.ok) throw new Error(r.error || t('proj_upload_fail'));
        setIterText((prev) => (prev ? `${prev}\n\n${r.text}` : r.text));
        setDocInfo({ name: file.name, chars: r.chars });
      } catch (e) { setError(e?.message || String(e)); }
      finally { setDocBusy(false); }
    };
    reader.onerror = () => { setDocBusy(false); setError(t('proj_upload_fail')); };
    reader.readAsDataURL(file);
  };
  const startIterate = () => {
    const text = iterText.trim();
    if (!text) { setError(t('proj_iterate_need_input')); return; }
    setIterOpen(false);
    onIterate(ver, text);
  };

  /** 交付物动作（跟随选中版本）：问答型进问答，其余在流转中可看开发进度 */
  const artifactActions = (h) => (<>
    <Button size="small" startIcon={<DownloadRoundedIcon />} onClick={() => download(h.taskId, h.packageName)}>
      {t('proj_download')}
    </Button>
    {h.flow === 'answer' ? (
      <Button size="small" variant="contained" onClick={() => onOpenQa(h)}>{t('qa_enter')}</Button>
    ) : ACTIVE.has(h.status) ? (
      <Button size="small" startIcon={<TimelineRoundedIcon />} onClick={() => onOpenBuild(h.taskId)}>
        {t('proj_open_build')}
      </Button>
    ) : null}
  </>);

  const panelH = { xs: 'auto', md: 'calc(100vh - 150px)' };
  const loading = tasks === null;
  // 问答型版本：右栏整体换成对话面板（点版本即见对话，不用再跳问答页）
  const isQa = !creating && ver?.flow === 'answer';

  return (
    <Box sx={{ maxWidth: 1280, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
        {/* ================= 左栏 · 我的项目 ================= */}
        <Paper
          elevation={0}
          sx={{
            ...CARD_SX, ...RAISED_SX, bgcolor: barBg(barP), width: { xs: '100%', md: 236 }, flexShrink: 0,
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
            height: { xs: 'auto', md: panelH.md }, maxHeight: { xs: 420, md: 'none' }, minHeight: { md: 460 },
          }}
        >
          {/* 标题栏不再单独铺实白底：整栏一处透明度、整块一起透（否则调低时这块会显得「没坐实」） */}
          <Box sx={{ px: 1.5, pt: 1.5, pb: 1 }}>
            {/* 标题行常驻：点搜索图标后**不替换标题**，搜索框另起一行插在标题与列表之间 */}
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Typography variant="subtitle2" color="primary" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }} noWrap>
                {t('home_title')}
              </Typography>
              {/* 搜索：无外框纯图标（与「新建」对调，搜索紧贴标题）；已展开时点击收起 */}
              <Tooltip title={t('proj_search')}>
                <IconButton
                  size="small"
                  onClick={() => {
                    if (qOpen) { setQOpen(false); setQ(''); } else { setQOpen(true); }
                  }}
                  sx={{ ...GHOST_BTN, ...(qOpen ? { bgcolor: 'action.selected', color: 'primary.main' } : {}) }}
                >
                  <SearchRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
              {/* 新建项目：橙实底 + 白色加号；处于新建态时加一圈浅橙环做提示 */}
              <Tooltip title={t('proj_new_project')}>
                <IconButton
                  size="small" onClick={startCreate} data-jai-new-project
                  sx={{
                    ...SOLID_BTN('primary'),
                    ...(creating ? { boxShadow: (th) => `0 0 0 3px ${alpha(th.palette.primary.main, 0.18)}` } : {}),
                  }}
                >
                  <AddRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            </Stack>

            {/* 搜索框：展开后把下方项目列表整体往下顶（标题不动） */}
            {qOpen && (
              <TextField
                autoFocus size="small" fullWidth value={q}
                placeholder={t('proj_search_ph')}
                onChange={(e) => setQ(e.target.value)}
                onBlur={() => { if (!q.trim()) { setQOpen(false); setQ(''); } }}
                sx={{ mt: 1 }}
              />
            )}
          </Box>

          <Box sx={{ flex: 1, overflowY: 'auto' }}>
            {loading ? (
              <Box sx={{ py: 4, display: 'flex', justifyContent: 'center' }}><CircularProgress size={20} /></Box>
            ) : shown.length === 0 ? (
              <Box sx={{ px: 2, py: 3 }}>
                <Typography variant="body2" color="text.secondary">
                  {q.trim() ? t('proj_search_empty') : t('wt_projects_empty')}
                </Typography>
              </Box>
            ) : shown.map((g) => {
              const on = !creating && g.name === proj?.name;
              return (
                <Box
                  key={g.name}
                  onClick={() => pickProject(g.name)}
                  sx={{
                    ...ROW_SX,
                    background: on ? selBg(barP) : 'transparent',
                    borderLeftColor: on ? 'primary.main' : 'transparent',
                    '&:hover': on ? {} : { bgcolor: 'action.hover' },
                  }}
                >
                  {/* 项目图标：双色拟物黄色文件夹（与风格1 向导首屏「新工作」的创建卡同款配色） */}
                  <Box component="svg" viewBox="0 0 64 52" sx={{ width: 34, height: 28, flexShrink: 0, mt: 0.25 }}>
                    {/* 后盖（深一档） */}
                    <path
                      d="M4 8 C4 5.8 5.8 4 8 4 H24 L30 11 H56 C58.2 11 60 12.8 60 15 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                      fill={dark ? '#B84A1A' : '#F5A623'}
                    />
                    {/* 前盖（亮一档，圆角） */}
                    <path
                      d="M4 18 C4 15.8 5.8 14 8 14 H56 C58.2 14 60 15.8 60 18 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                      fill={dark ? '#FF7A3D' : '#FFC46B'}
                    />
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap sx={{ fontWeight: on ? 700 : 500 }}>
                      {g.name}
                    </Typography>
                    <Typography variant="caption" color="text.disabled" noWrap sx={{ display: 'block', mt: 0.25 }}>
                      {t('proj_ver_count', { n: g.versions.length })}
                      {g.latest?.createdAt ? ` · ${fmtMsgTime(g.latest.createdAt)}` : ''}
                    </Typography>
                  </Box>
                  {/* 删除项目：常显（浅灰，hover 转红）；构建进行中的不给入口（须先停止） */}
                  {!g.busy && (
                    <Tooltip title={t('proj_delete')}>
                      <IconButton
                        size="small"
                        aria-label={t('proj_delete')}
                        onClick={(e) => { e.stopPropagation(); setDelName(''); setDelTarget(g); }}
                        sx={{
                          alignSelf: 'center', flexShrink: 0,
                          color: 'text.disabled',
                          '&:hover': { color: 'error.main', bgcolor: 'action.hover' },
                        }}
                      >
                        <DeleteOutlineRoundedIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              );
            })}
          </Box>
        </Paper>

        {/* ================= 中栏 · 版本（新建态收起）================= */}
        {!creating && (
          <Paper
            elevation={0}
            sx={{
              ...CARD_SX, ...RAISED_SX, bgcolor: barBg(versP), width: { xs: '100%', md: 196 }, flexShrink: 0,
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
              height: { xs: 'auto', md: panelH.md }, maxHeight: { xs: 420, md: 'none' }, minHeight: { md: 460 },
            }}
          >
            {/* 标题栏同样不再单独铺实白底：与左栏保持一致——整栏一起透 */}
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1.5, pt: 1.5, pb: 1 }}>
              <Typography variant="subtitle2" color="primary" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }} noWrap>
                {t('proj_vers_t')}
              </Typography>
              {/* 增加版本：青绿实底 + 白色加号 */}
              <Tooltip title={ver?.flow === 'answer' ? t('qa_new_round') : t('proj_add_version')}>
                <span>
                  <IconButton
                    size="small" data-jai-add-version
                    disabled={!ver || roundBusy}
                    onClick={openIterate}
                    sx={SOLID_BTN('secondary')}
                  >
                    <AddRoundedIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>

            <Box sx={{ flex: 1, overflowY: 'auto' }}>
              {loading ? (
                <Box sx={{ py: 4, display: 'flex', justifyContent: 'center' }}><CircularProgress size={20} /></Box>
              ) : !proj || proj.versions.length === 0 ? (
                <Box sx={{ px: 2, py: 3 }}>
                  <Typography variant="body2" color="text.secondary">{t('proj_no_ver')}</Typography>
                </Box>
              ) : proj.versions.map((h) => {
                const on = h.taskId === ver?.taskId;
                return (
                  <Box
                    key={h.taskId}
                    onClick={() => pickVersion(h.taskId)}
                    sx={{
                      ...ROW_SX,
                      background: on ? selBg(versP) : 'transparent',
                      borderLeftColor: on ? 'primary.main' : 'transparent',
                      '&:hover': on ? {} : { bgcolor: 'action.hover' },
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap sx={{ fontFamily: MONO_FAMILY, fontWeight: on ? 700 : 400 }}>
                        {h.version || '—'}
                      </Typography>
                      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.25 }}>
                        <Typography variant="caption" color={h.status === 'FAILED' ? 'error.main' : 'text.disabled'} noWrap>
                          {t(statusKey(h.status))}
                        </Typography>
                        <Box sx={{ flex: 1 }} />
                        <Typography variant="caption" color="text.disabled" noWrap sx={{ flexShrink: 0 }}>
                          {h.createdAt ? fmtMsgTime(h.createdAt) : ''}
                        </Typography>
                      </Stack>
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Paper>
        )}

        {/* ================= 右栏 · 版本详情 / 新建表单 ================= */}
        <Paper
          elevation={0}
          sx={{
            ...CARD_SX, ...RAISED_SX, flex: 1, minWidth: 0,
            // 问答型：右栏整块交给对话面板（面板自带头部与内滚，外层不能再补内边距）
            p: isQa ? 0 : { xs: 2, md: 2.5 },
            height: { xs: 'auto', md: panelH.md }, minHeight: { md: 460 },
            display: 'flex', flexDirection: 'column',
            overflow: isQa ? 'hidden' : 'auto',
          }}
        >
          {creating ? (
            /* ---------- 新建项目：只出工作流卡片，点卡片交给新建向导页（风格1 流程 UI）---------- */
            <Box sx={{ py: 1 }}>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ ml: -0.75 }}>
                  {/* 取消新建：标题左侧的方形底色关闭图标（原先在右下角的按钮移到这里） */}
                  <Tooltip title={t('proj_cancel')}>
                    <IconButton
                      size="small" onClick={cancelCreate} data-jai-new-cancel
                      sx={{
                        width: 26, height: 26, borderRadius: '8px', flexShrink: 0,
                        bgcolor: 'action.hover', color: 'text.secondary',
                        '&:hover': { bgcolor: 'action.selected' },
                      }}
                    >
                      <CloseRoundedIcon sx={{ fontSize: 18 }} />
                    </IconButton>
                  </Tooltip>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('proj_new_project')}</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                  {t('w_s1_desc')}
                </Typography>

                {newTypes.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">{t('proj_f_type_empty')}</Typography>
                ) : (
                  <WorkflowCards types={newTypes} onPick={onPickType} />
                )}
              </Box>
          ) : isQa ? (
            /* ---------- 问答型版本：直接摊开对话（可就地继续提问，与独立问答页同一份实现）
                 头部用 headerMode="desc"：工作流名 / 形态 / 版本号在左中栏已可见，换成项目描述 ---------- */
            <QaPanel
              taskId={ver.taskId}
              mode={ver.mode || ver.type}
              typeName={ver.typeName || ver.mode}
              description={ver.description || ''}
              brand={brand}
              user={user}
              onFeedback={onFeedback}
              headerMode="desc"
              onSaveDescription={saveDesc}
            />
          ) : !ver ? (
            /* ---------- 空态 ---------- */
            <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ height: '100%', minHeight: 320 }}>
              <Box sx={{
                width: 56, height: 56, borderRadius: '50%',
                bgcolor: (th) => alpha(th.palette.primary.main, 0.08),
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <HistoryRoundedIcon sx={{ fontSize: 26, color: 'primary.main' }} />
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('proj_pick')}</Typography>
              <Typography variant="caption" color="text.disabled">{t('proj_pick_sub')}</Typography>
              {/* 一个项目都没有时，右栏直接给「新建项目」入口（左栏加号之外的第二条路） */}
              {!loading && groups.length === 0 && (
                <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={startCreate} sx={{ mt: 1 }}>
                  {t('proj_new_project')}
                </Button>
              )}
            </Stack>
          ) : (
            /* ---------- 版本详情 ---------- */
            <>
              {/* 版本标识行（项目名已在左栏高亮，这里只标版本） */}
              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontFamily: MONO_FAMILY, fontWeight: 700, fontSize: 16 }}>
                  {ver.version || '—'}
                </Typography>
                <Chip
                  size="small" variant="outlined"
                  color={ver.status === 'FAILED' ? 'error' : 'default'}
                  label={t(statusKey(ver.status))}
                />
                {ver.taskId === proj.latest?.taskId && (
                  <Chip size="small" label={t('proj_row_current')} sx={{ bgcolor: 'primary.main', color: '#fff' }} />
                )}
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }}>
                  {ver.createdAt ? fmtDateTime(ver.createdAt) : ''}
                </Typography>
              </Stack>

              <Divider sx={{ my: 2 }} />

              {/* 项目描述（可编辑，跟随选中版本） */}
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" color="primary">{t('proj_desc_t')}</Typography>
                {descDraft === null && (
                  <Tooltip title={t('proj_edit')}>
                    <IconButton size="small" onClick={() => setDescDraft(curDesc)}>
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
              </Stack>
              {descDraft !== null ? (
                <>
                  <TextField
                    size="small" fullWidth multiline minRows={2}
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value.slice(0, PROJECT_DESC_MAX))}
                    placeholder={t('proj_desc_ph')}
                    inputProps={{ maxLength: PROJECT_DESC_MAX }}
                    helperText={`${t('proj_desc_max', { n: PROJECT_DESC_MAX })}  ${descDraft.length}/${PROJECT_DESC_MAX}`}
                  />
                  <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                    <Button size="small" variant="contained" disabled={busy}
                      onClick={async () => { if (await saveDesc(descDraft)) setDescDraft(null); }}>{t('proj_save')}</Button>
                    <Button size="small" variant="outlined" disabled={busy} onClick={() => setDescDraft(null)}>{t('proj_cancel')}</Button>
                  </Stack>
                </>
              ) : (
                <Typography variant="body2" color={curDesc ? 'text.primary' : 'text.secondary'} sx={{ lineHeight: 1.8, wordBreak: 'break-word' }}>
                  {curDesc || t('proj_desc_empty')}
                </Typography>
              )}

              <Divider sx={{ my: 2 }} />

              {/* 交付物 */}
              <Typography variant="subtitle2" color="primary" sx={{ mb: 1 }}>{t('proj_deliverable')}</Typography>
              {ver.packageName ? (
                <ArtifactRow name={ver.packageName} extra={artifactActions(ver)} />
              ) : (
                <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ py: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t('proj_files_empty')}</Typography>
                  {ver.flow !== 'answer' && ACTIVE.has(ver.status) && (
                    <Button size="small" startIcon={<TimelineRoundedIcon />} onClick={() => onOpenBuild(ver.taskId)}>
                      {t('proj_open_build')}
                    </Button>
                  )}
                  {ver.flow === 'answer' && (
                    <Button size="small" variant="contained" onClick={() => onOpenQa(ver)}>{t('qa_enter')}</Button>
                  )}
                </Stack>
              )}

              <Divider sx={{ my: 2, borderStyle: 'dashed' }} />

              {/* 版本评论 */}
              <VersionComments
                comments={ver.comments || []}
                user={user}
                busy={busy}
                draft={cmDraft}
                onDraftChange={setCmDraft}
                onSend={() => addComment(ver.taskId, cmDraft.trim())}
                onDelete={(id) => delComment(ver.taskId, id)}
              />
            </>
          )}
        </Paper>
      </Box>

      {/* 继续迭代：撰写 / 上传本轮修改需求（中栏加号触发，作用于选中版本） */}
      <Dialog open={iterOpen} onClose={() => setIterOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{t(isResult ? 'task_round_title' : 'proj_iterate_title')}</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2, py: 0.5 }}>
            {ver?.packageName ? t('proj_iterate_inherit') : t('proj_iterate_inherit_unknown')}
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t(isResult ? 'task_round_desc' : 'proj_iterate_desc')}
          </Typography>
          <TextField
            value={iterText}
            onChange={(e) => setIterText(e.target.value)}
            placeholder={t(isResult ? 'task_round_ph' : 'proj_iterate_ph')}
            fullWidth multiline minRows={5} autoFocus
          />
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
            <Button component="label" size="small" variant="outlined" startIcon={<UploadFileRoundedIcon />} disabled={docBusy}>
              {docBusy ? t('proj_upload_parsing') : t('proj_upload')}
              <input
                type="file" hidden
                accept=".md,.markdown,.txt,.doc,.docx,.pdf,.xls,.xlsx,.csv"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickDoc(f); }}
              />
            </Button>
            {docBusy && <CircularProgress size={16} />}
            {docInfo && (
              <Typography variant="caption" color="text.secondary">
                {t('proj_upload_ok', { name: docInfo.name, n: docInfo.chars })}
              </Typography>
            )}
          </Stack>
          {!docInfo && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {t('proj_upload_hint')}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setIterOpen(false)}>{t('proj_cancel')}</Button>
          <Button variant="contained" onClick={startIterate} disabled={!iterText.trim() || docBusy}>
            {t(isResult ? 'task_round_start' : 'proj_start_iterate')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除项目确认：物理删除风险提示（会话/PRD/构建记录/交付文件一并删除，不可恢复） */}
      <Dialog open={!!delTarget} onClose={() => { if (!deleting) setDelTarget(null); }} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {t('proj_delete_title', { name: delTarget?.name || '' })}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>
            {t('proj_delete_risk')}
          </Typography>
          {/* 防误操作：手动输入项目名称，完全一致才能确认删除 */}
          <TextField
            size="small" fullWidth sx={{ mt: 2 }}
            label={t('proj_delete_input')}
            placeholder={t('proj_delete_input_ph', { name: delTarget?.name || '' })}
            value={delName}
            onChange={(e) => setDelName(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setDelTarget(null)} disabled={deleting}>{t('proj_cancel')}</Button>
          <Button onClick={doDelete} color="error" variant="contained"
            disabled={deleting || delName.trim() !== (delTarget?.name || '')}
            startIcon={deleting ? <CircularProgress size={16} color="inherit" /> : null}>
            {t('proj_delete_confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
