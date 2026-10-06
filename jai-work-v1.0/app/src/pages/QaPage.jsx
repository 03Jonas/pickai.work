/**
 * 问答型外壳（T27.6 / T27.7 / T27.8）：对应工作形态 flow = 'answer'
 *
 * 与「需求对话」的区别：那是**立项阶段**的澄清（AI 问、用户答，一次性，产出需求）；
 * 这里是**使用阶段**的问答（用户问、AI 答，可一直用下去）—— 每次提问就是一次调用，
 * 由服务端取该工作流 generate 节点的提示词 + 挂载的知识库作为作答依据，不走构建链路。
 *
 * 转人工：答不上来直接调既有工单系统（含按类型指派客服）。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, TextField, IconButton, Alert,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import CurrentProjectPanel from '../components/CurrentProjectPanel';
import ChatBubble from '@shared/components/ChatBubble';
import UserAvatar from '@shared/components/UserAvatar';
import EmptyState from '@shared/components/EmptyState';

const MAX_Q = 800;

export default function QaPage({ wizard, brand, user, onBack, onFeedback }) {
  const t = useT();
  const [msgs, setMsgs] = useState([]); // [{ role: 'user'|'assistant', content, error? }]
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);

  // 打开问答页 → 拉取**本版本**的历史对话。
  // 问答消息挂在 task.qaMessages（问答型不建 session），而 /api/qa 只把它当 LLM 上下文、不回传历史，
  // 所以必须单独拉一次，否则每次进来都是空白、看起来像「记录没保存」。
  // 换版本（taskId 变）会重新拉取 —— 新建版本本来就是空的，这是预期行为。
  useEffect(() => {
    const id = wizard?.taskId;
    if (!id) { setMsgs([]); return undefined; }
    let alive = true;
    api.qaMessages(id)
      .then((r) => { if (alive) setMsgs(Array.isArray(r.messages) ? r.messages : []); })
      .catch(() => { if (alive) setMsgs([]); }); // 拉取失败不阻断使用，仍能继续提问
    return () => { alive = false; };
  }, [wizard?.taskId]);

  const ask = async () => {
    const q = input.trim().slice(0, MAX_Q);
    if (!q || busy) return;
    setInput('');
    const history = msgs.slice(-8);
    setMsgs((m) => [...m, { role: 'user', content: q, ts: new Date().toISOString() }]);
    setBusy(true);
    try {
      const r = await api.askQa({ taskId: wizard.taskId, mode: wizard.type, question: q, history, description: wizard.description || '' });
      if (!r.ok) throw new Error(r.error || t('qa_fail'));
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer || t('qa_empty'), ts: new Date().toISOString() }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: '', error: e.message, ts: new Date().toISOString() }]);
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); }
  };

  const lastIsAssistant = msgs.length > 0 && msgs[msgs.length - 1].role === 'assistant';

  return (
    // 页面布局同「我的工单」：页面级工具行 + 两卡（左=当前项目，右=对话详情卡）
    <Box>
      {/* 页面级工具行（卡外，全宽） */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={onBack}>{t('w_back')}</Button>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="outlined" color="secondary"
          startIcon={<SupportAgentOutlinedIcon />} onClick={onFeedback}>
          {t('qa_to_human')}
        </Button>
      </Stack>

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
      <CurrentProjectPanel
        title={t('chat_cur_project')}
        name={wizard.project_name || wizard.projectName || t('new_project')}
        description={wizard.description || t('home_no_desc')}
        badge={t('chat_now')}
      />
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>

      <Paper
        elevation={0}
        sx={(th) => ({
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: th.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
          borderRadius: '16px', overflow: 'hidden',
          height: { xs: 'auto', md: 'calc(100vh - 200px)' }, minHeight: 420,
          display: 'flex', flexDirection: 'column',
        })}
      >
        {/* 头部（不随对话滚动，工单同款）：标题 / 描述 / AI 客服行 */}
        <Box sx={{ px: 2, pt: 1.5, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.25 }}>
            <Typography sx={{ fontSize: 18, fontWeight: 700 }}>
              {wizard.typeName || wizard.type}
            </Typography>
            <Chip size="small" variant="outlined" color="secondary" label={t('flow_answer')} />
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {t('qa_subtitle')}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            <UserAvatar name={t('qa_ai_name')} size={22} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{t('qa_ai_name')}</Typography>
          </Stack>
        </Box>

        {/* 对话流（内部滚动，工单同款） */}
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 2.5, bgcolor: 'background.paper' }}>
          {msgs.length === 0 && (
            <EmptyState
              icon={<SmartToyOutlinedIcon sx={{ fontSize: 44, color: 'text.disabled', mb: 1 }} />}
              title={t('qa_empty_title')}
              desc={t('qa_empty_sub')}
            />
          )}

          <Stack spacing={1.75}>
            {msgs.map((m, i) => (
              <ChatBubble
                key={i}
                side={m.role === 'user' ? 'user' : 'admin'}
                name={m.role === 'user' ? (user?.username || t('fb_me')) : t('qa_ai_name')}
                time={m.ts ? new Date(m.ts).toLocaleString('zh-CN') : ''}
                avatar={m.role === 'user' ? user?.avatarUrl : undefined}
                brand={brand}
              >
                {m.error ? (
                  <Typography variant="body2" color="error.main">{m.error}</Typography>
                ) : (
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.content}</Typography>
                )}
              </ChatBubble>
            ))}
            {busy && (
              <ChatBubble side="admin" name={t('qa_ai_name')} brand={brand}>
                <Typography variant="body2" color="text.secondary">{t('qa_thinking')}</Typography>
              </ChatBubble>
            )}
          </Stack>
          <Box ref={endRef} />
        </Box>

        {/* 输入区 */}
        <Box sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
          {lastIsAssistant && !busy && (
            <Alert severity="info" icon={<SupportAgentOutlinedIcon fontSize="inherit" />}
              sx={{ mb: 1.25, py: 0.25 }}
              action={
                <Button size="small" color="secondary" onClick={onFeedback}>{t('qa_to_human')}</Button>
              }>
              {t('qa_no_answer_hint')}
            </Alert>
          )}
          <Stack direction="row" spacing={1} alignItems="flex-end">
            <TextField
              multiline maxRows={4} size="small" fullWidth
              placeholder={t('qa_placeholder')}
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, MAX_Q))}
              onKeyDown={onKeyDown}
              disabled={busy}
              inputProps={{ maxLength: MAX_Q }}
            />
            <Button
              variant="contained" sx={{ whiteSpace: 'nowrap' }}
              disabled={busy || !input.trim()}
              onClick={ask}
            >
              {t('qa_send')}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
            {t('qa_scope_hint')}
          </Typography>
        </Box>
      </Paper>
      </Box>
      </Box>
    </Box>
  );
}
