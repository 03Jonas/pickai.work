/**
 * JAI-work · S1.2 · A5 进度可视化页（BuildPage）
 * 轮询 /api/build/:id，展示：4 阶段 Chip + 进度条 + 实时日志 + 沙箱预览 + 测试报告 + 验收/停止
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, LinearProgress, Button, Alert,
  Divider, IconButton, Tooltip,
} from '@mui/material';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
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

export default function BuildPage({ taskId, onRestart, onBindKey }) {
  const t = useT();
  const [task, setTask] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const logRef = useRef(null);

  // 轮询任务状态（1s；终态后停止）
  useEffect(() => {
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

  if (!task) {
    return (
      <Box sx={{ maxWidth: 860, mx: 'auto', py: 6, textAlign: 'center' }}>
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
        <Paper variant="outlined" sx={{ p: 3, mb: 3, textAlign: 'left' }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1.5 }}>{t('build_info_t')}</Typography>
          <Stack spacing={1}>
            <Typography variant="body2">{t('build_info_preview')}<a href={task.previewUrl} target="_blank" rel="noreferrer">{task.previewUrl}</a></Typography>
            <Typography variant="body2">{t('build_info_test', { ok: ranTests.filter((x) => x.ok).length, all: ranTests.length })}</Typography>
            {pkgFileName(task) && (
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2">{t('build_info_pkg')}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{pkgFileName(task)}</Typography>
                <Button size="small" variant="outlined" startIcon={<DownloadRounded />} onClick={onDownload}>
                  {t('build_download')}
                </Button>
              </Stack>
            )}
            {task.credentials && (
              <Typography variant="body2">
                {t('build_info_cred')}
                <Box component="code" sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'inherit', fontWeight: 600 }}>
                  {task.credentials.username} / {task.credentials.password}
                </Box>
                <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{t('build_cred_hint')}</Typography>
              </Typography>
            )}
            {task.acceptedAt && <Typography variant="body2" color="text.secondary">{t('build_info_accepted')}{new Date(task.acceptedAt).toLocaleString('zh-CN')}</Typography>}
          </Stack>
        </Paper>
        <Stack direction="row" spacing={2} justifyContent="center">
          <Button variant="contained" onClick={() => window.open(task.previewUrl, '_blank')} startIcon={<OpenInNewRounded />}>
            {t('build_open')}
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

      {/* 头部 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Box>
            <Typography variant="h5">{t('build_dev', { name: task.projectName })}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('build_task_line', { id: task.taskId })}
            </Typography>
          </Box>
          <Chip label={meta.labelKey ? t(meta.labelKey) : task.status} color={meta.color} variant={task.status === 'READY_FOR_REVIEW' ? 'filled' : 'outlined'} />
        </Stack>
      </Paper>

      {/* 四阶段进度 */}
      <Paper sx={{ p: 3, mb: 2 }}>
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
        <Paper sx={{ p: 2, flex: 1, minWidth: 0 }}>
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

        <Paper sx={{ p: 2, flex: 1.2, minWidth: 0 }}>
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
          ) : (
            <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
              <Typography color="text.secondary" variant="body2">{t('build_soon')}</Typography>
            </Box>
          )}
        </Paper>
      </Stack>

      {/* 测试报告 */}
      {task.testReport && (
        <Paper sx={{ p: 2.5, mb: 2 }}>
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
        {task.status === 'READY_FOR_REVIEW' && (
          <Button variant="contained" color="success" size="large" disabled={busy} onClick={onAccept} startIcon={<CheckCircleRounded />}>
            {t('build_accept')}
          </Button>
        )}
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
