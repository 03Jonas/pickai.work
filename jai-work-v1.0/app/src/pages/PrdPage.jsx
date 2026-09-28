/**
 * JAI-work · S1.1 前端 · A4 PRD 预览与确认页
 * 展示用户侧大白话需求书（C2 引擎输出）→ 二次弹窗确认 → 双锁定 + 状态推进 BUILDING
 */
import React, { useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, LinearProgress, Divider,
} from '@mui/material';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';

export default function PrdPage({ prdData, onBack, onConfirm, confirmInfo }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const prd = prdData?.prd;
  const blocks = useMemo(() => (prdData?.userFacingText ? renderMd(prdData.userFacingText) : []), [prdData]);

  // 已确认 → 成功视图
  if (confirmInfo) {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', textAlign: 'center', py: 4 }}>
        <CheckCircleRounded sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
        <Typography variant="h5" sx={{ mb: 1 }}>需求已锁定，开工！</Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
          「{prd?.project?.name}」的需求书已锁定（版本 {confirmInfo.version}），
          项目状态已推进到「开发中」。
        </Typography>
        <Paper variant="outlined" sx={{ p: 3, mb: 3, textAlign: 'left' }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1.5 }}>当前进度</Typography>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
            <Chip size="small" color="success" label="需求确认 ✓" />
            <Chip size="small" color="primary" label="开发中（下一阶段自动开始）" />
            <Chip size="small" variant="outlined" label="测试" />
            <Chip size="small" variant="outlined" label="打包交付" />
          </Stack>
          <LinearProgress variant="indeterminate" sx={{ mb: 2, borderRadius: 3 }} />
          <Typography variant="body2" color="text.secondary">
            预计生成耗时约 <b>{prd?.project?.estMinutes} 分钟</b>。开发管线将在下一迭代（S1.2）接入：
            自动开发 → 自动测试 → 打包交付，全程无人值守，这里不需要你再操作。
          </Typography>
        </Paper>
        <Button variant="contained" size="large" onClick={onBack}>
          返回查看需求书
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 需求书头 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Box>
            <Typography variant="h5">📄 需求书：{prd?.project?.name}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              以下内容由 AI 根据刚才的对话自动生成，确认后即锁定，开始开发。
            </Typography>
          </Box>
          <Stack direction="row" spacing={1}>
            <Chip size="small" color="primary" variant="outlined" label={`复杂度 ${prd?.project?.complexity || '-'}`} />
            <Chip size="small" color="primary" variant="outlined" label={`预计 ${prd?.project?.estMinutes || '-'} 分钟`} />
            <Chip size="small" color="secondary" variant="outlined" label={`功能 ${prd?.features?.length || 0} 项`} />
          </Stack>
        </Stack>
      </Paper>

      {/* 需求书正文 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        {blocks.map((b, i) => (
          <Box key={i} sx={{ mb: b.type === 'li' ? 0.6 : 1.2, ml: b.type === 'li' ? 2.5 : 0 }}>
            {b.type === 'h3' && <Typography variant="h6" sx={{ mb: 1 }}>{b.text}</Typography>}
            {b.type === 'h4' && <Typography variant="subtitle1" sx={{ fontWeight: 700, mt: 1, mb: 0.5 }}>{b.text}</Typography>}
            {b.type === 'li' && (
              <Typography variant="body1" sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
                <span style={{ color: '#4F6BED' }}>•</span>
                <span>{b.text}</span>
              </Typography>
            )}
            {b.type === 'feature' && (
              <Typography variant="body1" sx={{ display: 'flex', gap: 1 }}>
                <Chip size="small" label={b.id} color="primary" variant="outlined" sx={{ height: 22, fontSize: 11 }} />
                <span><b>{b.label}</b>——{b.desc}</span>
              </Typography>
            )}
            {b.type === 'quote' && (
              <Box sx={(t) => ({
                borderRadius: 2, px: 2, py: 1.2,
                ...(t.palette.mode === 'dark'
                  ? { bgcolor: 'rgba(251,191,36,0.12)', color: '#FCD34D' }
                  : { bgcolor: 'warning.light', color: '#7A4F01' }),
              })}>
                <Typography variant="body2">{b.text}</Typography>
              </Box>
            )}
            {b.type === 'p' && <Typography variant="body1">{b.text}</Typography>}
          </Box>
        ))}
      </Paper>

      {/* 操作 */}
      <Stack direction="row" spacing={2} justifyContent="flex-end" sx={{ mb: 4 }}>
        <Button variant="text" onClick={onBack} disabled={busy}>← 返回修改</Button>
        <Button variant="contained" size="large" startIcon={<RocketLaunchRounded />} disabled={busy} onClick={() => setOpen(true)}>
          确认，开始开发
        </Button>
      </Stack>

      {/* 二次确认弹窗（防误触） */}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>确认开工？</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body1" sx={{ mb: 1 }}>
            确认后，「{prd?.project?.name}」的需求将<b>锁定</b>，开发全程自动进行。
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            之后不能直接修改需求；如需改动，可在交付后提出增量升级。
          </Typography>
          <Alert severity="info" icon={false}>
            预计生成耗时 {prd?.project?.estMinutes || '-'} 分钟，全程无需你操作。
          </Alert>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={busy}>再想想</Button>
          <Button
            variant="contained"
            color="success"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
                setOpen(false);
              } catch (e) {
                setError(e.message);
                setOpen(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            确认开工
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// ---- 用户侧 PRD 简易渲染（Markdown 子集：## / ** / - / > / F\d{2} 功能行） ----
function renderMd(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      if (line.startsWith('## ')) return { type: 'h3', text: line.replace(/^## /, '') };
      if (line.startsWith('**') && line.endsWith('**')) return { type: 'h4', text: line.replace(/^\*\*|\*\*$/g, '') };
      if (line.startsWith('- ')) return { type: 'li', text: line.slice(2) };
      if (line.startsWith('> ')) return { type: 'quote', text: line.slice(2) };
      const fm = line.match(/^(F\d{2}) (.+?)——(.+)$/);
      if (fm) return { type: 'feature', id: fm[1], label: fm[2], desc: fm[3] };
      return { type: 'p', text: line };
    });
}
