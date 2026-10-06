/**
 * JAI-work · 项目管理中心（风格2 · 三栏）
 *
 * 左栏「我的项目」：搜索 + 新建（加号）+ 项目列表（可选中）
 * 中栏「版本」    ：增加版本（加号）+ 该项目的全部版本（createdAt 倒序，可选中）
 * 右栏「版本详情」：版本标识 / 项目描述 / 交付物 / 版本评论
 * 新建态          ：中栏收起，右栏整块切换为「新建项目」表单（项目名 / 想做什么 / 选工作流）
 *
 * 选中联动：点项目 → 中栏换成该项目的版本列表 + 右栏跳该项目最新版本；点版本 → 右栏整块切换。
 * 选中键一律用**稳定主键**（项目名 / taskId），不用数组下标 —— 下标在列表重排/新增后会指错人。
 * 数据源：api.myTasks() 一次拉全，前端按 projectName 分组 —— 切项目 / 切版本**零请求**。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress, Alert,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { statusKey, ACTIVE } from '@shared/constants/taskStatus';
import { CARD_SX } from '@shared/theme/styles';
import ArtifactRow from '../components/ArtifactRow';
import VersionComments from '../components/VersionComments';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PROJECT_DESC_MAX } from '../components/ui';
import { fmtDateTime, fmtMsgTime } from '@shared/utils/format';

/** 列表行：预留 3px 透明左条 → 选中时换成品牌橙，文字不会横向跳动（与消息中心 ROW_SX 同款） */
const ROW_SX = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1.25,
  px: 1.5,
  py: 1.25,
  cursor: 'pointer',
  borderLeft: '3px solid transparent',
  borderBottom: '1px solid',
  borderBottomColor: 'divider',
  '&:last-of-type': { borderBottom: 'none' },
};

/** 栏标题行里的方形图标按钮（浅灰底，与搜索图标同款；仅颜色区分语义） */
const ICON_BTN = {
  width: 26, height: 26, borderRadius: '8px', flexShrink: 0,
  bgcolor: 'action.hover',
  border: '1px solid', borderColor: 'divider',
  '&:hover': { bgcolor: 'action.selected' },
};

/** 选中行底色（品牌橙 6%） */
const selBg = (theme) => alpha(theme.palette.primary.main, 0.06);

/** 色块里只放主次版本号（装不下三段；完整版本号在文字行） */
const shortVer = (v) => String(v || '—').replace(/^v/i, '').split('.').slice(0, 2).join('.');

const byNewest = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);

export default function ProjectPage({ row, user, onBack, onIterate, onOpenBuild, onOpenQa, onNewProject }) {
  const t = useT();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // ---- 数据（一次拉全）----
  const [tasks, setTasks] = useState(null);   // null = 加载中
  const [meta, setMeta] = useState(null);     // { appTypes, artifacts }
  // ---- 选中（稳定主键）----
  const [selProject, setSelProject] = useState(row?.projectName || null);
  const [selTaskId, setSelTaskId] = useState(row?.taskId || null);
  // ---- 左栏搜索 ----
  const [qOpen, setQOpen] = useState(false);
  const [q, setQ] = useState('');
  // ---- 新建态 ----
  const [creating, setCreating] = useState(false);
  const [fName, setFName] = useState('');
  const [fDesc, setFDesc] = useState('');
  const [fType, setFType] = useState(null);
  const [nameTaken, setNameTaken] = useState(false);
  // ---- 描述编辑 ----
  const [descDraft, setDescDraft] = useState(null); // null = 非编辑态
  // ---- 版本评论 ----
  const [cmDraft, setCmDraft] = useState('');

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
        return { ...g, versions, latest: versions[0] };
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

  // 新建表单：可用的工作流（排除「继续迭代」——它是版本栏的事，不能当新建入口）
  const newTypes = useMemo(() => (meta?.appTypes || []).filter((tp) => tp.key !== 'iterate'), [meta]);

  // 新建态下的重名校验（防抖 400ms；服务端另有权威拦截兜底）
  useEffect(() => {
    if (!creating) return undefined;
    const n = fName.trim();
    setNameTaken(false);
    if (!n || groups.some((g) => g.name === n)) {   // 本地已有同名 → 直接判定占用
      if (n) setNameTaken(true);
      return undefined;
    }
    const timer = setTimeout(() => {
      api.checkProjectName(n).then((r) => setNameTaken(!!r.taken)).catch(() => setNameTaken(false));
    }, 400);
    return () => clearTimeout(timer);
  }, [fName, creating, groups]);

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
  const startCreate = () => {
    setCreating(true);
    setFName('');
    setFDesc('');
    setFType(newTypes[0] || null);
    setNameTaken(false);
    setError(null);
  };
  const cancelCreate = () => { setCreating(false); setError(null); };
  const submitCreate = () => {
    const name = fName.trim();
    if (!name || nameTaken || !fType || !onNewProject) return;
    onNewProject({
      type: fType.key,
      typeName: fType.type_name,
      template_id: null,                       // 模板体系已废弃，服务端 null 落 'none'
      project_name: name,
      description: fDesc.trim(),
      flow: fType.flow || 'full',
      nickname: (user?.nickname || user?.username || '').trim() || t('w_default_nick'),
    });
  };

  // ---- 项目描述（跟随选中版本）----
  const curDesc = ver?.description || '';
  const saveDesc = async () => {
    if (!ver) return;
    setBusy(true); setError(null);
    try {
      const r = await api.updateTaskDescription(ver.taskId, String(descDraft ?? '').trim());
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      const next = r.description || '';
      setTasks((list) => (list || []).map((x) => (x.taskId === ver.taskId ? { ...x, description: next } : x)));
      setDescDraft(null);
    } catch (e) { setError(e?.message || String(e)); }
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

  // ---- 继续迭代弹窗（由中栏加号触发，作用于选中版本）----
  const [iterOpen, setIterOpen] = useState(false);
  const [iterText, setIterText] = useState('');
  const [docBusy, setDocBusy] = useState(false);
  const [docInfo, setDocInfo] = useState(null);
  const openIterate = () => {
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

  const panelH = { xs: 'auto', md: 'calc(100vh - 220px)' };
  const loading = tasks === null;

  return (
    <Box sx={{ maxWidth: 1280, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
        {/* ================= 左栏 · 我的项目 ================= */}
        <Paper
          elevation={0}
          sx={{
            ...CARD_SX, width: { xs: '100%', md: 236 }, flexShrink: 0,
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
            height: { xs: 'auto', md: panelH.md }, maxHeight: { xs: 420, md: 'none' }, minHeight: { md: 460 },
          }}
        >
          <Box sx={{ px: 1.5, pt: 1.5, pb: 1 }}>
            {qOpen ? (
              <TextField
                autoFocus size="small" fullWidth value={q}
                placeholder={t('proj_search_ph')}
                onChange={(e) => setQ(e.target.value)}
                onBlur={() => { if (!q.trim()) { setQOpen(false); setQ(''); } }}
              />
            ) : (
              <Stack direction="row" alignItems="center" spacing={0.5}>
                <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }} noWrap>
                  {t('home_title')}
                </Typography>
                <Tooltip title={t('proj_new_project')}>
                  <IconButton
                    size="small" onClick={startCreate} data-jai-new-project
                    sx={{
                      ...ICON_BTN,
                      bgcolor: creating ? 'primary.main' : 'action.hover',
                      borderColor: creating ? 'primary.main' : 'divider',
                      color: creating ? '#fff' : 'primary.main',
                      '&:hover': { bgcolor: creating ? 'primary.main' : 'action.selected' },
                    }}
                  >
                    <AddRoundedIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('proj_search')}>
                  <IconButton size="small" onClick={() => setQOpen(true)} sx={{ ...ICON_BTN, color: 'text.secondary' }}>
                    <SearchRoundedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              </Stack>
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
                    bgcolor: on ? selBg : 'transparent',
                    borderLeftColor: on ? 'primary.main' : 'transparent',
                    '&:hover': { bgcolor: on ? selBg : 'action.hover' },
                  }}
                >
                  <Box sx={{
                    width: 34, height: 34, borderRadius: '10px', flexShrink: 0,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    bgcolor: on ? 'primary.main' : 'action.disabledBackground',
                    color: on ? '#fff' : 'text.secondary',
                  }}>
                    <FolderRoundedIcon sx={{ fontSize: 19 }} />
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
              ...CARD_SX, width: { xs: '100%', md: 196 }, flexShrink: 0,
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
              height: { xs: 'auto', md: panelH.md }, maxHeight: { xs: 420, md: 'none' }, minHeight: { md: 460 },
            }}
          >
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1.5, pt: 1.5, pb: 1 }}>
              <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }} noWrap>
                {t('proj_vers_t')}
              </Typography>
              <Tooltip title={t('proj_add_version')}>
                <span>
                  <IconButton
                    size="small" data-jai-add-version
                    disabled={!ver || ver.flow === 'answer'}
                    onClick={openIterate}
                    sx={{ ...ICON_BTN, color: 'secondary.main' }}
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
                const isCur = h.taskId === proj.latest?.taskId;
                return (
                  <Box
                    key={h.taskId}
                    onClick={() => pickVersion(h.taskId)}
                    sx={{
                      ...ROW_SX,
                      bgcolor: on ? selBg : 'transparent',
                      borderLeftColor: on ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: on ? selBg : 'action.hover' },
                    }}
                  >
                    <Box sx={{
                      width: 32, height: 32, borderRadius: '9px', flexShrink: 0,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      fontFamily: 'monospace', fontSize: 11, fontWeight: 700,
                      bgcolor: isCur ? 'primary.main' : 'action.disabledBackground',
                      color: isCur ? '#fff' : 'text.secondary',
                    }}>
                      {shortVer(h.version)}
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap sx={{ fontFamily: 'monospace', fontWeight: on ? 700 : 400 }}>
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
            ...CARD_SX, flex: 1, minWidth: 0, p: { xs: 2, md: 2.5 },
            height: { xs: 'auto', md: panelH.md }, overflowY: 'auto', minHeight: { md: 460 },
          }}
        >
          {creating ? (
            /* ---------- 新建项目表单 ---------- */
            <Box sx={{ maxWidth: 560, mx: 'auto', py: 1 }}>
              <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>{t('proj_new_project')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                {t('proj_new_desc')}
              </Typography>

              <TextField
                size="small" fullWidth required
                label={t('proj_f_name')}
                placeholder={t('proj_f_name_ph')}
                value={fName}
                onChange={(e) => setFName(e.target.value.slice(0, 50))}
                error={nameTaken}
                helperText={nameTaken ? t('proj_name_taken') : ' '}
                sx={{ mb: 1 }}
              />
              <TextField
                size="small" fullWidth multiline minRows={2}
                label={t('proj_f_desc')}
                placeholder={t('proj_f_desc_ph')}
                value={fDesc}
                onChange={(e) => setFDesc(e.target.value)}
                sx={{ mb: 2.5 }}
              />

              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>{t('proj_f_type')}</Typography>
              {newTypes.length === 0 ? (
                <Typography variant="body2" color="text.secondary">{t('proj_f_type_empty')}</Typography>
              ) : (
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
                  {newTypes.map((tp) => {
                    const on = fType?.key === tp.key;
                    return (
                      <Box
                        key={tp.key}
                        onClick={() => setFType(tp)}
                        sx={{
                          px: 1.5, py: 1.25, borderRadius: '10px', cursor: 'pointer',
                          border: '1.5px solid', borderColor: on ? 'primary.main' : 'divider',
                          bgcolor: on ? selBg : 'transparent',
                          transition: 'all 0.15s ease',
                          '&:hover': { borderColor: on ? 'primary.main' : 'text.disabled' },
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: on ? 700 : 500 }}>{tp.type_name}</Typography>
                      </Box>
                    );
                  })}
                </Box>
              )}

              <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 3 }}>
                <Button onClick={cancelCreate}>{t('proj_cancel')}</Button>
                <Button
                  variant="contained"
                  onClick={submitCreate}
                  disabled={!fName.trim() || nameTaken || !fType}
                  data-jai-new-submit
                >
                  {t('proj_f_start')}
                </Button>
              </Stack>
            </Box>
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
            </Stack>
          ) : (
            /* ---------- 版本详情 ---------- */
            <>
              {/* 版本标识行（项目名已在左栏高亮，这里只标版本） */}
              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 16 }}>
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
                    <Button size="small" variant="contained" disabled={busy} onClick={saveDesc}>{t('proj_save')}</Button>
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
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{t('proj_iterate_title')}</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2, py: 0.5 }}>
            {ver?.packageName ? t('proj_iterate_inherit') : t('proj_iterate_inherit_unknown')}
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('proj_iterate_desc')}
          </Typography>
          <TextField
            value={iterText}
            onChange={(e) => setIterText(e.target.value)}
            placeholder={t('proj_iterate_ph')}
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
            {t('proj_start_iterate')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
