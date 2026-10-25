/**
 * pickai.work · 首页 · 项目管理中心（风格2 · 三栏）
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
 *
 * 2026-10-08：补齐「项目置顶 + 容量占用 + 删除单个版本」三件事 ——
 *   ① 左栏项目行 hover 出图钉切换置顶（置顶项排最前、图钉常显）；行副标题显示**项目总占用**（各版本之和）；
 *   ② 中栏版本行显示**该版本占用**（交付 zip + 源码目录；口径与头像菜单「空间使用」一致，服务端算好下发）；
 *   ③ 中栏版本行 hover 出删除 → 二次确认弹窗 → 删该版本（走 DELETE /api/my/tasks/:taskId）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress, Alert, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import { statusKey, statusColor, ACTIVE } from '@shared/constants/taskStatus';
import { CARD_SX, CARD_SHADOW } from '@shared/theme/styles';
import { MONO_FAMILY } from '@shared/theme';
import ArtifactRow from '../components/ArtifactRow';
import VersionComments from '../components/VersionComments';
import QaPanel from '../components/QaPanel';
import WorkflowCards from '../components/WorkflowCards';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, PROJECT_DESC_MAX } from '../components/ui';
import ConfirmDialog from '@shared/components/ConfirmDialog';
import { fmtDateTime, fmtMsgTime, fmtSize } from '@shared/utils/format';

/** 构建进行中的状态：这些版本不允许被删除（须先停止，服务端同样拦截） */
const BUSY_STATES = new Set(['BUILDING', 'TESTING', 'PACKAGING']);

/** 三栏分隔线统一色（2026-10-12）：横线（列表行）/竖线（拖拽手柄）共用。
 *  浅色下比主题默认 divider（rgba(0,0,0,0.12)）再浅一档，避免线条过重压过内容；
 *  暗色下 divider 本身是浅色低透明（起发光线作用）→ 沿用。 */
const SEP_LINE = (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'rgba(0,0,0,0.08)');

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
  // 行间横线：2026-10-12 用户要求去掉看效果（保留 hover / 选中背景区分行）。
  // 要恢复的话把下面两行解注即可（颜色统一走 SEP_LINE）：
  // borderBottom: '1px solid',
  // borderBottomColor: SEP_LINE,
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
// 2026-10-12：三栏已无缝合并为一个整体（gap 0 + 相邻边圆角打通），浮起阴影统一挂容器 sx，
// 本常量暂不引用（保留备「单卡片浮起」场景）：
// const RAISED_SX = {
//   boxShadow: CARD_SHADOW,
//   borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),
// };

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
  // 默认进入即为新建态（2026-10-12 用户定盘）：打开首页直接看到「新建项目」卡片列表；
  // 点左栏任一项目即退出新建态（pickProject 内 setCreating(false)），取消按钮同样可退出。
  const [creating, setCreating] = useState(true);
  // ---- 描述编辑 ----
  const [descDraft, setDescDraft] = useState(null); // null = 非编辑态
  // ---- 版本评论 ----
  const [cmDraft, setCmDraft] = useState('');
  // ---- 删除项目 ----
  const [delTarget, setDelTarget] = useState(null); // 待确认删除的项目分组
  const [deleting, setDeleting] = useState(false);
  // ---- 删除单个版本 ----
  const [delVerTarget, setDelVerTarget] = useState(null); // 待确认删除的版本
  const [delVerBusy, setDelVerBusy] = useState(false);
  // ---- 置顶项目（项目名集合；作用于整个项目，全部版本一起置顶）----
  const [pinned, setPinned] = useState(() => new Set());
  // ---- 失败重试（重新发起：用原始需求重跑，非继续迭代）----
  const [retrying, setRetrying] = useState(false);
  // ---- 仓库版本线（2026-10-25 仓库化）：一项目 = 一仓库，多版本 = 多 tag ----
  const [repoInfo, setRepoInfo] = useState(null); // { projectId, projectName, versions:[{tag,commit,message,diff}] }
  const [repoLoading, setRepoLoading] = useState(false);

  // 版本/状态数据（可重入：点版本或点项目时重拉，保证看到最新状态）
  const loadTasks = () => {
    api.myTasks()
      .then((d) => { setTasks(d.tasks || []); setPinned(new Set(d.pinnedProjects || [])); })
      .catch((e) => { setTasks([]); setError(e?.message || String(e)); });
  };
  useEffect(() => {
    loadTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 有版本在构建中（含刚点完「重试」）→ 每 3s 轮询一次状态；构建结束自动停
  const anyBusy = useMemo(() => (tasks || []).some((v) => BUSY_STATES.has(v.status)), [tasks]);
  useEffect(() => {
    if (!anyBusy) return undefined;
    const timer = setInterval(() => loadTasks(), 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyBusy]);

  useEffect(() => {
    let alive = true;
    api.meta().then((d) => { if (alive) setMeta(d); }).catch(() => { /* 工作流列表取不到时新建表单只显示名称/描述 */ });
    // 中台改了工作流 → 自动重拉卡片（无需手动刷新）
    const onEvt = () => { api.meta().then((d) => setMeta(d)).catch(() => { /* 静默 */ }); };
    window.addEventListener('jai:workflows', onEvt);
    // 兜底（不依赖 SSE）：页面重新可见/窗口聚焦时重拉
    const onVis = () => { if (!document.hidden) { api.meta().then((d) => setMeta(d)).catch(() => { /* 静默 */ }); } };
    window.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      alive = false;
      window.removeEventListener('jai:workflows', onEvt);
      window.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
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
        // 项目总占用 = 各版本占用之和（版本占用由服务端算好：交付 zip + 源码目录，共享 workdir 已去重）
        const totalBytes = versions.reduce((s, v) => s + (Number(v.sizeBytes) || 0), 0);
        return { ...g, versions, latest: versions[0], totalBytes, busy: versions.some((v) => BUSY_STATES.has(v.status)) };
      })
      // 置顶项目恒排最前；同组内仍按「最近活动」倒序
      .sort((a, b) => {
        const pa = pinned.has(a.name) ? 1 : 0;
        const pb = pinned.has(b.name) ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return new Date(b.latest?.createdAt || 0) - new Date(a.latest?.createdAt || 0);
      });
  }, [tasks, pinned]);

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

  // ---- 仓库版本线（2026-10-25 仓库化）----
  // 选中版本所属项目的全部 tag（版本号 / commit / 与上一版的差异文件）。
  // 切版本或构建完成时重拉 —— 仓库是跨版本共享的，同项目各版本的版本线是一样的。
  const loadRepo = useCallback((taskId) => {
    if (!taskId) return;
    setRepoLoading(true);
    api.buildRepo(taskId)
      .then((d) => setRepoInfo(d))
      .catch(() => setRepoInfo(null)) // 仓库不可用（老任务 / 未入库）时静默隐藏该区块
      .finally(() => setRepoLoading(false));
  }, []);
  useEffect(() => {
    loadRepo(ver?.taskId);
  }, [loadRepo, ver?.taskId, ver?.status]);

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
    loadTasks(); // 点版本即刷新一次：状态/名称/交付物都是最新的
    if (taskId === selTaskId) return;
    setSelTaskId(taskId);
    setDescDraft(null);
    setCmDraft('');
  };
  /** 点「新建项目」：右栏切换为工作流卡片列表（点哪张卡片由用户决定） */
  const startCreate = () => { setCreating(true); setError(null); };
  const cancelCreate = () => { setCreating(false); setError(null); };

  // ---- 置顶 / 取消置顶（乐观更新：先改本地，失败再回滚重拉）----
  const togglePin = async (name, next) => {
    setError(null);
    setPinned((prev) => {
      const s = new Set(prev);
      if (next) s.add(name); else s.delete(name);
      return s;
    });
    try {
      const r = await api.pinProject(name, next);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setPinned(new Set(r.pinnedProjects || []));
    } catch (e) {
      setError(e?.message || String(e));
      // 回滚：以后端为准重拉（失败时保留乐观态，避免界面抖动）
      try { const d = await api.myTasks(); setTasks(d.tasks || []); setPinned(new Set(d.pinnedProjects || [])); } catch { /* 静默 */ }
    }
  };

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
      setPinned((prev) => { const s = new Set(prev); s.delete(delTarget.name); return s; }); // 项目没了，置顶一并清掉
      setDelTarget(null);
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setDeleting(false);
    }
  };

  // ---- 删除单个版本（物理删除该版本；服务端已做归属校验与运行态拦截）----
  const doDeleteVersion = async () => {
    if (!delVerTarget) return;
    setDelVerBusy(true);
    setError(null);
    try {
      const r = await api.deleteProject(delVerTarget.taskId);
      if (!r.ok) throw new Error(r.error || t('proj_delete_fail'));
      // 重拉：版本列表、项目总占用、置顶列表都可能变化（删掉最后一个版本时整个项目消失）
      const d = await api.myTasks();
      setTasks(d.tasks || []);
      setPinned(new Set(d.pinnedProjects || []));
      setDelVerTarget(null);
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setDelVerBusy(false);
    }
  };

  // ---- 失败任务重试（**重新发起**：**同一个任务就地重跑**，不是「继续迭代」）----
  // 重试沿用同 taskId / 同版本号（不新增版本），原失败态被复位；成功后重拉列表让状态变回「构建中」。
  const doRetry = async (task) => {
    if (!task || retrying) return;
    setRetrying(true); setError(null);
    try {
      const r = await api.retryTask(task.taskId);
      if (!r.ok) throw new Error(r.error || t('proj_retry'));
      const d = await api.myTasks();
      setTasks(d.tasks || []);
      setPinned(new Set(d.pinnedProjects || []));
      setSelProject(task.projectName);              // 留在原项目
      setSelTaskId(r.taskId || task.taskId);        // 仍是同一个任务（版本不变）
      setDescDraft(null); setCmDraft('');
    } catch (e) { setError(e?.message || String(e)); }
    finally { setRetrying(false); }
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
  // 新一轮需求附件：与「上传修改说明」区分 —— 独立成列表（最多 ATTACH_MAX 个），
  // 解析出的文本**不并入需求输入框**，只作本轮参考资料随会话携带（服务端 doc_text 单通道）。
  const ATTACH_MAX = 8;
  const [attachDocs, setAttachDocs] = useState([]); // 每项 { name, chars, text, truncated }
  const [attachBusy, setAttachBusy] = useState(false);
  const [openAttach, setOpenAttach] = useState(-1); // 展开预览的附件下标（同时只展开一份）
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
    setIterText(''); setDocInfo(null); setAttachDocs([]); setOpenAttach(-1); setError(null); setIterOpen(true);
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
  // 单个文件 → base64（Promise 包装，便于按顺序逐个解析）
  const readBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error(t('proj_upload_fail')));
    reader.readAsDataURL(file);
  });
  // 选择新一轮需求附件（可多选）：**逐个**串行解析（避免一次打爆后端），
  // 超出 ATTACH_MAX 的部分丢弃并提示；单个失败只跳过该文件，已成功的保留。
  const pickAttachDocs = async (fileList) => {
    const picked = Array.from(fileList || []).filter(Boolean);
    if (!picked.length || attachBusy) return;
    setError(null);
    const room = ATTACH_MAX - attachDocs.length;
    if (room <= 0) { setError(t('w_doc_max', { n: ATTACH_MAX })); return; }
    const take = picked.slice(0, room);
    if (picked.length > room) setError(t('w_doc_max', { n: ATTACH_MAX }));
    setAttachBusy(true);
    const added = [];
    for (const f of take) {
      try {
        const b64 = await readBase64(f);
        const r = await api.parseDoc(f.name, b64);
        if (!r.ok) throw new Error(r.error || t('w_doc_parse_fail'));
        added.push({ name: f.name, chars: r.chars, text: r.text, truncated: r.truncated });
      } catch (e) {
        setError(`${f.name}：${e.message}`);
      }
    }
    if (added.length) setAttachDocs((prev) => [...prev, ...added]);
    setAttachBusy(false);
  };
  const removeAttach = (idx) => {
    setAttachDocs((prev) => prev.filter((_, i) => i !== idx));
    setOpenAttach(-1);
  };
  const startIterate = () => {
    // 单次任务型：必须提交文件（这一轮就是拿新文件重跑一遍处理）
    if (isResult && !attachDocs.length) { setError(t('task_round_need_file')); return; }
    const text = isResult ? '' : iterText.trim();
    // 修改说明与附件**任一非空**即可开工（附件本身也是本轮需求的输入）
    if (!text && !attachDocs.length) { setError(t('proj_iterate_need_input')); return; }
    setIterOpen(false);
    // 附件单独成段（=== 附件 N：名字 ===），与「修改说明」文本分开标注，一起随会话交给 AI
    const attachText = attachDocs.length
      ? attachDocs.map((d, i) => `=== 附件 ${i + 1}：${d.name} ===\n${d.text}`).join('\n\n')
      : '';
    onIterate(ver, text, attachText);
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

  // ---- 三栏可拖拽调宽（2026-10-12）----
  // 左栏 w1 / 中栏 w2 受控；右栏 flex:1 自动补偿 → 拖任一手柄时相邻栏联动、总宽不变。宽度持久化。
  const isMd = useMediaQuery((th) => th.breakpoints.up('md'));
  // v2（2026-10-12）：默认比例改为 左 330 / 中 195 / 右自适应（用户定盘）——key 加版本号，
  // 让新默认对所有人生效一次（旧 key 存过的拖拽宽度不再沿用；之后拖拽照常记忆）。
  const COLS_KEY = 'jai_proj_cols_v2';
  const W1_DEF = 330, W2_DEF = 195;
  const [w1, setW1] = useState(() => { try { const v = JSON.parse(localStorage.getItem(COLS_KEY) || '{}'); return Number(v.w1) || W1_DEF; } catch { return W1_DEF; } });
  const [w2, setW2] = useState(() => { try { const v = JSON.parse(localStorage.getItem(COLS_KEY) || '{}'); return Number(v.w2) || W2_DEF; } catch { return W2_DEF; } });
  useEffect(() => {
    try { localStorage.setItem(COLS_KEY, JSON.stringify({ w1, w2 })); } catch { /* 隐私模式：静默 */ }
  }, [w1, w2]);
  const W1_MIN = 180, W1_MAX = 460, W2_MIN = 160, W2_MAX = 380;
  const dragRef = useRef(null);
  /** which: 1 = 左|中 手柄（改左栏宽），2 = 中|右 手柄（改中栏宽） */
  const startDrag = (which) => (e) => {
    if (!isMd) return;
    e.preventDefault();
    dragRef.current = { which, startX: e.clientX, startW: which === 1 ? w1 : w2 };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const move = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.startX;
      if (d.which === 1) setW1(Math.max(W1_MIN, Math.min(W1_MAX, d.startW + dx)));
      else setW2(Math.max(W2_MIN, Math.min(W2_MAX, d.startW + dx)));
    };
    const up = () => {
      dragRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };
  /** 1px 分隔线 + 9px 命中区；只在桌面端显示（移动端三栏纵向堆叠，无需拖拽） */
  const ColResizer = ({ onStart }) => (
    <Box
      onMouseDown={onStart}
      sx={{
        display: { xs: 'none', md: 'block' },
        position: 'relative', width: '1px', flexShrink: 0, cursor: 'col-resize',
        bgcolor: SEP_LINE, transition: 'background-color 0.15s ease',
        '&::after': { content: '""', position: 'absolute', top: 0, bottom: 0, left: -4, right: -4 },
        '&:hover, &:active': { bgcolor: 'primary.main' },
      }}
    />
  );

  const panelH = { xs: 'auto', md: 'calc(100vh - 150px)' };
  const loading = tasks === null;
  // 问答型版本：右栏整体换成对话面板（点版本即见对话，不用再跳问答页）
  const isQa = !creating && ver?.flow === 'answer';

  return (
    <Box sx={{ maxWidth: 1280, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 三栏无缝整体：桌面端 gap 0 + 相邻边圆角打通，浮起阴影统一挂在本容器；移动端恢复各自卡片（gap 2） */}
      <Box sx={{
        display: 'flex', gap: { xs: 2, md: 0 }, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' },
        borderRadius: '16px', boxShadow: { xs: 'none', md: CARD_SHADOW },
      }}>
        {/* ================= 左栏 · 我的项目 ================= */}
        <Paper
          elevation={0}
          sx={{
            ...CARD_SX, bgcolor: barBg(barP), flexShrink: 0,
            boxShadow: { xs: CARD_SHADOW, md: 'none' }, // 桌面端浮起由容器统一承担
            width: { xs: '100%', md: w1 }, // 可拖拽：见 startDrag(1)
            borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),
            borderTopRightRadius: { xs: '16px', md: 0 }, borderBottomRightRadius: { xs: '16px', md: 0 },
            borderRight: { md: 'none' }, // 与中栏无缝相接（分隔线由手柄承担）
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
              <PageLoading size={20} py={4} />
            ) : shown.length === 0 ? (
              <Box sx={{ px: 2, py: 3 }}>
                <Typography variant="body2" color="text.secondary">
                  {q.trim() ? t('proj_search_empty') : t('wt_projects_empty')}
                </Typography>
              </Box>
            ) : shown.map((g) => {
              const on = !creating && g.name === proj?.name;
              const isPinned = pinned.has(g.name);
              return (
                <Box
                  key={g.name}
                  onClick={() => pickProject(g.name)}
                  sx={{
                    ...ROW_SX,
                    background: on ? selBg(barP) : 'transparent',
                    borderLeftColor: on ? 'primary.main' : 'transparent',
                    '&:hover': on ? {} : { bgcolor: 'action.hover' },
                    '&:hover .pin-btn': { opacity: 1 }, // 未置顶的图钉：hover 该行才浮出
                    '&:hover .proj-del': { opacity: 1 }, // 删除按钮：hover 该行才浮出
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
                    {/* 项目名过长时单行省略；鼠标悬停浮窗显示完整名称（无条件挂，任何项目都能看全名） */}
                    <Tooltip
                      title={g.name || ''}
                      enterDelay={300}
                      slotProps={{ tooltip: { sx: { maxWidth: 360, fontSize: 12.5, lineHeight: 1.6, wordBreak: 'break-word' } } }}
                    >
                      <Typography variant="body2" noWrap sx={{ fontWeight: on ? 700 : 500 }}>
                        {g.name}
                      </Typography>
                    </Tooltip>
                    {/* 副标题：「最近活动 + 容量」**统一左对齐**（时间与容量相邻，不做两端对齐）——
                        时间固定可见（flexShrink:0），极窄时先省略容量；容量不带「占用」二字，纯数字更省宽度 */}
                    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 0.25 }}>
                      <Typography variant="caption" color="text.disabled" noWrap sx={{ flexShrink: 0 }}>
                        {g.latest?.createdAt ? fmtMsgTime(g.latest.createdAt) : ''}
                      </Typography>
                      <Typography variant="caption" color="text.disabled" noWrap sx={{ minWidth: 0 }}>
                        {fmtSize(g.totalBytes)}
                      </Typography>
                    </Stack>
                  </Box>
                  {/* 删除项目：hover 浮出（键盘聚焦时也显示）；构建进行中的不给入口（须先停止） */}
                  {!g.busy && (
                    <Tooltip title={t('proj_delete')}>
                      <IconButton
                        className="proj-del"
                        size="small"
                        aria-label={t('proj_delete')}
                        onClick={(e) => { e.stopPropagation(); setDelName(''); setDelTarget(g); }}
                        sx={{
                          alignSelf: 'center', flexShrink: 0,
                          opacity: 0, transition: 'opacity 0.15s ease',
                          color: 'text.disabled',
                          '&:hover': { color: 'error.main', bgcolor: 'action.hover' },
                          '&:focus-visible': { opacity: 1 },
                        }}
                      >
                        <DeleteOutlineRoundedIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                  )}
                  {/* 置顶：已置顶常显（品牌橙、图钉竖直）；未置顶 hover 才浮出（斜置 = 未固定）
                      位置在删除右侧（2026-10-11 与删除对换，用户定盘） */}
                  <Tooltip title={isPinned ? t('proj_unpin') : t('proj_pin')}>
                    <IconButton
                      className="pin-btn"
                      size="small"
                      aria-label={isPinned ? t('proj_unpin') : t('proj_pin')}
                      onClick={(e) => { e.stopPropagation(); togglePin(g.name, !isPinned); }}
                      sx={{
                        alignSelf: 'center', flexShrink: 0,
                        opacity: isPinned ? 1 : 0, transition: 'opacity 0.15s ease',
                        color: isPinned ? 'primary.main' : 'text.disabled',
                        '&:hover': { bgcolor: 'action.hover' },
                      }}
                    >
                      <PushPinOutlinedIcon sx={{ fontSize: 16, transform: isPinned ? 'none' : 'rotate(45deg)' }} />
                    </IconButton>
                  </Tooltip>
                </Box>
              );
            })}
          </Box>
        </Paper>

        <ColResizer onStart={startDrag(1)} />

        {/* ================= 中栏 · 版本（新建态收起）================= */}
        {!creating && (
          <Paper
            elevation={0}
            sx={{
              ...CARD_SX, bgcolor: barBg(versP), flexShrink: 0,
              boxShadow: { xs: CARD_SHADOW, md: 'none' },
              width: { xs: '100%', md: w2 }, // 可拖拽：见 startDrag(2)
              borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),
              borderRadius: { xs: '16px', md: 0 },
              borderLeft: { md: 'none' }, borderRight: { md: 'none' },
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
                <PageLoading size={20} py={4} />
              ) : !proj || proj.versions.length === 0 ? (
                <Box sx={{ px: 2, py: 3 }}>
                  <Typography variant="body2" color="text.secondary">{t('proj_no_ver')}</Typography>
                </Box>
              ) : proj.versions.map((h) => {
                const on = h.taskId === ver?.taskId;
                const busyVer = BUSY_STATES.has(h.status);
                return (
                  <Box
                    key={h.taskId}
                    onClick={() => pickVersion(h.taskId)}
                    sx={{
                      ...ROW_SX,
                      background: on ? selBg(versP) : 'transparent',
                      borderLeftColor: on ? 'primary.main' : 'transparent',
                      '&:hover': on ? {} : { bgcolor: 'action.hover' },
                      '&:hover .ver-del': { opacity: 1 }, // 删除按钮：hover 该行才浮出
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      {/* 第一行：版本号 + 版本状态（灰色椭圆标签，不随状态变色，与右栏状态 Chip 区分） */}
                      <Stack direction="row" alignItems="center" spacing={0.75} sx={{ minWidth: 0 }}>
                        <Typography variant="body2" noWrap sx={{ fontFamily: MONO_FAMILY, fontWeight: on ? 700 : 400, minWidth: 0 }}>
                          {h.version || '—'}
                        </Typography>
                        <Box component="span" sx={{
                          flexShrink: 0, px: 0.75, py: '1px', borderRadius: '999px',
                          bgcolor: 'action.hover', color: 'text.secondary',
                          fontSize: 11, lineHeight: 1.6, whiteSpace: 'nowrap',
                        }}>
                          {t(statusKey(h.status))}
                        </Box>
                      </Stack>
                      {/* 第二行：时间 + 容量 —— **统一左对齐**（相邻排列，与项目行同款；不做两端对齐） */}
                      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 0.25 }}>
                        <Typography variant="caption" color="text.disabled" noWrap sx={{ flexShrink: 0 }}>
                          {h.createdAt ? fmtMsgTime(h.createdAt) : ''}
                        </Typography>
                        {/* 该版本容量（交付 zip + 源码目录；口径与头像菜单「空间使用」一致） */}
                        <Tooltip title={t('proj_used', { size: fmtSize(h.sizeBytes || 0) })}>
                          <Typography variant="caption" color="text.disabled" noWrap sx={{ minWidth: 0 }}>
                            {fmtSize(h.sizeBytes || 0)}
                          </Typography>
                        </Tooltip>
                      </Stack>
                    </Box>
                    {/* 删除该版本：hover 浮出（构建进行中的版本不给入口，须先停止） */}
                    {!busyVer && (
                      <Tooltip title={t('proj_ver_delete')}>
                        <IconButton
                          className="ver-del"
                          size="small"
                          aria-label={t('proj_ver_delete')}
                          onClick={(e) => { e.stopPropagation(); setDelVerTarget(h); }}
                          sx={{
                            alignSelf: 'center', flexShrink: 0,
                            opacity: 0, transition: 'opacity 0.15s ease',
                            color: 'text.disabled',
                            '&:hover': { color: 'error.main', bgcolor: 'action.hover' },
                          }}
                        >
                          <DeleteOutlineRoundedIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Box>
                );
              })}
            </Box>
          </Paper>
        )}

        {!creating && <ColResizer onStart={startDrag(2)} />}

        {/* ================= 右栏 · 版本详情 / 新建表单 ================= */}
        <Paper
          elevation={0}
          sx={{
            ...CARD_SX, flex: 1, minWidth: 0,
            boxShadow: { xs: CARD_SHADOW, md: 'none' },
            borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),
            borderTopLeftRadius: { xs: '16px', md: 0 }, borderBottomLeftRadius: { xs: '16px', md: 0 },
            borderLeft: { md: 'none' },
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
                <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('proj_new_project')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                  {t('w_s1_desc')}
                </Typography>

                {newTypes.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">{t('proj_f_type_empty')}</Typography>
                ) : (
                  <WorkflowCards types={newTypes} onPick={onPickType} onBack={cancelCreate} />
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
              bare // 首页右栏已是卡片：不再自带外框与分隔线（去掉上下两处线框）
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
              {/* 版本标识行：项目名 + 版本号 —— 左栏项目名只在选中态高亮，右栏补上项目名，
                  避免「这是哪个项目的版本」要靠回溯左栏 */}
              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontWeight: 700, fontSize: 16 }}>{proj.name}</Typography>
                <Typography sx={{ fontFamily: MONO_FAMILY, fontWeight: 700, fontSize: 16 }}>
                  {ver.version || '—'}
                </Typography>
                <Chip
                  size="small" variant="filled"
                  color={statusColor(ver.status)}
                  label={t(statusKey(ver.status))}
                />
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }}>
                  {ver.createdAt ? fmtDateTime(ver.createdAt) : ''}
                </Typography>
              </Stack>

              {/* 失败原因 + 重试（2026-10-10 展示原因；2026-10-11 加重试入口）：
                  状态为 FAILED 时展示失败原因（错误码 + 可读详情）并提供「重试」——
                  **重试 = 重新发起**（用原始需求重跑），不是「继续迭代」。 */}
              {ver.status === 'FAILED' && (
                <Alert severity="error" sx={{ mt: 1.5, alignItems: 'flex-start' }}>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 700, mb: 0.25 }}>{t('proj_fail_title')}</Typography>
                  {ver.errorCode && (
                    <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mb: 0.25 }}>
                      {t('proj_fail_code', { code: ver.errorCode })}
                    </Typography>
                  )}
                  <Typography variant="body2" sx={{ lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {ver.error || t('proj_fail_unknown')}
                  </Typography>
                  <Button
                    size="small" color="error" variant="contained" disabled={retrying}
                    startIcon={retrying ? <CircularProgress size={14} color="inherit" /> : <ReplayRoundedIcon />}
                    onClick={() => doRetry(ver)}
                    sx={{ mt: 1.25, boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
                  >
                    {t('proj_retry')}
                  </Button>
                </Alert>
              )}

              <Divider sx={{ my: 2 }} />

              {/* 仓库版本线（2026-10-25 仓库化）：一项目 = 一仓库，多版本 = 多 tag。
                  展示每个版本相对上一版改了哪些文件 —— 这是「真增量」的可视化证据。 */}
              {(repoLoading || (repoInfo?.versions || []).length > 0) && (
                <Box sx={{ mb: 2 }}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                    <AccountTreeRoundedIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
                    <Typography variant="subtitle2" color="primary">{t('proj_repo_title')}</Typography>
                    <Box sx={{ flex: 1 }} />
                    {repoInfo?.versions?.length > 0 && (
                      <Typography variant="caption" color="text.disabled">
                        {t('proj_repo_count', { n: repoInfo.versions.length })}
                      </Typography>
                    )}
                  </Stack>
                  {repoLoading && !repoInfo ? (
                    <Typography variant="caption" color="text.disabled">{t('proj_repo_loading')}</Typography>
                  ) : (
                    <Stack spacing={0.75}>
                      {[...(repoInfo?.versions || [])].reverse().map((v) => {
                        const isCur = v.tag === ver?.version;
                        const d = v.diff || { added: [], modified: [], removed: [], changed: 0 };
                        const files = [
                          ...d.modified.map((f) => ({ f, kind: 'M' })),
                          ...d.added.map((f) => ({ f, kind: 'A' })),
                          ...d.removed.map((f) => ({ f, kind: 'D' })),
                        ];
                        return (
                          <Box
                            key={v.tag}
                            sx={{
                              p: 1.25,
                              borderRadius: '8px',
                              border: '1px solid',
                              borderColor: isCur ? 'primary.main' : 'divider',
                              bgcolor: isCur ? (th) => alpha(th.palette.primary.main, 0.05) : 'transparent',
                            }}
                          >
                            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: files.length ? 0.75 : 0 }}>
                              <Typography variant="body2" sx={{ fontFamily: MONO_FAMILY, fontWeight: isCur ? 700 : 400 }}>
                                {v.tag}
                              </Typography>
                              {v.commit && (
                                <Tooltip title={t('proj_repo_commit')}>
                                  <Typography variant="caption" color="text.disabled" sx={{ fontFamily: MONO_FAMILY }}>
                                    {String(v.commit).slice(0, 8)}
                                  </Typography>
                                </Tooltip>
                              )}
                              {isCur && (
                                <Chip size="small" label={t('proj_repo_current')} sx={{ height: 18, fontSize: 11 }} />
                              )}
                              <Box sx={{ flex: 1 }} />
                              {d.changed > 0 ? (
                                <Typography variant="caption" color="text.disabled">
                                  {t('proj_repo_changed', { n: d.changed })}
                                </Typography>
                              ) : (
                                <Typography variant="caption" color="text.disabled">{t('proj_repo_first')}</Typography>
                              )}
                            </Stack>
                            {files.length > 0 && (
                              <Stack spacing={0.25}>
                                {files.slice(0, 6).map(({ f, kind }) => (
                                  <Stack key={`${kind}:${f}`} direction="row" alignItems="center" spacing={0.75}>
                                    <Typography
                                      variant="caption"
                                      sx={{
                                        fontFamily: MONO_FAMILY, fontWeight: 700, width: 10,
                                        color: kind === 'A' ? 'success.main' : (kind === 'D' ? 'error.main' : 'warning.main'),
                                      }}
                                    >
                                      {kind}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary" noWrap sx={{ fontFamily: MONO_FAMILY }}>
                                      {f.replace(/^src\/pages\//, '')}
                                    </Typography>
                                  </Stack>
                                ))}
                                {files.length > 6 && (
                                  <Typography variant="caption" color="text.disabled">
                                    {t('proj_repo_more', { n: files.length - 6 })}
                                  </Typography>
                                )}
                              </Stack>
                            )}
                          </Box>
                        );
                      })}
                    </Stack>
                  )}
                </Box>
              )}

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
                    <Button size="small" variant="text" disabled={busy} onClick={() => setDescDraft(null)}>{t('proj_cancel')}</Button>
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
          {/* 单次任务型：这一轮只需提交新文件，不写需求（按新文件重新走一遍处理） */}
          {!isResult && (
            <TextField
              value={iterText}
              onChange={(e) => setIterText(e.target.value)}
              placeholder={t('proj_iterate_ph')}
              fullWidth multiline minRows={5} autoFocus
            />
          )}
          {!isResult && (
          <>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
            <Button component="label" size="small" variant="contained" startIcon={<UploadFileRoundedIcon />} disabled={docBusy}>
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
          </>
          )}

          {/* 新一轮需求附件：与「上传修改说明」区分 —— 独立成列表（最多 ATTACH_MAX 个，可预览/移除），
              解析出的内容只作本轮参考资料随会话携带，**不并入上面的需求输入框**。 */}
          <Divider sx={{ my: 2 }} />
          <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {t(isResult ? 'task_round_files' : 'proj_attach_title')}
            </Typography>
            {attachDocs.length > 0 && (
              <Typography variant="caption" color="text.disabled">
                {t('w_doc_count', { n: attachDocs.length, max: ATTACH_MAX })}
              </Typography>
            )}
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Button
              component="label" size="small" variant="contained" startIcon={<UploadFileRoundedIcon />}
              disabled={attachBusy || attachDocs.length >= ATTACH_MAX}
            >
              {attachBusy ? t('proj_upload_parsing') : t('proj_attach_btn')}
              <input
                type="file" hidden multiple
                accept=".md,.markdown,.txt,.doc,.docx,.pdf,.xls,.xlsx,.csv"
                onChange={(e) => { pickAttachDocs(e.target.files); e.target.value = ''; }}
              />
            </Button>
            {attachBusy && <CircularProgress size={16} />}
            <Typography variant="caption" color="text.secondary">
              {t('proj_attach_hint', { n: ATTACH_MAX })}
            </Typography>
          </Stack>
          {/* 已上传附件列表：一行一份，可展开预览 / 移除 */}
          {attachDocs.map((d, i) => (
            <Box key={`${d.name}-${i}`} sx={{ mt: 1, p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <DescriptionOutlinedIcon fontSize="small" color="primary" />
                <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                  {d.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                  {t('w_doc_chars', { chars: d.chars })}{d.truncated ? t('w_doc_truncated') : ''}
                </Typography>
                <Tooltip title={t('w_doc_preview')}>
                  <IconButton size="small" onClick={() => setOpenAttach(openAttach === i ? -1 : i)}>
                    <ExpandMoreRoundedIcon
                      fontSize="small"
                      sx={{ transform: openAttach === i ? 'rotate(180deg)' : 'none', transition: '0.2s' }}
                    />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('w_doc_remove')}>
                  <IconButton size="small" onClick={() => removeAttach(i)}>
                    <CloseRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Box>
              {openAttach === i && (
                <Paper variant="outlined" sx={{ mt: 1, p: 1.25, maxHeight: 140, overflow: 'auto', bgcolor: 'background.default' }}>
                  <Typography variant="caption" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary' }}>
                    {d.text.slice(0, 800)}
                  </Typography>
                </Paper>
              )}
            </Box>
          ))}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setIterOpen(false)}>{t('proj_cancel')}</Button>
          <Button variant="contained" onClick={startIterate}
            disabled={(isResult ? !attachDocs.length : (!iterText.trim() && !attachDocs.length)) || docBusy || attachBusy}>
            {t(isResult ? 'task_round_start' : 'proj_start_iterate')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除项目确认：物理删除风险提示（2026-10-25 收编为公共 ConfirmDialog：
          requireText 输入名称防误操作 / busy 删除中禁交互） */}
      <ConfirmDialog
        open={!!delTarget}
        onClose={() => { if (!deleting) setDelTarget(null); }}
        title={t('proj_delete_title', { name: delTarget?.name || '' })}
        message={t('proj_delete_risk')}
        danger
        busy={deleting}
        confirmLabel={t('proj_delete_confirm')}
        cancelLabel={t('proj_cancel')}
        requireText={delTarget?.name || ''}
        requireLabel={t('proj_delete_input')}
        requirePlaceholder={t('proj_delete_input_ph', { name: delTarget?.name || '' })}
        onConfirm={doDelete}
      />

      {/* 删除单个版本确认：物理删除风险提示（2026-10-25 收编为公共 ConfirmDialog） */}
      <ConfirmDialog
        open={!!delVerTarget}
        onClose={() => { if (!delVerBusy) setDelVerTarget(null); }}
        title={t('proj_ver_delete_title', { version: delVerTarget?.version || '' })}
        message={t('proj_ver_delete_risk')}
        danger
        busy={delVerBusy}
        confirmLabel={t('proj_delete_confirm')}
        cancelLabel={t('proj_cancel')}
        onConfirm={doDeleteVersion}
      />
    </Box>
  );
}
