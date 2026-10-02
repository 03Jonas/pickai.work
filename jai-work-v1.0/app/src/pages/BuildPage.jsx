/**
 * JAI-work · S1.2 · A5 进度可视化页（BuildPage）
 * 轮询 /api/build/:id，展示：4 阶段 Chip + 进度条 + 实时日志 + 沙箱预览 + 测试报告 + 验收/停止
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, LinearProgress, Button, Alert,
  Divider, IconButton, Tooltip, CircularProgress, Avatar, TextField,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import StopCircleRounded from '@mui/icons-material/StopCircleRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from '../components/ui';

/** 压缩包文件名：后端统一下发 packageName（绝对路径 packagePath 已不对外返回，服务端用 basename 兜底） */
const pkgFileName = (task) => task?.packageName || '';

// 状态 → i18n key / 颜色
const STATUS_META = {
  DRAFTING: { labelKey: 'st_drafting', color: 'default' },
  PRD_READY: { labelKey: 'st_prd_ready', color: 'info' },
  BUILDING: { labelKey: 'st_building', color: 'primary' },
  TESTING: { labelKey: 'st_testing', color: 'secondary' },
  PACKAGING: { labelKey: 'st_packaging', color: 'warning' },
  READY_FOR_REVIEW: { labelKey: 'st_review', color: 'success' },
  DELIVERED: { labelKey: 'st_delivered', color: 'success' },
  FAILED: { labelKey: 'st_failed', color: 'error' },
  STOPPED: { labelKey: 'st_stopped', color: 'default' },
};
const TERMINAL = new Set(['DELIVERED', 'FAILED', 'STOPPED']);

export default function BuildPage({ taskId, user, onRestart, onBindKey, onBack, backIsProject = false }) {
  const t = useT();
  const [task, setTask] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const logRef = useRef(null);

  // 文件类产物预览（md/txt/json/pdf…；html 走沙箱 previewUrl，不经过这里）
  const previewFiles = (!task?.previewUrl && Array.isArray(task?.c3Result?.pages) && task.c3Result.pages.length)
    ? task.c3Result.pages : null;
  const [pvIdx, setPvIdx] = useState(0);
  const [pvData, setPvData] = useState(null);
  const [pvErr, setPvErr] = useState(null);
  const pvCount = previewFiles ? previewFiles.length : 0;
  useEffect(() => {
    if (!pvCount || pvIdx >= pvCount) { setPvData(null); return undefined; }
    let alive = true;
    setPvData(null); setPvErr(null);
    api.buildPreviewFile(taskId, previewFiles[pvIdx])
      .then((d) => { if (alive) setPvData(d); })
      .catch((e) => { if (alive) setPvErr(e.message); });
    return () => { alive = false; };
  }, [taskId, pvIdx, pvCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // 轮询任务状态（1s；终态后停止）
  // taskId 为空（如返回瞬间 phase/buildTaskId 不同步）时不发请求，避免误报「任务不存在」
  useEffect(() => {
    if (!taskId) return undefined;
    let alive = true;
    let timer;
    const poll = async () => {
      try {
        const res = await api.getBuild(taskId);
        if (!alive) return;
        if (res.task) {
          setTask(res.task);
          if (TERMINAL.has(res.task.status)) { clearInterval(timer); return; }
        } else {
          setError(res.error || t('build_notfound'));
          clearInterval(timer);
        }
      } catch (e) {
        if (alive) setError(e.message);
      }
    };
    poll();
    timer = setInterval(poll, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [taskId]);

  // 日志自动滚到底
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [task?.logs?.length]);

  // 验收
  const onAccept = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.acceptBuild(taskId);
      if (!r.ok) throw new Error(r.error || t('build_accept'));
      const fresh = await api.getBuild(taskId);
      if (fresh.task) setTask(fresh.task);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // 停止
  const onStop = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.stopBuild(taskId);
      if (!r.ok) throw new Error(r.error || t('build_stop_btn'));
      const fresh = await api.getBuild(taskId);
      if (fresh.task) setTask(fresh.task);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // 下载「项目文件」压缩包
  const onDownload = async () => {
    setError(null);
    try {
      await api.downloadBuild(taskId, pkgFileName(task) || undefined);
    } catch (e) { setError(e.message); }
  };

  // ---- 已交付视图：交付信息折叠块 + 版本评论 ----
  const [delivOpen, setDelivOpen] = useState(true);
  const [cmDraft, setCmDraft] = useState('');
  const [cmBusy, setCmBusy] = useState(false);
  const addComment = async (text) => {
    if (!text.trim() || cmBusy) return;
    setCmBusy(true); setError(null);
    try {
      const r = await api.addBuildComment(taskId, text.trim());
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setTask((prev) => (prev ? { ...prev, comments: [...(prev.comments || []), r.comment] } : prev));
      setCmDraft('');
    } catch (e) { setError(e.message); }
    finally { setCmBusy(false); }
  };
  const delComment = async (cid) => {
    if (cmBusy) return;
    setCmBusy(true); setError(null);
    try {
      const r = await api.delBuildComment(taskId, cid);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setTask((prev) => (prev ? { ...prev, comments: r.comments || [] } : prev));
    } catch (e) { setError(e.message); }
    finally { setCmBusy(false); }
  };
  // 交付物色块配色（与项目页同一套）
  const FMT_COLOR = {
    html: '#F97316', md: '#64748B', json: '#7C3AED', csv: '#16A34A', code: '#334155',
    xlsx: '#217346', docx: '#2B579A', doc: '#2B579A', pptx: '#D24726', exe: '#475569',
    zip: '#B45309', pdf: '#DC2626', txt: '#64748B',
  };
  const pkgName = pkgFileName(task);
  const pkgExt = pkgName ? (pkgName.split('.').pop() || '').toLowerCase() : '';

  if (!task) {
    return (
      <Box sx={{ maxWidth: 860, mx: 'auto', py: 6, textAlign: 'center' }}>
        {onBack && (
          <Box sx={{ textAlign: 'left', mb: 1 }}>
            <Tooltip title={t('build_back')}>
              <IconButton onClick={onBack} size="small" sx={{ border: '1px solid', borderColor: 'divider' }}>
                <ArrowBackIosNewRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
          </Box>
        )}
        {error ? <ErrorAlert error={error} /> : (
          <>
            <LinearProgress sx={{ mb: 3, maxWidth: 400, mx: 'auto', borderRadius: 3 }} />
            <Typography color="text.secondary">{t('build_starting')}</Typography>
          </>
        )}
      </Box>
    );
  }

  const meta = STATUS_META[task.status] || { labelKey: null, color: 'default' };
  const doneCount = (task.stages || []).filter((s) => s.status === 'done').length;
  const total = (task.stages || []).length || 4;
  const progress = Math.round((doneCount / total) * 100);
  const running = !TERMINAL.has(task.status) && task.status !== 'READY_FOR_REVIEW';

  // ---- 已交付终态 ----
  // C9 测试报告口径：标注为「未验证」的项（如需要后端的用例）不计入通过率，只如实列出
  const ranTests = (task.testReport || []).filter((x) => !x.skipped);
  const unverifiedCount = (task.testReport || []).length - ranTests.length;

  if (task.status === 'DELIVERED') {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', textAlign: 'center', py: 4 }}>
        <CheckCircleRounded sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
        <Typography variant="h5" sx={{ mb: 1 }}>{t('build_accept')}</Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
          {t('build_delivered_desc', { name: task.projectName })}
        </Typography>
        <ErrorAlert error={error} onClose={() => setError(null)} />
        {/* 交付信息：项目页同款折叠块（白底） */}
        <Paper elevation={0} sx={{ mb: 3, textAlign: 'left', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px', overflow: 'hidden' }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap
            onClick={() => setDelivOpen((v) => !v)} sx={{ px: 2, py: 1.5, cursor: 'pointer', userSelect: 'none' }}>
            <Chip size="small" label={task.version || '—'} sx={{ height: 20, fontSize: 11, fontFamily: 'monospace', fontWeight: 700, bgcolor: 'action.hover', color: 'text.secondary' }} />
            <Chip size="small" label={t('st_delivered')} sx={{ height: 20, fontSize: 11, bgcolor: '#33CCCC', color: '#fff' }} />
            <Chip size="small" label={t('proj_history_current')} variant="outlined" sx={{ height: 20, fontSize: 11 }} />
            <Box sx={{ flex: 1 }} />
            {task.acceptedAt && (
              <Typography variant="caption" color="text.secondary">
                {new Date(task.acceptedAt).toLocaleString('zh-CN')}
              </Typography>
            )}
            <ExpandMoreRoundedIcon sx={{ transform: delivOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
          </Stack>

          {delivOpen && (
            <Box sx={{ px: 2, pb: 2, borderTop: '1px dashed', borderColor: 'divider' }}>
              {/* 交付物色块行 */}
              {pkgName ? (
                <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 1.5, mb: 1.5, gap: 1 }}>
                  <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                    <Box sx={{
                      width: 60, height: 60, borderRadius: '8px', flexShrink: 0,
                      bgcolor: FMT_COLOR[pkgExt] || '#64748B', color: '#fff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 13, fontWeight: 700,
                    }}>
                      {pkgExt || 'file'}
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pkgName}
                    </Typography>
                  </Stack>
                  <Button size="small" startIcon={<DownloadRounded />} sx={{ flexShrink: 0 }} onClick={onDownload}>
                    {t('proj_download')}
                  </Button>
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, mb: 1.5 }}>{t('proj_files_empty')}</Typography>
              )}

              <Divider sx={{ my: 1.5, borderStyle: 'dashed' }} />

              {/* 基本信息 */}
              <Stack spacing={1}>
                {task.previewUrl && (
                  <Typography variant="body2">{t('build_info_preview')}<a href={task.previewUrl} target="_blank" rel="noreferrer">{task.previewUrl}</a></Typography>
                )}
                <Typography variant="body2">{t('build_info_test', { ok: ranTests.filter((x) => x.ok).length, all: ranTests.length })}</Typography>
                {task.credentials && (
                  <Typography variant="body2">
                    {t('build_info_cred')}
                    <Box component="code" sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'inherit', fontWeight: 600 }}>
                      {task.credentials.username} / {task.credentials.password}
                    </Box>
                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{t('build_cred_hint')}</Typography>
                  </Typography>
                )}
              </Stack>

              <Divider sx={{ my: 1.5, borderStyle: 'dashed' }} />

              {/* 版本评论（与项目页同款） */}
              <Stack spacing={1.5} sx={{ mb: 2 }}>
                {(task.comments || []).map((c) => (
                  <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start"
                    sx={{ '&:hover .pv-cm-del': { opacity: 1 } }}>
                    <Avatar
                      src={(c.avatar || user?.avatarUrl) || undefined}
                      sx={{ width: 30, height: 30, flexShrink: 0, bgcolor: '#33CCCC', color: '#fff', fontSize: 12, fontWeight: 700 }}
                    >
                      {(c.user || '?').slice(0, 1)}
                    </Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.user}</Typography>
                        <Typography variant="caption" color="text.disabled">
                          {c.createdAt ? new Date(c.createdAt).toLocaleString('zh-CN') : ''}
                        </Typography>
                        <Tooltip title={t('proj_note_del')}>
                          <IconButton size="small" className="pv-cm-del" disabled={cmBusy}
                            onClick={() => delComment(c.id)} sx={{ ml: 'auto', opacity: 0.35, transition: 'opacity 0.15s' }}>
                            <DeleteOutlineRoundedIcon sx={{ fontSize: 15 }} />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                      <Typography variant="body2" sx={{ lineHeight: 1.7, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{c.text}</Typography>
                    </Box>
                  </Stack>
                ))}
              </Stack>
              <Stack direction="row" spacing={1.25} alignItems="center">
                <Avatar
                  src={user?.avatarUrl || undefined}
                  sx={{ width: 30, height: 30, flexShrink: 0, bgcolor: 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700 }}
                >
                  {(user?.nickname || user?.username || '?').slice(0, 1)}
                </Avatar>
                <TextField
                  value={cmDraft}
                  onChange={(e) => setCmDraft(e.target.value.slice(0, 200))}
                  placeholder={t('proj_note_ph')}
                  fullWidth multiline minRows={1} maxRows={4}
                  inputProps={{ maxLength: 200 }}
                  sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper', borderRadius: '12px' } }}
                />
                <Tooltip title={t('proj_comment_send')}>
                  <span>
                    <IconButton
                      disabled={cmBusy || !cmDraft.trim()}
                      onClick={() => addComment(cmDraft)}
                      sx={{
                        width: 36, height: 36, flexShrink: 0,
                        bgcolor: '#33CCCC', color: '#fff',
                        '&:hover': { bgcolor: '#2BB5B5' },
                        '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' },
                      }}
                    >
                      <SendRoundedIcon sx={{ fontSize: 17 }} />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            </Box>
          )}
        </Paper>
        <Stack direction="row" spacing={2} justifyContent="center">
          <Button variant="contained" onClick={onBack} startIcon={<ArrowBackIosNewRoundedIcon />}>
            {t(backIsProject ? 'build_back_project' : 'build_back_home')}
          </Button>
          <Button variant="outlined" onClick={onRestart} startIcon={<RefreshRounded />}>
            {t('build_again')}
          </Button>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 头部（返回按钮：第一次开发 → 首页；从我的项目进入 → 项目页，由 App 按 projectRow 区分） */}
      <Paper elevation={0} sx={{ p: 3, mb: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1} alignItems="center">
            {onBack && (
              <Tooltip title={t('build_back')}>
                <IconButton onClick={onBack} size="small" sx={{ border: '1px solid', borderColor: 'divider' }}>
                  <ArrowBackIosNewRoundedIcon sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            )}
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h5">{t('build_dev', { name: task.projectName })}</Typography>
                <Chip size="small" label={meta.labelKey ? t(meta.labelKey) : task.status} color={meta.color}
                  variant={task.status === 'READY_FOR_REVIEW' ? 'filled' : 'outlined'}
                  sx={(task.status === 'READY_FOR_REVIEW' || task.status === 'DELIVERED') ? { bgcolor: '#33CCCC', color: '#fff' } : undefined} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t('build_task_line', { id: task.taskId })}
              </Typography>
            </Box>
          </Stack>
          {/* 验收交付：主操作放头部右侧，构建中不出现 */}
          {task.status === 'READY_FOR_REVIEW' && (
            <Box sx={{ flexShrink: 0 }}>
              <Button variant="contained" disabled={busy} onClick={onAccept} startIcon={<CheckCircleRounded />}
                sx={{ bgcolor: '#33CCCC', '&:hover': { bgcolor: '#2BB5B5' } }}>
                {t('build_accept')}
              </Button>
            </Box>
          )}
        </Stack>
      </Paper>

      {/* 四阶段进度 */}
      <Paper elevation={0} sx={{ p: 3, mb: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
          {(task.stages || []).map((s, i) => (
            <Tooltip key={s.key} title={s.desc || ''}>
              <Stack direction="row" spacing={0.8} alignItems="center">
                <Chip
                  size="small"
                  label={s.labelKey ? t(s.labelKey) : s.label}
                  color={s.status === 'done' ? 'success' : s.status === 'running' ? 'primary' : s.status === 'failed' ? 'error' : 'default'}
                  variant={s.status === 'pending' ? 'outlined' : 'filled'}
                  icon={s.status === 'running' ? <RefreshRounded sx={{ fontSize: 14, animation: 'spin 1.2s linear infinite' }} /> : undefined}
                  sx={{ animation: s.status === 'running' ? 'pulse 1.2s ease-in-out infinite' : undefined }}
                />
                {i < total - 1 && <Typography color="text.disabled">→</Typography>}
              </Stack>
            </Tooltip>
          ))}
        </Stack>
        <LinearProgress
          variant={running ? 'indeterminate' : 'determinate'}
          value={progress}
          sx={{ borderRadius: 3, height: 8 }}
        />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {task.status === 'READY_FOR_REVIEW'
            ? t('build_all_done')
            : task.status === 'FAILED'
              ? t('build_pipe_err')
              : task.status === 'STOPPED'
                ? t('build_stopped')
                : t('build_prog', { done: doneCount, total, progress })}
        </Typography>
      </Paper>

      {/* 产物含账号体系时的演示账号（验收阶段即展示，方便用户登录预览） */}
      {task.credentials && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('build_info_cred')}
          <Box component="code" sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'inherit', fontWeight: 600 }}>
            {task.credentials.username} / {task.credentials.password}
          </Box>
          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{t('build_cred_hint')}</Typography>
        </Alert>
      )}

      {/* 预览 + 日志 */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Paper elevation={0} sx={{ p: 2, flex: 1, minWidth: 0, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="subtitle2" color="primary">{t('build_logs')}</Typography>
            <Chip size="small" label={t('build_rows', { n: task.logs?.length || 0 })} variant="outlined" />
          </Stack>
          <Box
            ref={logRef}
            sx={{
              bgcolor: '#0F172A', color: '#CBD5E1', borderRadius: 2, p: 1.5,
              fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
              fontSize: 12, lineHeight: 1.7, height: 260, overflowY: 'auto',
            }}
          >
            {(task.logs || []).map((line, i) => (
              <div key={i} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{line}</div>
            ))}
            {!task.logs?.length && <div style={{ color: '#64748B' }}>{t('build_waiting')}</div>}
          </Box>
        </Paper>

        <Paper elevation={0} sx={{ p: 2, flex: 1.2, minWidth: 0, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="subtitle2" color="primary">{t('build_preview')}</Typography>
            {task.previewUrl && (
              <IconButton size="small" onClick={() => window.open(task.previewUrl, '_blank')} title={t('build_newwin')}>
                <OpenInNewRounded fontSize="small" />
              </IconButton>
            )}
          </Stack>
          {/* 安全 P0 · H-3：产物是「AI 生成、未经审计的代码」，必须按不可信内容隔离。
              保留脚本/表单/弹窗能力以免预览失真，但不给 allow-top-navigation（防产物把主站导航走）。 */}
          {task.previewUrl ? (
            <iframe
              src={task.previewUrl}
              title={t('build_preview')}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
              style={{ width: '100%', height: 260, border: '1px solid rgba(128,128,128,0.35)', borderRadius: 8, background: '#fff' }}
            />
          ) : previewFiles ? (
            <Box>
              {/* 多文件时顶部切换；md/txt/json 文本渲染、pdf 内嵌、二进制引导下载 */}
              {pvCount > 1 && (
                <Stack direction="row" spacing={0.8} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  {previewFiles.map((f, i) => (
                    <Chip key={f} size="small" label={f} clickable
                      color={i === pvIdx ? 'primary' : 'default'}
                      variant={i === pvIdx ? 'filled' : 'outlined'}
                      onClick={() => setPvIdx(i)} />
                  ))}
                </Stack>
              )}
              {pvErr ? (
                <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
                  <Typography color="error" variant="body2">{pvErr}</Typography>
                </Box>
              ) : !pvData ? (
                <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid rgba(128,128,128,0.35)', borderRadius: 2 }}>
                  <CircularProgress size={22} />
                </Box>
              ) : pvData.kind === 'text' && /\.md$/i.test(pvData.path || '') ? (
                <MdView text={pvData.content} />
              ) : pvData.kind === 'text' ? (
                <Box component="pre" sx={{ height: 260, overflow: 'auto', m: 0, p: 1.5, fontSize: 12, lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid rgba(128,128,128,0.35)', borderRadius: 2, bgcolor: 'background.paper' }}>
                  {pvData.content}
                </Box>
              ) : pvData.kind === 'pdf' ? (
                <iframe
                  src={`data:application/pdf;base64,${pvData.base64}`}
                  title={pvData.path}
                  style={{ width: '100%', height: 260, border: '1px solid rgba(128,128,128,0.35)', borderRadius: 8 }}
                />
              ) : (
                <Box sx={{ height: 260, display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', justifyContent: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
                  <Typography color="text.secondary" variant="body2">{t('build_preview_binary')}</Typography>
                </Box>
              )}
            </Box>
          ) : (
            <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
              <Typography color="text.secondary" variant="body2">{t('build_soon')}</Typography>
            </Box>
          )}
        </Paper>
      </Stack>

      {/* 测试报告 */}
      {task.testReport && (
        <Paper elevation={0} sx={{ p: 2.5, mb: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1 }}>
            {t('build_test')}
            {unverifiedCount > 0 && (
              <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                {t('build_unverified_note', { n: unverifiedCount })}
              </Typography>
            )}
          </Typography>
          <Stack spacing={0.6}>
            {task.testReport.map((tr, i) => (
              <Stack key={i} direction="row" spacing={1} alignItems="center">
                <Chip
                  size="small"
                  label={tr.skipped ? t('build_unverified') : (tr.ok ? t('build_pass') : t('build_fail'))}
                  color={tr.skipped ? 'default' : (tr.ok ? 'success' : 'error')}
                  variant={tr.skipped ? 'outlined' : 'filled'}
                  sx={{ height: 20, fontSize: 11 }}
                />
                <Typography variant="body2">{tr.name}</Typography>
                <Typography variant="body2" color="text.secondary">— {tr.detail}</Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {/* 失败/停止提示 */}
      {task.status === 'FAILED' && (
        task.errorCode === 'NO_LLM_KEY' ? (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={<Button color="inherit" size="small" onClick={onBindKey}>{t('build_no_key_btn')}</Button>}
          >
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>{t('build_no_key_title')}</Typography>
            {t('build_no_key_desc')}
          </Alert>
        ) : task.errorCode === 'CONTENT_BLOCKED' ? (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>{t('build_content_blocked_title')}</Typography>
            {t('build_content_blocked_desc')}
          </Alert>
        ) : (
          <Alert severity="error" sx={{ mb: 2 }}>{t('build_fail_alert', { err: task.error || '?' })}</Alert>
        )
      )}
      {task.status === 'STOPPED' && (
        <Alert severity="warning" sx={{ mb: 2 }}>{t('build_stop_alert')}</Alert>
      )}

      {/* 操作区 */}
      <Stack direction="row" spacing={2} justifyContent="flex-end" sx={{ pb: 4 }}>
        {!TERMINAL.has(task.status) && task.status !== 'READY_FOR_REVIEW' && (
          <Button variant="outlined" color="error" disabled={busy} onClick={onStop} startIcon={<StopCircleRounded />}>
            {t('build_stop_btn')}
          </Button>
        )}
        {TERMINAL.has(task.status) && (
          <Button variant="outlined" onClick={onRestart} startIcon={<RefreshRounded />}>
            {t('build_restart')}
          </Button>
        )}
      </Stack>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } } @keyframes pulse { 50% { opacity: 0.65; } }`}</style>
    </Box>
  );
}

// ---- 文件类产物 Markdown 预览（子集：#/##/###、列表、**粗**、```代码、> 引用、| 表格、---） ----
function pvInline(text) {
  const s = String(text ?? '');
  const parts = s.split(/(\*\*[^*]+\*\*)/g);
  if (parts.length === 1) return s;
  return parts.filter(Boolean).map((p, i) => (
    p.startsWith('**') && p.endsWith('**')
      ? <strong key={i} style={{ fontWeight: 700 }}>{p.slice(2, -2)}</strong>
      : <React.Fragment key={i}>{p}</React.Fragment>
  ));
}

function pvMdBlocks(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  let code = null;
  let table = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (code !== null) {
      if (/^```/.test(line.trim())) { out.push({ type: 'code', text: code.join('\n') }); code = null; }
      else code.push(line);
      i++; continue;
    }
    if (/^```/.test(line.trim())) { code = []; i++; continue; }
    const t = line.trim();
    if (!t) { if (table) { out.push({ type: 'table', rows: table }); table = null; } i++; continue; }
    if (/^\|(.+)\|$/.test(t)) {
      const cells = t.slice(1, -1).split('|').map((c) => c.trim());
      if (table && cells.every((c) => /^:?-{2,}:?$/.test(c))) { i++; continue; } // 表头分隔行
      table = table || []; table.push(cells); i++; continue;
    }
    if (table) { out.push({ type: 'table', rows: table }); table = null; }
    if (/^### /.test(t)) out.push({ type: 'h5', text: t.slice(4) });
    else if (/^## /.test(t)) out.push({ type: 'h4', text: t.slice(3) });
    else if (/^# /.test(t)) out.push({ type: 'h3', text: t.slice(2) });
    else if (/^[-*] /.test(t)) out.push({ type: 'li', text: t.slice(2) });
    else if (/^\d+\. /.test(t)) out.push({ type: 'li', text: t.replace(/^\d+\. /, '') });
    else if (/^> /.test(t)) out.push({ type: 'quote', text: t.slice(2) });
    else if (/^(---+|\*\*\*+)$/.test(t)) out.push({ type: 'hr' });
    else out.push({ type: 'p', text: t });
    i++;
  }
  if (code !== null) out.push({ type: 'code', text: code.join('\n') });
  if (table) out.push({ type: 'table', rows: table });
  return out;
}

function MdView({ text }) {
  const blocks = useMemo(() => pvMdBlocks(text), [text]);
  return (
    <Box sx={{ height: 260, overflowY: 'auto', border: '1px solid rgba(128,128,128,0.35)', borderRadius: 2, p: 1.5, bgcolor: 'background.paper' }}>
      {blocks.map((b, i) => {
        if (b.type === 'h3') return <Typography key={i} variant="h6" sx={{ mt: 1, mb: 0.5 }}>{pvInline(b.text)}</Typography>;
        if (b.type === 'h4') return <Typography key={i} variant="subtitle1" sx={{ mt: 1, mb: 0.5 }}>{pvInline(b.text)}</Typography>;
        if (b.type === 'h5') return <Typography key={i} variant="subtitle2" sx={{ mt: 1, mb: 0.5 }}>{pvInline(b.text)}</Typography>;
        if (b.type === 'li') {
          return (
            <Typography key={i} variant="body2" sx={{ display: 'flex', gap: 1, alignItems: 'baseline' }}>
              <span style={{ color: '#FF6633' }}>•</span>
              <span>{pvInline(b.text)}</span>
            </Typography>
          );
        }
        if (b.type === 'quote') {
          return <Typography key={i} variant="body2" sx={{ pl: 1.5, borderLeft: 3, borderColor: 'divider', color: 'text.secondary', my: 0.5 }}>{pvInline(b.text)}</Typography>;
        }
        if (b.type === 'code') {
          return (
            <Box key={i} component="pre" sx={{ m: 0.5, p: 1.5, borderRadius: 1.5, overflowX: 'auto', fontSize: 12, lineHeight: 1.7, bgcolor: '#F5F6F8', color: '#24292F' }}>
              {b.text}
            </Box>
          );
        }
        if (b.type === 'hr') return <Divider key={i} sx={{ my: 1 }} />;
        if (b.type === 'table') {
          return (
            <Box key={i} component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, my: 1 }}>
              <tbody>
                {b.rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((c, ci) => (
                      <td key={ci} style={{ border: '1px solid rgba(128,128,128,0.35)', padding: '4px 10px', fontWeight: ri === 0 ? 700 : 400 }}>
                        {pvInline(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Box>
          );
        }
        return <Typography key={i} variant="body2" sx={{ my: 0.5, lineHeight: 1.8 }}>{pvInline(b.text)}</Typography>;
      })}
    </Box>
  );
}
