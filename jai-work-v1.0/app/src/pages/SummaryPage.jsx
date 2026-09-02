/**
 * JAI-work · S1.1 前端 · A3 需求确认摘要页
 * 展示"我将为你做什么"：应用名称 / 目标用户 / 核心功能 / 页面清单 / 技术说明
 * 可编辑：名称 + 补充说明（提交时名称经 m7.applyEdits 进入 PRD）
 */
import React, { useMemo, useState } from 'react';
import { Box, Paper, Typography, TextField, Button, Stack, Chip, Divider, Alert } from '@mui/material';
import EditNoteRounded from '@mui/icons-material/EditNoteRounded';

export default function SummaryPage({ wizard, answerJson, onBack, onNext }) {
  const [name, setName] = useState(wizard?.project_name || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const items = useMemo(() => buildItems(answerJson), [answerJson]);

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

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 应用名称（可编辑） */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <EditNoteRounded color="primary" />
          <Typography variant="h6">这个应用的名字</Typography>
        </Stack>
        <TextField
          value={name}
          onChange={(e) => setName(e.target.value)}
          fullWidth
          size="small"
          placeholder="给应用起个名字"
          sx={{ maxWidth: 420 }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          名字会用在你的需求书和交付物上，随时可改。
        </Typography>
      </Paper>

      {/* 摘要分节 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="h6" sx={{ mb: 2 }}>我理解的需求是这样，看看对不对</Typography>
        {items.map((sec, i) => (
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
      </Paper>

      {/* 补充说明 */}
      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="h6" sx={{ mb: 1 }}>还有想补充的吗？（可选）</Typography>
        <TextField
          value={note}
          onChange={(e) => setNote(e.target.value)}
          fullWidth
          multiline
          minRows={3}
          placeholder="比如：需要支持微信小程序端、希望首页有大的图片轮播……"
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          补充内容会作为开发参考一并交给 AI。
        </Typography>
      </Paper>

      {/* 操作 */}
      <Stack direction="row" spacing={2} justifyContent="flex-end">
        <Button variant="text" onClick={onBack} disabled={busy}>← 回去修改</Button>
        <Button variant="contained" size="large" onClick={submit} disabled={busy || !name.trim()}>
          没问题，生成需求书 →
        </Button>
      </Stack>
    </Box>
  );
}

// ---- answerJson → 摘要分节 ----
function buildItems(a) {
  const f = a?.func || {};
  const u = a?.user || {};
  const t = a?.tech || {};
  const raw = (x) => (x ? x.raw || x.label || x.labels?.join('、') || '' : '');
  return [
    {
      title: '这个应用',
      rows: [
        { label: '应用类型', value: a?.meta?.type_name || '' },
        { label: '核心功能', value: raw(f.F2) },
        { label: '页面清单', value: raw(f.F3) },
        { label: '内容来源', value: raw(f.F4) },
      ],
    },
    {
      title: '给谁用',
      rows: [
        { label: '目标使用者', value: raw(u.U1) },
        { label: '使用规模', value: raw(u.U2) },
        { label: '使用者水平', value: raw(u.U3) },
        { label: '主要设备', value: raw(u.U4) },
        { label: '风格偏好', value: raw(u.U5) },
      ],
    },
    {
      title: '技术说明（大白话）',
      rows: [
        { label: '放哪', value: raw(t.T1) },
        { label: '登录', value: raw(f.F11) || raw(t.T3) },
        { label: '敏感数据', value: raw(t.T2) },
        { label: '时间预期', value: raw(t.T4) },
        { label: '域名/服务器', value: raw(t.T5) },
      ],
    },
  ].filter((s) => s.rows.some((r) => r.value));
}
