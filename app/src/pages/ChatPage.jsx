/**
 * pickai.work · S1.1 前端 · A2 多轮引导式对话页
 * 交互：AI 逐题提问（打字机效果）→ 选项点击 / 多选确认 / 自由输入 → 回退上一步 → 收敛进摘要
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, TextField, Chip, Stack,
  LinearProgress, IconButton, Tooltip, Alert, Avatar, CircularProgress,
} from '@mui/material';
import UndoRounded from '@mui/icons-material/UndoRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import UserAvatar from '@shared/components/UserAvatar';
import CurrentProjectPanel from '../components/CurrentProjectPanel';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from '../components/ui';

const SECTION_KEY = { func: 'chat_sec_func', user: 'chat_sec_user', tech: 'chat_sec_tech', brainstorm: 'chat_sec_brain' };

export default function ChatPage({ wizard, brand, user, onDone, onBack }) {
  const t = useT();
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);   // {role, kind, text, question?}
  const [pending, setPending] = useState(null);   // 当前待答问题
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState(false);  // AI 出题失败（用户点「重新连接 AI」重试）
  const [progress, setProgress] = useState({ total: 0, done: 0, section: 'func' });
  const [error, setError] = useState(null);
  const listRef = useRef(null);   // 消息区容器（监听高度变化自动贴底）
  const bottomRef = useRef(null);
  const initRef = useRef(null);   // 建会话请求只发一次（StrictMode 下 effect 会双跑）

  // 初始化：创建会话 → 第一题
  useEffect(() => {
    // React.StrictMode 下 effect 会 mount→cleanup→mount 跑两次。若直接发两次请求，会多建一条
    // 空会话（DB 垃圾数据）；若用 ref 直接 return，第二次 effect 拿到的是已置 false 的 alive，
    // 结果被丢弃 → 页面永远空白。故把「请求」缓存起来，只发一次、两次 effect 各自消费结果。
    // 本页每次进入都是新实例（App 侧用 key={chatSeq} 重置），缓存不会跨会话串味。
    if (!initRef.current) {
      initRef.current = api.createSession({
        nickname: wizard.nickname,
        project_name: wizard.project_name,
        description: wizard.description || '',
        type: wizard.type,
        template_id: wizard.template_id,
        type_name: wizard.typeName,
        // 上传文档入口：抽取文本随会话携带
        doc_text: wizard.docText,
        doc_name: wizard.docName,
        // 继续迭代：原任务 ID（服务端据此注入原项目上下文 + 需求基线）
        iterateOf: wizard.iterateOf,
        // v3：用户选定的产出物形态（交付格式；服务端在 build 时快照到 task.artifact）
        output: wizard.output,
        // 归属账号由服务端从登录 token 写入（安全 P0 · C-1），前端不再传 username
      });
    }
    let alive = true;
    initRef.current
      .then((res) => {
        if (!alive) return;
        setSessionId(res.sessionId);
        applyResult(res);
      })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 自动滚底：监听消息区高度变化（新消息/选项渲染/打字机撑高都会触发）
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      // 桌面：Paper 固定高 → 滚**消息区自身**；小屏：Paper 高自适应 → 整页滚动。两者都做，互不冲突。
      if (el) el.scrollTop = el.scrollHeight;
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 把服务端结果渲染进消息流
  const applyResult = (res) => {
    const news = [];
    for (const n of res.notices || []) news.push({ role: 'ai', kind: 'notice', text: n });
    if (res.kind === 'done') {
      news.push({ role: 'ai', kind: 'done', text: res.closing || t('chat_done') });
      setMessages((m) => [...m, ...news]);
      setProgress({ total: res.progress.total, done: res.progress.total, section: 'tech' });
      // summaryError：模型连接中断导致 AI 摘要没生成出来 → 摘要页就地报错 + 重试（不兜底）
      onDone(res.answerJson, sessionId, res.summaryView || null, res.summaryError || null);
    } else if (res.kind === 'ai_error') {
      // AI 出题失败：不切换任何题目，提示后由用户点「重新连接 AI」重试（进度已保存）
      news.push({ role: 'ai', kind: 'blocked', text: res.text });
      setMessages((m) => [...m, ...news]);
      setAiError(true);
      setProgress(res.progress);
    } else if (res.question) {
      setAiError(false);
      news.push({ role: 'ai', kind: 'question', text: res.question.text, question: res.question });
      setMessages((m) => [...m, ...news]);
      setPending(res.question);
      setProgress(res.progress);
    }
    setBusy(false);
  };

  // 重新连接 AI（出题失败后手动重试；空 answer = 服务端直接重新出题，进度不丢）
  const retryAi = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.sendAnswer(sessionId, { answer: {} });
      applyResult(res);
    } catch (e) {
      setBusy(false);
      setError(e.message);
    }
  };

  // 提交答案
  const answer = async (value, raw) => {
    const q = pending;
    if (!q || busy) return;
    const userText = describeAnswer(t, q, value, raw);
    setMessages((m) => [...m, { role: 'user', kind: 'user', text: userText }]);
    setPending(null);
    setBusy(true);
    try {
      const res = await api.sendAnswer(sessionId, { questionId: q.id, value, raw });
      if (res.kind === 'blocked') {
        // 违规输入拦截：不消耗问题，重新显示该题
        setMessages((m) => [...m, { role: 'ai', kind: 'blocked', text: res.text }]);
        setPending(q);
        setBusy(false);
      } else {
        applyResult(res);
      }
    } catch (e) {
      // 请求失败（网络断 / 请求超时 / 服务端 5xx）：**也要让「重新连接 AI」出现** ——
      // 否则用户只看到一条错误提示、无从下一步（2026-10-16 修复）。
      // 题目一并还原（用户可重答），重连按钮同时可达（重连 = 空答案让服务端重新出题）。
      setPending(q);
      setAiError(true);
      setBusy(false);
      setError(e.message);
    }
  };

  // 回退上一步
  const goUndo = async () => {
    if (busy || !sessionId) return;
    setBusy(true);
    try {
      const res = await api.undo(sessionId);
      if (res.kind === 'undone') {
        // 删掉最后一条 user 消息及其后的 AI 消息，重新显示问题
        setMessages((m) => {
          const lastUser = m.map((x) => x.role).lastIndexOf('user');
          return lastUser >= 0 ? m.slice(0, lastUser) : m;
        });
        setPending(null);
        applyResult(res);
      } else {
        setBusy(false);
      }
    } catch (e) {
      setBusy(false);
      setError(e.message);
    }
  };

  // 重新开始（清空会话，回向导）
  const restart = () => onBack();

  // 左栏只展示「当前正在对话的这一个项目」（名称 + 描述），不列其他项目

  const canUndo = messages.some((m) => m.role === 'user');

  const curName = wizard.project_name || wizard.projectName || '';
  const CARD = (t) => ({
    bgcolor: 'background.paper',
    border: '1px solid',
    borderColor: t.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
    borderRadius: '16px',
  });

  return (
    // 两栏（同工单页骨架）：左=项目列表（名称+描述，当前项目高亮），右=聊天对话框
    <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
      {/* 左：当前项目（工单风条目） */}
      <CurrentProjectPanel
        title={t('chat_cur_project')}
        name={curName || t('new_project')}
        description={wizard.description || t('home_no_desc')}
        badge={t('chat_now')}
      />

      {/* 右：聊天对话框（原白卡，撑满剩余宽度） */}
      <Paper
        elevation={0}
        sx={(t) => ({
          ...CARD(t),
          flex: 1, minWidth: 0,
          p: { xs: 2, md: 3 },
          height: { xs: 'auto', md: 'calc(100vh - 200px)' }, minHeight: 420,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        })}
      >
      {/* 进度区（融进白卡，去边框） */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('chat_current')}<b style={{ color: '#FF6633' }}>{t(SECTION_KEY[progress.section] || 'chat_sec_func')}</b>
          <span style={{ marginLeft: 12 }}>
            {/* 只报「已问多少题」，不显示总数（用户 2026-10-11 要求去掉「/ 总数」） */}
            {t('chat_asked', { done: Math.min(progress.done, progress.total) })}
          </span>
        </Typography>
        <Stack direction="row" spacing={1}>
          <Tooltip title={t('chat_tip_undo')}>
            <span>
              <IconButton size="small" disabled={!canUndo || busy} onClick={goUndo}>
                <UndoRounded fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('chat_tip_restart')}>
            <IconButton size="small" onClick={restart}>
              <RefreshRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>
      <LinearProgress
        variant="determinate"
        value={progress.total ? (progress.done / progress.total) * 100 : 0}
        sx={{ height: 6, borderRadius: 3, mb: 2.5 }}
      />

      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 消息流：**必须可滚动** —— 父 Paper 是「固定高 + overflow:hidden」，这里若不给 overflowY
          则超出部分被直接裁掉（用户 2026-10-11 反馈「对话框缺上下滑动，后面内容看不到」）。
          `minHeight: 0` 是 flex 子项能被压缩（进而触发滚动）的前提：默认 min-height:auto 会被内容撑开。 */}
      <Box ref={listRef} sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {messages.map((m, i) => (
          <MessageBubble key={i} msg={m} brand={brand} user={user} onAnswer={answer} busy={busy} />
        ))}
        {pending && (
          <QuestionBox question={pending} brand={brand} onAnswer={answer} busy={busy} />
        )}
        {/* AI/网络失败：显示「重新连接 AI」重试按钮（进度已保存，不丢答案）
            ⚠️ 条件**不含 `!pending`** —— 请求失败时题目会被还原（用户可重答），
               此时若还要求 pending 为空，按钮就永远不出现（2026-10-16 修复）。 */}
        {aiError && !busy && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <Button variant="contained" onClick={retryAi}>{t('chat_reconnect')}</Button>
          </Box>
        )}
        {/* AI 响应可能较慢：给明确的「思考中」反馈，避免用户以为卡住 */}
        {busy && <ThinkingBubble brand={brand} />}
      </Box>
      </Paper>
    </Box>
  );
}

// ---- 用户答案的展示文本 ----
function describeAnswer(t, q, value, raw) {
  const suppl = raw && raw.trim() ? t('chat_suppl', { text: raw.trim() }) : '';
  if (q.value === 'multi') {
    const labels = (q.options || []).filter((o) => (value || []).includes(o.key)).map((o) => o.label);
    return `${labels.join('、') || t('chat_notchosen')}${suppl}`;
  }
  if (q.value === 'free') {
    return raw && raw.trim() ? raw.trim() : t('chat_skipped');
  }
  const opt = (q.options || []).find((o) => o.key === value);
  return `${opt ? opt.label : value}${suppl}`;
}

// ---- 会话头像：左侧 AI = 平台 logo；右侧用户 = 自定义头像（默认首字母） ----
function ChatAvatar({ side, brand, user }) {
  if (side === 'user') {
    return (
      <UserAvatar user={user} size={32} fontSize={13} name={user?.username || '友'} sx={{ fontWeight: 400 }} />
    );
  }
  return (
    <Avatar
      src={brand?.app_logo || '/api/uploads/logo.png'}
      variant="rounded"
      sx={{ width: 32, height: 32, borderRadius: '8px', bgcolor: 'background.default', flexShrink: 0 }}
    >
      J
    </Avatar>
  );
}

// ---- 单条 AI 消息气泡 ----
function MessageBubble({ msg, brand, user, onAnswer, busy }) {
  if (msg.kind === 'user') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-end', gap: 1 }}>
        <Paper elevation={0} sx={(t) => ({
          maxWidth: '78%', px: 2, py: 1.2,
          // 暗色：深灰底浅字；浅色：米黄底深字
          ...(t.palette.mode === 'dark'
            ? { bgcolor: '#2E343D', color: '#E5E7EB' }
            : { bgcolor: '#FEF3C7', color: '#1F2937' }),
          borderRadius: '14px 14px 4px 14px',
        })}>
          <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>{msg.text}</Typography>
        </Paper>
        <ChatAvatar side="user" user={user} />
      </Box>
    );
  }
  if (msg.kind === 'blocked') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1 }}>
        <ChatAvatar side="ai" brand={brand} />
        <Alert severity="warning" sx={{ maxWidth: '85%', whiteSpace: 'pre-wrap' }}>{msg.text}</Alert>
      </Box>
    );
  }
  if (msg.kind === 'done') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1 }}>
        <ChatAvatar side="ai" brand={brand} />
        <Paper elevation={0} sx={(t) => ({
          maxWidth: '85%', px: 2, py: 1.5,
          ...(t.palette.mode === 'dark'
            ? { bgcolor: 'rgba(74,222,128,0.12)', color: '#86EFAC' }
            : { bgcolor: 'success.light', color: '#14532D' }),
          borderRadius: '14px 14px 14px 4px',
        })}>
          <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>✅ {msg.text}</Typography>
        </Paper>
      </Box>
    );
  }
  // notice / question
  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1 }}>
      <ChatAvatar side="ai" brand={brand} />
      <Paper elevation={0} sx={(t) => ({
        maxWidth: '85%', px: 2, py: 1.2,
        // 暗色：深灰底（浅字由主题继承）；浅色：浅灰底深字
        ...(t.palette.mode === 'dark'
          ? { bgcolor: '#232830', color: '#D1D5DB' }
          : { bgcolor: '#F5F6F7', color: '#1F2937' }),
        borderRadius: '14px 14px 14px 4px',
      })}>
        <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>{msg.text}</Typography>
      </Paper>
    </Box>
  );
}

// ---- 当前问题的作答区 ----
/**
 * AI 思考中的占位气泡（AI 响应有时较慢，给明确反馈，避免用户以为界面卡住）
 * 样式与 AI 消息气泡保持一致（左对齐 + 头像 + 圆角尾巴）
 */
function ThinkingBubble({ brand }) {
  const t = useT();
  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'center', gap: 1 }}>
      <ChatAvatar side="ai" brand={brand} />
      <Paper elevation={0} sx={(th) => ({
        px: 2, py: 1.2,
        bgcolor: th.palette.mode === 'dark' ? '#2E343D' : '#FFFFFF',
        border: '1px solid',
        borderColor: th.palette.mode === 'dark' ? '#343A45' : '#E8ECF2',
        borderRadius: '14px 14px 14px 4px',
      })}>
        <Stack direction="row" spacing={1} alignItems="center">
          <CircularProgress size={13} thickness={5} />
          <Typography variant="body2" color="text.secondary">{t('chat_thinking')}</Typography>
        </Stack>
      </Paper>
    </Box>
  );
}

function QuestionBox({ question, brand, onAnswer, busy }) {
  const t = useT();
  const [typed, setTyped] = useState(false);
  const [selected, setSelected] = useState([]);
  const [extra, setExtra] = useState('');
  const [freeText, setFreeText] = useState('');

  // 新问题到达时重置
  useEffect(() => {
    setTyped(false);
    setSelected([]);
    setExtra('');
    setFreeText('');
  }, [question?.id]);

  const opts = question.options || [];
  const isMulti = question.value === 'multi';
  const isFree = question.value === 'free';

  const toggle = (key) => {
    setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  };

  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1 }}>
      <ChatAvatar side="ai" brand={brand} />
      <Paper elevation={0} sx={{ maxWidth: '88%', minWidth: { xs: '100%', md: '70%' }, p: 2, bgcolor: 'background.paper', borderRadius: '14px 14px 14px 4px', border: '1.5px solid', borderColor: 'primary.main' }}>
        {/* 问题标题已在消息流气泡中展示，这里不再重复；仅用隐藏打字机控制选项出现时机 */}
        <Box component="span" sx={{ display: 'none' }}>
          <Typewriter text={question.text} onDone={() => setTyped(true)} />
        </Box>

        {/* 单选：点击即答 */}
        {!isFree && !isMulti && typed && (
          <Stack spacing={1}>
            {opts.map((o) => (
              <Button
                key={o.key}
                variant="outlined"
                color="primary"
                fullWidth
                sx={{ justifyContent: 'flex-start', textAlign: 'left', py: 1 }}
                disabled={busy}
                onClick={() => onAnswer(o.key, undefined)}
              >
                <Box>
                  <Typography variant="body1" sx={{ fontWeight: 600 }}>{o.label}</Typography>
                  {o.desc && <Typography variant="caption" color="text.secondary">{o.desc}</Typography>}
                </Box>
              </Button>
            ))}
          </Stack>
        )}

        {/* 多选：勾选后确认 */}
        {isMulti && typed && (
          <>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>
              {opts.map((o) => (
                <Chip
                  key={o.key}
                  label={o.label}
                  clickable
                  color={selected.includes(o.key) ? 'primary' : 'default'}
                  variant={selected.includes(o.key) ? 'filled' : 'outlined'}
                  disabled={busy}
                  onClick={() => toggle(o.key)}
                />
              ))}
            </Box>
            <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1 }}>
              <TextField
                placeholder={t('chat_extra_ph')}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && selected.length > 0 && !busy) {
                    e.preventDefault();
                    onAnswer(selected, extra);
                  }
                }}
                fullWidth
                multiline
                minRows={2}
                maxRows={4}
              />
              <Button
                variant="contained"
                disabled={selected.length === 0 || busy}
                onClick={() => onAnswer(selected, extra)}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap', alignSelf: 'center' }}
              >
                {t('chat_ok')}
              </Button>
            </Stack>
          </>
        )}

        {/* 自由输入（主色调等） */}
        {isFree && typed && (
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1 }}>
            <TextField
              placeholder={busy ? t('chat_thinking') : t('chat_free_ph')}
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !busy && freeText.trim()) {
                  e.preventDefault();
                  onAnswer(undefined, freeText);
                }
              }}
              fullWidth
              multiline
              minRows={3}
              maxRows={6}
            />
            <Button
              variant="contained"
              disabled={busy || !freeText.trim()}
              onClick={() => onAnswer(undefined, freeText)}
              sx={{ flexShrink: 0, whiteSpace: 'nowrap', alignSelf: 'center' }}
            >
              {t('chat_send')}
            </Button>
            {question.optional && (
              <Button
                variant="text"
                disabled={busy}
                onClick={() => onAnswer(undefined, '')}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap', alignSelf: 'center' }}
              >
                {t('chat_skip')}
              </Button>
            )}
          </Stack>
        )}
      </Paper>
    </Box>
  );
}

// ---- 打字机效果 ----
function Typewriter({ text, speed = 22, onDone }) {
  const [n, setN] = useState(0);
  const doneRef = useRef(false);

  useEffect(() => {
    setN(0);
    doneRef.current = false;
    if (!text) {
      doneRef.current = true;
      onDone?.();
      return;
    }
    const timer = setInterval(() => {
      setN((prev) => {
        if (prev >= text.length) {
          clearInterval(timer);
          if (!doneRef.current) {
            doneRef.current = true;
            onDone?.();
          }
          return prev;
        }
        return prev + 1;
      });
    }, speed);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const shown = text.slice(0, n);
  return (
    <span>
      {shown}
      {n < text.length && <span style={{ color: '#FF6633' }}>▍</span>}
    </span>
  );
}
