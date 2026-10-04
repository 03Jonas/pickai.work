/**
 * JAI-work · S1.1 前端 · A3 需求确认摘要页
 * 固定格式：应用名称 / 目标用户 / 核心功能 / 页面清单 / 技术说明
 * AI 出题模式（summaryView 存在）：分节结构由工作流挂载的 Skill 生成，动态渲染
 * 可编辑：名称 + 补充说明（提交时名称经 m7.applyEdits 进入 PRD）
 */
import React, { useMemo, useState } from 'react';
import { Box, Paper, Typography, TextField, Stack, Chip, Divider } from '@mui/material';
import EditNoteRounded from '@mui/icons-material/EditNoteRounded';
import { useT } from '../i18n';
import { ErrorAlert, BackNextBar, LlmOfflineCard } from '../components/ui';

export default function SummaryPage({
  wizard, answerJson, summaryView = null, summaryError = null,
  onBack, onNext, onRetry,
}) {
  const t = useT();
  const [name, setName] = useState(wizard?.project_name || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const [error, setError] = useState(null);

  // 摘要内容：① AI 写的整篇总结（首选）→ ② AI 分节结构（兼容旧结构）→ ③ 固定格式兜底
  const aiText = summaryView?.text || '';
  const items = useMemo(
    () => (Array.isArray(summaryView?.sections) && summaryView.sections.length
      ? summaryView.sections.map((s) => ({ title: s.title, rows: s.items }))
      : buildItems(t, answerJson)),
    [t, answerJson, summaryView],
  );
  // 整篇 AI 总结按 Markdown 轻量渲染：## 小标题 / - 列表 / 空行分段 / 其余正文
  const textBlocks = useMemo(() => (aiText ? aiText.split('\n').map((ln) => ln.trim()).filter(Boolean) : []), [aiText]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onNext({ name: name.trim(), note: note.trim() });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const doRetry = async () => {
    setRetryBusy(true);
    try { await onRetry?.(); } finally { setRetryBusy(false); }
  };

  // 模型连接中断：本轮摘要本应由 AI 现场生成却没生成出来 → 就地报错 + 由用户主动重连。
  // ⚠️ 这里**直接返回**，不渲染下方任何摘要内容（含固定格式兜底）：
  //    兜底内容看起来「正常」，用户会把规则拼装误当成 AI 的理解结果，一路确认下去整个循环就错了。
  if (summaryError) {
    return (
      <LlmOfflineCard
        title={t('llm_offline_t')}
        desc={t('llm_offline_sum_d')}
        detail={summaryError.message || summaryError.code}
        retryLabel={t('chat_reconnect')}
        busyLabel={t('ui_generating')}
        backLabel={t('sum_back')}
        busy={retryBusy}
        onRetry={onRetry ? doRetry : undefined}
        onBack={onBack}
      />
    );
  }

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      <ErrorAlert error={error} />

      {/* 一整块大白卡（与对话页/向导页 StepCard 同风格），内部三节用分隔线 */}
      <Paper
        elevation={0}
        sx={(t) => ({
          p: { xs: 2.5, md: 3.5 },
          mb: 2,
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: t.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
          borderRadius: '16px',
        })}
      >
        {/* 应用名称（可编辑） */}
        <Box sx={{ mb: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <EditNoteRounded color="primary" />
            <Typography variant="h6">{t('sum_name_t')}</Typography>
          </Stack>
          <TextField
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
            size="small"
            placeholder={t('sum_name_ph')}
            sx={{ maxWidth: 420 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {t('sum_name_hint')}
          </Typography>
        </Box>

        <Divider sx={{ mb: 3 }} />

        {/* 摘要分节 */}
        <Box sx={{ mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 2 }}>{t('sum_t')}</Typography>
          {textBlocks.length > 0 ? textBlocks.map((ln, i) => (
            ln.startsWith('## ')
              ? <Typography key={i} variant="subtitle2" color="primary" sx={{ mt: i === 0 ? 0 : 1.5, mb: 0.5 }}>
                {ln.replace(/^##\s*/, '')}
              </Typography>
              : ln.startsWith('- ')
                ? (
                  <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'baseline' }}>
                    <span style={{ color: '#FF6633' }}>•</span>
                    <Typography variant="body2" sx={{ lineHeight: 1.9 }}>{ln.slice(2)}</Typography>
                  </Box>
                )
                : (
                  <Typography key={i} variant="body2" sx={{ lineHeight: 1.9, mb: 1, mt: i === 0 ? 0 : 0.5 }}>
                    {ln}
                  </Typography>
                )
          )) : items.map((sec, i) => (
            <Box key={sec.title} sx={{ mb: i === items.length - 1 ? 0 : 2 }}>
              <Typography variant="subtitle2" color="primary" sx={{ mb: 1, mt: i === 0 ? 0 : 1 }}>
                {sec.title}
              </Typography>
              <Stack spacing={1}>
                {sec.rows.map((r) => (
                  <Box key={r.label} sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
                    <Typography variant="body2" color="text.secondary" sx={{ width: 96, flexShrink: 0, pt: 0.2 }}>
                      {r.label}
                    </Typography>
                    <Typography variant="body1" sx={{ flex: 1 }}>{r.value || '—'}</Typography>
                  </Box>
                ))}
              </Stack>
              {i < items.length - 1 && <Divider sx={{ my: 1.5 }} />}
            </Box>
          ))}
        </Box>

        <Divider sx={{ mb: 3 }} />

        {/* 补充说明 */}
        <Box>
          <Typography variant="h6" sx={{ mb: 1 }}>{t('sum_note_t')}</Typography>
          <TextField
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            multiline
            minRows={3}
            placeholder={t('sum_note_ph')}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {t('sum_note_hint')}
          </Typography>
        </Box>
      </Paper>

      {/* 操作 */}
      <BackNextBar
        onBack={onBack}
        backLabel={t('sum_back')}
        onNext={submit}
        nextLabel={t('sum_next')}
        nextDisabled={!name.trim()}
        busy={busy}
        busyLabel={t('ui_generating')}
      />
    </Box>
  );
}

// ---- answerJson → 摘要分节 ----
function buildItems(t, a) {
  const f = a?.func || {};
  const u = a?.user || {};
  const tech = a?.tech || {};
  const raw = (x) => (x ? x.raw || x.label || x.labels?.join('、') || '' : '');
  return [
    {
      title: t('sum_sec_app'),
      rows: [
        { label: t('sum_l_type'), value: a?.meta?.type_name || '' },
        { label: t('sum_l_core'), value: raw(f.F2) },
        { label: t('sum_l_pages'), value: raw(f.F3) },
        { label: t('sum_l_content'), value: raw(f.F4) },
      ],
    },
    {
      title: t('sum_sec_user'),
      rows: [
        { label: t('sum_l_target'), value: raw(u.U1) },
        { label: t('sum_l_scale'), value: raw(u.U2) },
        { label: t('sum_l_level'), value: raw(u.U3) },
        { label: t('sum_l_device'), value: raw(u.U4) },
        { label: t('sum_l_style'), value: raw(u.U5) },
      ],
    },
    {
      title: t('sum_sec_tech'),
      rows: [
        { label: t('sum_l_host'), value: raw(tech.T1) },
        { label: t('sum_l_login'), value: raw(f.F11) || raw(tech.T3) },
        { label: t('sum_l_sensitive'), value: raw(tech.T2) },
        { label: t('sum_l_time'), value: raw(tech.T4) },
        { label: t('sum_l_domain'), value: raw(tech.T5) },
      ],
    },
  ].filter((s) => s.rows.some((r) => r.value));
}
