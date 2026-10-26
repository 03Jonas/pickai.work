/**
 * 问答对话面板（T27.6 / T27.7 / T27.8）：从 QaPage 抽出的「头部 + 对话流 + 输入区」
 *
 * 抽出的原因：同一块对话要在两处出现 ——
 *   ① 独立问答页 QaPage（整页一张卡，`height` 传具体值）
 *   ② 首页「项目管理中心」右栏（点问答型版本 → 直接在这里聊，`height` 不传 → flex 撑满父容器）
 * 一份实现两处复用，避免两份对话逻辑各自演化（问答页能发、内嵌那份不能发这类漂移）。
 *
 * 与「需求对话」的区别：那是**立项阶段**的澄清（AI 问、用户答，一次性，产出需求）；
 * 这里是**使用阶段**的问答（用户问、AI 答，可一直用下去）—— 每次提问就是一次调用，
 * 由服务端取该工作流 generate 节点的提示词 + 挂载的知识库作为作答依据，不走构建链路。
 *
 * 数据：进面板拉 `api.qaMessages(taskId)` 历史（消息挂在 task.qaMessages，/api/qa 只当上下文不回传）；
 * 换版本（taskId 变）重新拉 —— 新建版本本来就是空的，属预期行为。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Typography, Button, Stack, Chip, TextField, Alert, IconButton, Tooltip, CircularProgress,
} from '@mui/material';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { api } from '../api';
import useEnterSend from '@shared/hooks/useEnterSend';
import { useT } from '../i18n';
import ChatBubble from '@shared/components/ChatBubble';
import { MONO_FAMILY } from '@shared/theme';
import UserAvatar from '@shared/components/UserAvatar';
import EmptyState from '@shared/components/EmptyState';
import { PROJECT_DESC_MAX } from './ui';

const MAX_Q = 800;

export default function QaPanel({
  taskId, mode, typeName, description = '', badge,
  brand, user, onFeedback, height,
  // full = 独立问答页的完整头部（工作流名 / 形态标签 / AI 身份行）
  // desc = 首页右栏：这些信息左中栏已有，属重复 → 头部换成**项目描述**
  headerMode = 'full',
  // desc 模式下传了才给编辑按钮（保存由父组件落库，返回 Promise<boolean> 决定是否退出编辑态）
  onSaveDescription,
  // bare = 无框模式（2026-10-12）：嵌在已有卡片里（首页右栏）时不再自带边框与分隔线，避免「框中框」
  bare = false,
}) {
  const t = useT();
  const [msgs, setMsgs] = useState([]); // [{ role: 'user'|'assistant', content, error? }]
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [descDraft, setDescDraft] = useState(null); // null = 描述非编辑态
  const [descBusy, setDescBusy] = useState(false);
  const endRef = useRef(null);

  // 面板内提问可能跨版本（右栏切版本不卸载组件）→ 记录当前 taskId，回来时对不上就丢弃结果
  const curIdRef = useRef(taskId);
  useEffect(() => { curIdRef.current = taskId; }, [taskId]);

  // 打开 / 换版本 → 拉取**本版本**的历史对话
  useEffect(() => {
    if (!taskId) { setMsgs([]); return undefined; }
    let alive = true;
    api.qaMessages(taskId)
      .then((r) => { if (alive) setMsgs(Array.isArray(r.messages) ? r.messages : []); })
      .catch(() => { if (alive) setMsgs([]); }); // 拉取失败不阻断使用，仍能继续提问
    return () => { alive = false; };
  }, [taskId]);

  // 切版本：清空输入框、等待态与描述草稿
  // （描述草稿必须清 —— 否则在 A 版本写了一半、切到 B 版本再保存，会把草稿写到 B 头上）
  useEffect(() => { setInput(''); setBusy(false); setDescDraft(null); }, [taskId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);

  const ask = async () => {
    const q = input.trim().slice(0, MAX_Q);
    if (!q || busy) return;
    const myId = taskId;
    setInput('');
    const history = msgs.slice(-8);
    setMsgs((m) => [...m, { role: 'user', content: q, ts: new Date().toISOString() }]);
    setBusy(true);
    try {
      const r = await api.askQa({ taskId, mode, question: q, history, description });
      if (curIdRef.current !== myId) return; // 等待期间切了版本 → 结果作废，不污染新版本
      if (!r.ok) throw new Error(r.error || t('qa_fail'));
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer || t('qa_empty'), ts: new Date().toISOString() }]);
    } catch (e) {
      if (curIdRef.current !== myId) return;
      setMsgs((m) => [...m, { role: 'assistant', content: '', error: e.message, ts: new Date().toISOString() }]);
    } finally {
      if (curIdRef.current === myId) setBusy(false);
    }
  };

  // 回车发送（Shift+Enter 换行；输入法组合中不触发）—— 公共 hook
  const onKeyDown = useEnterSend(true, ask);

  const lastIsAssistant = msgs.length > 0 && msgs[msgs.length - 1].role === 'assistant';

  return (
    <Box
      sx={(th) => ({
        // bare（嵌在首页右栏卡片内）时不另铺白底：底色与透明度统一由外层右栏一处承担，
        // 否则调低右栏不透明度时这里会留一块实色、显出「这块透那块实」的割裂
        bgcolor: bare ? 'transparent' : 'background.paper',
        border: bare ? 'none' : '1px solid',
        borderColor: th.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
        borderRadius: bare ? 0 : '16px', overflow: 'hidden',
        display: 'flex', flexDirection: 'column', minHeight: 360,
        // 传了 height → 独立页固定高；没传 → 撑满父容器（首页右栏）
        ...(height ? { height } : { flex: 1, minHeight: 0 }),
      })}
    >
      {/* 头部（不随对话滚动，工单同款）：独立页=工作流名/形态标签/AI 身份行；
          首页右栏=项目描述（工作流名与形态在左中栏已可见，再重复一遍纯属占位） */}
      {headerMode === 'desc' ? (
        <Box sx={{ px: 2, pt: 1.5, pb: 1.5, borderBottom: bare ? 'none' : '1px solid', borderColor: 'divider', flexShrink: 0 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
            <Typography variant="subtitle2" color="primary" sx={{ fontWeight: 700 }}>
              {t('proj_desc_t')}
            </Typography>
            {/* 编辑入口：与右栏版本详情里的描述块一致（父组件不传回调时不给按钮） */}
            {onSaveDescription && descDraft === null && (
              <Tooltip title={t('proj_edit')}>
                <IconButton size="small" onClick={() => setDescDraft(description)}>
                  <EditOutlinedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Stack>

          {descDraft !== null ? (
            <>
              <TextField
                size="small" fullWidth multiline minRows={2} autoFocus
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value.slice(0, PROJECT_DESC_MAX))}
                placeholder={t('proj_desc_ph')}
                inputProps={{ maxLength: PROJECT_DESC_MAX }}
                helperText={`${t('proj_desc_max', { n: PROJECT_DESC_MAX })}  ${descDraft.length}/${PROJECT_DESC_MAX}`}
              />
              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <Button
                  size="small" variant="contained" disabled={descBusy}
                  onClick={async () => {
                    setDescBusy(true);
                    const ok = await onSaveDescription(descDraft);
                    setDescBusy(false);
                    if (ok) setDescDraft(null); // 保存失败留在编辑态，便于改了再存
                  }}
                >
                  {t('proj_save')}
                </Button>
                {/* 取消类按钮统一 text 变体 → 橙色文字（确定类才用青绿实心） */}
                <Button size="small" variant="text" disabled={descBusy} onClick={() => setDescDraft(null)}>
                  {t('proj_cancel')}
                </Button>
              </Stack>
            </>
          ) : (
            <Typography
              variant="body2"
              color={description ? 'text.primary' : 'text.disabled'}
              sx={{
                lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                maxHeight: 84, overflowY: 'auto',   // 描述过长时内部滚动，不挤压对话区
              }}
            >
              {description || t('proj_desc_empty')}
            </Typography>
          )}
        </Box>
      ) : (
      <Box sx={{ px: 2, pt: 1.5, pb: 1.5, borderBottom: bare ? 'none' : '1px solid', borderColor: 'divider', flexShrink: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.25 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 700 }} noWrap>
            {typeName || mode}
          </Typography>
          <Chip size="small" variant="outlined" color="secondary" label={t('flow_answer')} />
          {badge && (
            <Chip size="small" label={badge} sx={{ fontFamily: MONO_FAMILY, fontWeight: 700 }} />
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          {t('qa_subtitle')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <UserAvatar name={t('qa_ai_name')} size={22} />
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{t('qa_ai_name')}</Typography>
        </Stack>
      </Box>
      )}

      {/* 对话流（内部滚动，工单同款） */}
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 2.5, bgcolor: 'background.paper' }}>
        {msgs.length === 0 && (
          <EmptyState
            icon={<SmartToyOutlinedIcon sx={{ fontSize: 44, color: 'text.disabled', mb: 1 }} />}
            title={t('qa_empty_title')}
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
              {/* 加载动画：纯文字容易被误读成「卡住了」（用户 2026-10-17 要求）——MUI 原生 CircularProgress */}
              <Stack direction="row" spacing={1} alignItems="center">
                <CircularProgress size={13} thickness={5} color="inherit" sx={{ color: 'text.secondary' }} />
                <Typography variant="body2" color="text.secondary">{t('qa_thinking')}</Typography>
              </Stack>
            </ChatBubble>
          )}
        </Stack>
        <Box ref={endRef} />
      </Box>

      {/* 输入区 */}
      <Box sx={{ p: 1.5, borderTop: bare ? 'none' : '1px solid', borderColor: 'divider', bgcolor: bare ? 'transparent' : 'background.paper', flexShrink: 0 }}>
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
    </Box>
  );
}
