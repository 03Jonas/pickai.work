/**
 * pickai.work · S1.1 前端 · A4 PRD 预览与确认页
 * 展示用户侧大白话需求书（C2 引擎输出）→ 二次弹窗确认 → 双锁定 + 状态推进 BUILDING
 */
import React, { useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, LinearProgress, Divider,
} from '@mui/material';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import { useT } from '../i18n';
import { ErrorAlert, BackNextBar, LlmOfflineCard } from '../components/ui';

export default function PrdPage({ prdData, onBack, onConfirm, onRetry, confirmInfo }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const [error, setError] = useState(null);

  const prd = prdData?.prd;
  const blocks = useMemo(() => (prdData?.userFacingText ? renderMd(prdData.userFacingText) : []), [prdData]);
  const hasBody = blocks.length > 0;

  const doRetry = async () => {
    setRetryBusy(true);
    try { await onRetry?.(); } finally { setRetryBusy(false); }
  };

  // 需求书正文**只能来自 AI 重写**：模型中断（aiError）或返回空正文 → 就地报错 + 由用户主动重连。
  // ⚠️ 这里**直接返回**，绝不渲染规则版骨架兜底：骨架看起来「正常」，
  //    用户会误以为这就是 AI 重写后的需求书并确认下去，后续构建全跟着跑偏。
  if (prdData && (prdData.aiError || !hasBody)) {
    return (
      <LlmOfflineCard
        title={t('llm_offline_t')}
        desc={t('llm_offline_prd_d')}
        detail={prdData.aiError ? (prdData.aiError.message || prdData.aiError.code) : undefined}
        retryLabel={t('chat_reconnect')}
        busyLabel={t('ui_generating')}
        backLabel={t('prd_back_edit')}
        busy={retryBusy}
        onRetry={onRetry ? doRetry : undefined}
        onBack={onBack}
      />
    );
  }

  // 已确认 → 成功视图
  if (confirmInfo) {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto', textAlign: 'center', py: 4 }}>
        <CheckCircleRounded sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
        <Typography variant="h5" sx={{ mb: 1 }}>{t('prd_locked_t')}</Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
          {t('prd_locked_desc', { name: prd?.project?.name, version: confirmInfo.version })}
        </Typography>
        <Paper variant="outlined" sx={{ p: 3, mb: 3, textAlign: 'left' }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1.5 }}>{t('prd_progress')}</Typography>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
            <Chip size="small" color="success" label={t('prd_c_prd')} />
            <Chip size="small" color="primary" label={t('prd_c_building')} />
            <Chip size="small" variant="outlined" label={t('prd_c_test')} />
            <Chip size="small" variant="outlined" label={t('prd_c_pack')} />
          </Stack>
          <LinearProgress variant="indeterminate" sx={{ mb: 2, borderRadius: 3 }} />
          <Typography variant="body2" color="text.secondary">
            {t('prd_est_hint', { n: prd?.project?.estMinutes })}
          </Typography>
        </Paper>
        <Button variant="contained" size="large" onClick={onBack}>
          {t('prd_back_review')}
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      <ErrorAlert error={error} />

      {/* 需求书头 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Box>
            <Typography variant="h5">{t('prd_title', { name: prd?.project?.name })}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('prd_title_desc')}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1}>
            <Chip size="small" color="primary" variant="outlined" label={t('prd_c_complexity', { n: prd?.project?.complexity || '-' })} />
            <Chip size="small" color="primary" variant="outlined" label={t('prd_c_est', { n: prd?.project?.estMinutes || '-' })} />
            <Chip size="small" color="secondary" variant="outlined" label={t('prd_c_features', { n: prd?.features?.length || 0 })} />
          </Stack>
        </Stack>
      </Paper>

      {/* 需求书正文 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        {blocks.map((b, i) => (
          <Box key={i} sx={{ mb: b.type === 'li' ? 0.4 : 0.8 }}>
            {b.type === 'h3' && <Typography variant="h6" sx={{ mb: 1 }}>{mdInline(b.text)}</Typography>}
            {b.type === 'h4' && <Typography variant="subtitle1" sx={{ fontWeight: 700, mt: 1, mb: 0.5 }}>{mdInline(b.text)}</Typography>}
            {b.type === 'li' && (
              <Typography variant="body1" sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
                <span style={{ color: '#FF6633' }}>•</span>
                <span>{mdInline(b.text)}</span>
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
                borderRadius: '8px', px: 2, py: 1.2,
                ...(t.palette.mode === 'dark'
                  ? { bgcolor: 'rgba(251,191,36,0.12)', color: '#FCD34D' }
                  : { bgcolor: 'warning.light', color: '#7A4F01' }),
              })}>
                <Typography variant="body2">{b.text}</Typography>
              </Box>
            )}
            {b.type === 'p' && <Typography variant="body2" sx={{ lineHeight: 1.9 }}>{mdInline(b.text)}</Typography>}
          </Box>
        ))}
      </Paper>

      {/* 操作 */}
      <BackNextBar
        onBack={onBack}
        backLabel={t('prd_back_edit')}
        onNext={() => setOpen(true)}
        nextLabel={t('prd_go')}
        busy={busy}
        busyLabel={t('ui_generating')}
        nextStartIcon={<RocketLaunchRounded />}
      />

      {/* 二次确认弹窗（防误触） */}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('prd_d_title')}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body1" sx={{ mb: 1 }}>
            {t('prd_d_body', { name: prd?.project?.name })}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('prd_d_body2')}
          </Typography>
          <Alert severity="info" icon={false}>
            {t('prd_d_info', { n: prd?.project?.estMinutes || '-' })}
          </Alert>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={busy}>{t('prd_think')}</Button>
          <Button
            variant="contained"
            color="success"
            sx={{ bgcolor: '#33CCCC', '&:hover': { bgcolor: '#2BB5B5' } }}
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
            {t('prd_d_go')}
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

// ---- 行内 Markdown：**加粗** → <strong>（AI 总结输出常带行内加粗，直接显示会裸露 ** 号） ----
function mdInline(text) {
  const s = String(text ?? '');
  const parts = s.split(/(\*\*[^*]+\*\*)/g);
  if (parts.length === 1) return s;
  return parts.filter(Boolean).map((p, i) => (
    p.startsWith('**') && p.endsWith('**')
      ? <strong key={i} style={{ fontWeight: 700 }}>{p.slice(2, -2)}</strong>
      : <React.Fragment key={i}>{p}</React.Fragment>
  ));
}
