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
import { api } from '../api';

// 状态中文映射
const STATUS_META = {
  DRAFTING: { label: '起草中', color: 'default' },
  PRD_READY: { label: '需求就绪', color: 'info' },
  BUILDING: { label: '开发中', color: 'primary' },
  TESTING: { label: '测试中', color: 'secondary' },
  PACKAGING: { label: '打包中', color: 'warning' },
  READY_FOR_REVIEW: { label: '待验收', color: 'success' },
  DELIVERED: { label: '已交付', color: 'success' },
  FAILED: { label: '失败', color: 'error' },
  STOPPED: { label: '已停止', color: 'default' },
};
const TERMINAL = new Set(['DELIVERED', 'FAILED', 'STOPPED']);

export default function BuildPage({ taskId, onRestart }) {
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
          setError(res.error || '任务不存在');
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
      if (!r.ok) throw new Error(r.error || '验收失败');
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
      if (!r.ok) throw new Error(r.error || '停止失败');
      const fresh = await api.getBuild(taskId);
      if (fresh.task) setTask(fresh.task);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  if (!task) {
    return (
      <Box sx={{ maxWidth: 860, mx: 'auto', py: 6, textAlign: 'center' }}>
        {error ? <Alert severity="error">{error}</Alert> : (
          <>
            <LinearProgress sx={{ mb: 3, maxWidth: 400, mx: 'auto', borderRadius: 3 }} />
            <Typography color="text.secondary">正在启动开发任务…</Typography>
          </>
        )}
      </Box>
    );
  }

  const meta = STATUS_META[task.status] || { label: task.status, color: 'default' };
  const doneCount = (task.stages || []).filter((s) => s.status === 'done').length;
  const total = (task.stages || []).length || 4;
  const progress = Math.round((doneCount / total) * 100);
  const running = !TERMINAL.has(task.status) && task.status !== 'READY_FOR_REVIEW';

  // ---- 已交付终态 ----
  if (task.status === 'DELIVERED') {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', textAlign: 'center', py: 4 }}>
        <CheckCircleRounded sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
        <Typography variant="h5" sx={{ mb: 1 }}>🎉 交付完成！</Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
          「{task.projectName}」已通过自动开发、测试与打包，正式交付。
        </Typography>
        <Paper variant="outlined" sx={{ p: 3, mb: 3, textAlign: 'left' }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1.5 }}>交付信息</Typography>
          <Stack spacing={1}>
            <Typography variant="body2">在线预览：<a href={task.previewUrl} target="_blank" rel="noreferrer">{task.previewUrl}</a></Typography>
            <Typography variant="body2">测试通过：{task.testReport?.filter((t) => t.ok).length || 0}/{task.testReport?.length || 0} 项</Typography>
            {task.packagePath && <Typography variant="body2">交付文档：{task.packagePath}</Typography>}
            {task.acceptedAt && <Typography variant="body2" color="text.secondary">验收时间：{new Date(task.acceptedAt).toLocaleString('zh-CN')}</Typography>}
          </Stack>
        </Paper>
        <Stack direction="row" spacing={2} justifyContent="center">
          <Button variant="contained" onClick={() => window.open(task.previewUrl, '_blank')} startIcon={<OpenInNewRounded />}>
            打开预览
          </Button>
          <Button variant="outlined" onClick={onRestart} startIcon={<RefreshRounded />}>
            再做一单
          </Button>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}

      {/* 头部 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Box>
            <Typography variant="h5">⚙️ 正在为「{task.projectName}」开发</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              任务 {task.taskId} · 全程自动，无需你操作
            </Typography>
          </Box>
          <Chip label={meta.label} color={meta.color} variant={task.status === 'READY_FOR_REVIEW' ? 'filled' : 'outlined'} />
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
                  label={s.label}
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
            ? '开发、测试、打包全部完成，请验收。'
            : task.status === 'FAILED'
              ? '开发管线出错，请查看日志。'
              : task.status === 'STOPPED'
                ? '任务已手动停止。'
                : `已完成 ${doneCount}/${total} 个阶段（${progress}%）…`}
        </Typography>
      </Paper>

      {/* 预览 + 日志 */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Paper sx={{ p: 2, flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="subtitle2" color="primary">实时日志</Typography>
            <Chip size="small" label={`${task.logs?.length || 0} 行`} variant="outlined" />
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
            {!task.logs?.length && <div style={{ color: '#64748B' }}>等待日志…</div>}
          </Box>
        </Paper>

        <Paper sx={{ p: 2, flex: 1.2, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="subtitle2" color="primary">在线预览</Typography>
            {task.previewUrl && (
              <IconButton size="small" onClick={() => window.open(task.previewUrl, '_blank')} title="新窗口打开">
                <OpenInNewRounded fontSize="small" />
              </IconButton>
            )}
          </Stack>
          {task.previewUrl ? (
            <iframe
              src={task.previewUrl}
              title="预览"
              style={{ width: '100%', height: 260, border: '1px solid rgba(128,128,128,0.35)', borderRadius: 8, background: '#fff' }}
            />
          ) : (
            <Box sx={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
              <Typography color="text.secondary" variant="body2">沙箱启动后显示预览…</Typography>
            </Box>
          )}
        </Paper>
      </Stack>

      {/* 测试报告 */}
      {task.testReport && (
        <Paper sx={{ p: 2.5, mb: 2 }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1 }}>自动测试报告</Typography>
          <Stack spacing={0.6}>
            {task.testReport.map((t, i) => (
              <Stack key={i} direction="row" spacing={1} alignItems="center">
                <Chip size="small" label={t.ok ? '通过' : '失败'} color={t.ok ? 'success' : 'error'} sx={{ height: 20, fontSize: 11 }} />
                <Typography variant="body2">{t.name}</Typography>
                <Typography variant="body2" color="text.secondary">— {t.detail}</Typography>
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {/* 失败/停止提示 */}
      {task.status === 'FAILED' && (
        <Alert severity="error" sx={{ mb: 2 }}>开发管线失败：{task.error || '未知错误'}。可在日志中查看详情后重试。</Alert>
      )}
      {task.status === 'STOPPED' && (
        <Alert severity="warning" sx={{ mb: 2 }}>任务已停止，如需继续可重新发起开发。</Alert>
      )}

      {/* 操作区 */}
      <Stack direction="row" spacing={2} justifyContent="flex-end" sx={{ pb: 4 }}>
        {task.status === 'READY_FOR_REVIEW' && (
          <Button variant="contained" color="success" size="large" disabled={busy} onClick={onAccept} startIcon={<CheckCircleRounded />}>
            验收交付
          </Button>
        )}
        {!TERMINAL.has(task.status) && task.status !== 'READY_FOR_REVIEW' && (
          <Button variant="outlined" color="error" disabled={busy} onClick={onStop} startIcon={<StopCircleRounded />}>
            停止任务
          </Button>
        )}
        {TERMINAL.has(task.status) && (
          <Button variant="outlined" onClick={onRestart} startIcon={<RefreshRounded />}>
            重新开始
          </Button>
        )}
      </Stack>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } } @keyframes pulse { 50% { opacity: 0.65; } }`}</style>
    </Box>
  );
}
