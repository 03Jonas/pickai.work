/**
 * pickai.work · S1.1 前端 · A3 需求确认摘要页
 * **内容只来自 AI**：① 整篇总结（/chat 收敛时生成）② 分节结构（/prd，按工作流挂载的 Skill 生成）。
 * AI 没生成出来（失败 / 无可用 Key）→ 就地报错 + 重试，**不展示任何固定格式兜底**（2026-10-11 用户要求）。
 * 可编辑：名称 + 补充说明（提交时名称经 m7.applyEdits 进入 PRD）
 */
import React, { useMemo, useState } from 'react';
import { Box, Paper, Typography, TextField, Stack, Divider } from '@mui/material';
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

  // 摘要内容**只能来自 AI**：① 整篇总结（/chat 收敛时生成）② AI 分节结构（/prd 生成）。
  // 两者都没有 = AI 没生成出来 → 走下方报错 + 重试，**绝不回退固定格式兜底**
  //（兜底看着「正常」，用户会把规则拼装误当成 AI 的理解结果，一路确认下去整个循环就错了）。
  const aiText = summaryView?.text || '';
  const sections = Array.isArray(summaryView?.sections) && summaryView.sections.length
    ? summaryView.sections.map((s) => ({ title: s.title, rows: s.items }))
    : [];
  const hasAiSummary = !!aiText || sections.length > 0;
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
  if (summaryError || !hasAiSummary) {
    return (
      <LlmOfflineCard
        title={t('llm_offline_t')}
        desc={t('llm_offline_sum_d')}
        detail={summaryError ? (summaryError.message || summaryError.code) : undefined}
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
          )) : sections.map((sec, i) => (
            <Box key={sec.title} sx={{ mb: i === sections.length - 1 ? 0 : 2 }}>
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
              {i < sections.length - 1 && <Divider sx={{ my: 1.5 }} />}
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

// 注（2026-10-11）：原「固定格式兜底」函数**已删除** —— 摘要内容只允许 AI 生成。
// AI 生成失败 / 无可用 Key 一律走上方 `LlmOfflineCard` 就地报错 + 重试
//（用户要求：连接错误直接出重试，不要用兜底内容）。
