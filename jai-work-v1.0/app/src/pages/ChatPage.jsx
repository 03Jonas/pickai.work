/**
 * JAI-work · S1.1 前端 · A2 多轮引导式对话页
 * 交互：AI 逐题提问（打字机效果）→ 选项点击 / 多选确认 / 自由输入 → 回退上一步 → 收敛进摘要
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, TextField, Chip, Stack,
  LinearProgress, IconButton, Tooltip, Alert,
} from '@mui/material';
import UndoRounded from '@mui/icons-material/UndoRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { api, getStoredUser } from '../api';

const SECTION_NAME = { func: '功能需求', user: '用户画像', tech: '技术架构' };

export default function ChatPage({ wizard, onDone, onBack }) {
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);   // {role, kind, text, question?}
  const [pending, setPending] = useState(null);   // 当前待答问题
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ total: 0, done: 0, section: 'func' });
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);

  // 初始化：创建会话 → 第一题
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.createSession({
          nickname: wizard.nickname,
          project_name: wizard.project_name,
          type: wizard.type,
          template_id: wizard.template_id,
          type_name: wizard.typeName,
          // 登录后任务归属账号（server 侧 /api/my/tasks 按此过滤）
          username: getStoredUser()?.username || undefined,
        });
        if (!alive) return;
        setSessionId(res.sessionId);
        applyResult(res);
      } catch (e) {
        if (alive) setError(e.message);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 自动滚底
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, pending]);

  // 把服务端结果渲染进消息流
  const applyResult = (res) => {
    const news = [];
    for (const n of res.notices || []) news.push({ role: 'ai', kind: 'notice', text: n });
    if (res.kind === 'done') {
      news.push({ role: 'ai', kind: 'done', text: '需求我已经理清楚了！去确认一下摘要吧。' });
      setMessages((m) => [...m, ...news]);
      setProgress({ total: res.progress.total, done: res.progress.total, section: 'tech' });
      onDone(res.answerJson, sessionId);
    } else if (res.question) {
      news.push({ role: 'ai', kind: 'question', text: res.question.text, question: res.question });
      setMessages((m) => [...m, ...news]);
      setPending(res.question);
      setProgress(res.progress);
    }
    setBusy(false);
  };

  // 提交答案
  const answer = async (value, raw) => {
    const q = pending;
    if (!q || busy) return;
    const userText = describeAnswer(q, value, raw);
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
      setPending(q);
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

  const canUndo = messages.some((m) => m.role === 'user');

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      {/* 进度条 */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, bgcolor: 'background.paper' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
          <Typography variant="body2" color="text.secondary">
            当前环节：<b style={{ color: '#FF6633' }}>{SECTION_NAME[progress.section] || '功能需求'}</b>
            <span style={{ marginLeft: 12 }}>
              已问 {Math.min(progress.done, progress.total)} / {progress.total} 题
            </span>
          </Typography>
          <Stack direction="row" spacing={1}>
            <Tooltip title="回退上一步">
              <span>
                <IconButton size="small" disabled={!canUndo || busy} onClick={goUndo}>
                  <UndoRounded fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="回到向导重新开始">
              <IconButton size="small" onClick={restart}>
                <RefreshRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>
        <LinearProgress
          variant="determinate"
          value={progress.total ? (progress.done / progress.total) * 100 : 0}
          sx={{ height: 6, borderRadius: 3 }}
        />
      </Paper>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}

      {/* 消息流 */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, minHeight: 420 }}>
        {messages.map((m, i) => (
          <MessageBubble
            key={i}
            msg={m}
            onAnswer={answer}
            busy={busy}
            onGoSummary={() => {}}
          />
        ))}
        {pending && (
          <QuestionBox question={pending} onAnswer={answer} busy={busy} />
        )}
        <div ref={bottomRef} />
      </Box>
    </Box>
  );
}

// ---- 用户答案的展示文本 ----
function describeAnswer(q, value, raw) {
  if (q.value === 'multi') {
    const labels = (q.options || []).filter((o) => (value || []).includes(o.key)).map((o) => o.label);
    const extra = raw && raw.trim() ? `（补充：${raw.trim()}）` : '';
    return `${labels.join('、') || '（未选）'}${extra}`;
  }
  if (q.value === 'free') {
    return raw && raw.trim() ? raw.trim() : '（跳过）';
  }
  const opt = (q.options || []).find((o) => o.key === value);
  const extra = raw && raw.trim() ? `（补充：${raw.trim()}）` : '';
  return `${opt ? opt.label : value}${extra}`;
}

// ---- 单条 AI 消息气泡 ----
function MessageBubble({ msg, onAnswer, busy }) {
  if (msg.kind === 'user') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Paper sx={{ maxWidth: '78%', px: 2, py: 1.2, bgcolor: 'primary.main', color: '#fff', borderRadius: '14px 14px 4px 14px' }}>
          <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>{msg.text}</Typography>
        </Paper>
      </Box>
    );
  }
  if (msg.kind === 'blocked') {
    return (
      <Alert severity="warning" sx={{ maxWidth: '85%', whiteSpace: 'pre-wrap' }}>{msg.text}</Alert>
    );
  }
  if (msg.kind === 'done') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
        <Paper sx={(t) => ({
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
    <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
      <Paper sx={{ maxWidth: '85%', px: 2, py: 1.2, bgcolor: 'background.paper', borderRadius: '14px 14px 14px 4px', border: '1px solid', borderColor: 'divider' }}>
        <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>{msg.text}</Typography>
      </Paper>
    </Box>
  );
}

// ---- 当前问题的作答区 ----
function QuestionBox({ question, onAnswer, busy }) {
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
    <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
      <Paper sx={{ maxWidth: '88%', p: 2, bgcolor: 'background.paper', borderRadius: '14px 14px 14px 4px', border: '1.5px solid', borderColor: 'primary.main' }}>
        <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', mb: 1.5, fontWeight: 500 }}>
          <Typewriter text={question.text} onDone={() => setTyped(true)} />
        </Typography>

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
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
              <TextField
                size="small"
                placeholder="还有其他想加的？可补充（可选）"
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                fullWidth
              />
              <Button variant="contained" disabled={selected.length === 0 || busy} onClick={() => onAnswer(selected, extra)}>
                确定
              </Button>
            </Stack>
          </>
        )}

        {/* 自由输入（主色调等） */}
        {isFree && typed && (
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <TextField
              size="small"
              placeholder="直接输入，例如：粉紫"
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              fullWidth
            />
            <Button variant="contained" disabled={busy || !freeText.trim()} onClick={() => onAnswer(undefined, freeText)}>
              发送
            </Button>
            {question.optional && (
              <Button variant="text" disabled={busy} onClick={() => onAnswer(undefined, '')}>
                跳过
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
