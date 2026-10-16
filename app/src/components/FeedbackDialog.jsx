/**
 * pickai.work 用户端 · 提工单 · 提交弹窗
 *
 * 说明（2026-10-04 调整）：
 *   - 类型改为**横向平铺单选**，用 Chip 样式（与项目内多选/筛选的视觉语言一致）
 *   - **去掉标题字段** —— 服务端按内容自动截取生成标题（保持中台列表兼容）
 *   - **支持附件**：最多 3 个、单个 ≤ 3MB（图片 / PDF / Office / 文本 / zip）
 *   - **AI 润色**：用提交者自己的 BYOK Key；无 Key 会明确提示，绝不改用平台兜底 Key
 *   - 「我的工单」已独立成页面（pages/TicketsPage），本弹窗只负责提交
 *
 * 布局说明：弹窗高度由内容决定（不再 minHeight + flex:1 拉伸，避免底部留大片空白）。
 */
import React, { useState, useEffect } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  Typography, Alert, CircularProgress, Chip, Box, Avatar,
} from '@mui/material';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';
import AttachmentPicker from '@shared/components/AttachmentPicker';
import { useT } from '../i18n';
import { api } from '../api';
import {
  TICKET_TYPES as TYPES,
  TICKET_ATT_MAX_COUNT as ATT_MAX_COUNT,
  TICKET_ATT_MAX_MB as ATT_MAX_MB,
} from '@shared/constants/tickets';

// TYPES / 附件上限已上提公共层（shared/constants/tickets）——与工单页共用同一份，避免与后端契约漂移
const CONTENT_MAX = 4000;
const TITLE_MAX = 20;   // 与后端 ticket.cjs 的 TITLE_MAX 保持一致

export default function FeedbackDialog({ open, onClose, onSubmitted }) {
  const t = useT();
  const [type, setType] = useState('suggestion');
  const [title, setTitle] = useState('');   // 标题（选填，≤20 字；留空由服务端取内容前 8 字）
  const [content, setContent] = useState('');
  const [files, setFiles] = useState([]);
  const [polishing, setPolishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: 'success' | 'error', text }
  const [done, setDone] = useState(false); // 提交成功弹窗（只有「好的」按钮）
  // 客服选择（2026-10-05）：按当前工单类型拉可用客服；**可用客服 ≤1 时不显示选择项**（服务端自动分配）
  const [agents, setAgents] = useState([]);
  const [supportId, setSupportId] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    api.supportAgents(type)
      .then((d) => {
        if (!alive) return;
        const list = d.agents || [];
        setAgents(list);
        setSupportId(list.length > 1 ? list[0].id : ''); // >1 默认选第一位；≤1 交给服务端自动分配
      })
      .catch(() => { if (alive) { setAgents([]); setSupportId(''); } });
    return () => { alive = false; };
  }, [open, type]);

  const reset = () => { setTitle(''); setContent(''); setFiles([]); setMsg(null); };

  /** AI 润色：用提交者自己的 BYOK Key（无 Key 由服务端明确报错） */
  const polish = async () => {
    if (!content.trim()) return;
    setPolishing(true); setMsg(null);
    try {
      const r = await api.polishTicket(content.trim());
      setContent(r.content || '');
      setMsg({ type: 'success', text: t('fb_polish_ok') });
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setPolishing(false);
    }
  };

  const submit = async () => {
    if (!content.trim()) { setMsg({ type: 'error', text: t('fb_err_content') }); return; }
    setBusy(true); setMsg(null);
    try {
      await api.submitTicket({ type, title: title.trim(), content: content.trim(), attachments: files, supportId: supportId || undefined });
      reset();
      onSubmitted?.(); // 通知父级（显式回调）
      window.dispatchEvent(new Event('jai:ticket')); // 广播工单刷新事件 → 我的工单页即时刷新新单
      setDone(true);   // 弹出成功提示弹窗（只有「好的」）
      onClose();       // 反馈弹窗同步关闭
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleClose = () => { reset(); onClose(); };

  return (
    <>
    <Dialog
      open={open}
      maxWidth="md" fullWidth
      disableEscapeKeyDown
      // 防误触：点遮罩（backdrop）不关闭，只有「关闭」按钮或提交成功才关
      onClose={(e, reason) => { if (reason !== 'backdropClick') handleClose(); }}
    >
      <DialogTitle sx={{ fontWeight: 700 }}>{t('fb_title')}</DialogTitle>
      <DialogContent dividers>
        {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}

        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('fb_type')}</Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2.5 }}>
          {TYPES.map((k) => {
            const on = type === k;
            return (
              <Chip
                key={k}
                clickable
                label={t(`fb_type_${k}`)}
                color={on ? 'primary' : 'default'}
                variant={on ? 'filled' : 'outlined'}
                onClick={() => setType(k)}
                sx={{ px: 1, py: 2, fontSize: 14 }}
              />
            );
          })}
        </Stack>

        {agents.length > 1 && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('fb_choose_agent')}</Typography>
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2.5 }}>
              {agents.map((ag) => {
                const on = supportId === ag.id;
                return (
                  <Stack
                    key={ag.id}
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    onClick={() => setSupportId(ag.id)}
                    sx={{
                      cursor: 'pointer', px: 1.5, py: 1, borderRadius: 2,
                      border: '1px solid', borderColor: on ? 'primary.main' : 'divider',
                      bgcolor: on ? 'action.selected' : 'transparent',
                      '&:hover': { borderColor: 'primary.light' },
                    }}
                  >
                    <Avatar src={ag.avatarUrl || undefined} sx={{ width: 32, height: 32, fontSize: 14 }}>
                      {(ag.username || '?').slice(0, 1)}
                    </Avatar>
                    <Typography sx={{ fontSize: 14, fontWeight: on ? 700 : 500 }}>{ag.username}</Typography>
                  </Stack>
                );
              })}
            </Stack>
          </>
        )}

        <TextField
          fullWidth
          label={t('fb_f_title')} placeholder={t('fb_f_title_ph')}
          value={title} onChange={(e) => setTitle(e.target.value)}
          inputProps={{ maxLength: TITLE_MAX }}
          helperText={t('fb_title_hint', { max: TITLE_MAX })}
          sx={{ mb: 2.5 }}
        />

        <TextField
          fullWidth multiline
          minRows={12} maxRows={22}
          label={t('fb_f_content')} placeholder={t('fb_f_content_ph')}
          value={content} onChange={(e) => setContent(e.target.value)}
          inputProps={{ maxLength: CONTENT_MAX }}
          sx={{ '& .MuiInputBase-root': { alignItems: 'flex-start' } }}
        />
        {/* 提示行左内边距对齐 outlined TextField 的 label（约 14px），不贴框 */}
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 0.75, mb: 2, pl: '14px' }}>
          <Typography variant="caption" color="text.disabled">
            {t('fb_content_hint', { max: CONTENT_MAX })} {content.length}/{CONTENT_MAX}
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Button
            size="small" startIcon={<AutoFixHighRoundedIcon />}
            disabled={polishing || !content.trim()}
            onClick={polish}
          >
            {polishing ? t('fb_polishing') : t('fb_polish')}
          </Button>
        </Stack>

        <AttachmentPicker
          value={files}
          onChange={setFiles}
          upload={(name, dataUrl) => api.uploadTicketFile(name, dataUrl)}
          max={ATT_MAX_COUNT}
          maxMB={ATT_MAX_MB}
          labels={{
            add: t('fb_att_add'),
            uploading: t('fb_att_uploading'),
            hint: t('fb_att_hint', { n: ATT_MAX_COUNT, mb: ATT_MAX_MB }),
            max: t('fb_att_max', { n: ATT_MAX_COUNT }),
            big: (name) => t('fb_att_big', { name, n: ATT_MAX_MB }),
            fail: t('fb_att_fail'),
          }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={handleClose}>{t('fb_close')}</Button>
        <Button variant="contained" disabled={busy || polishing} onClick={submit}>
          {busy ? <CircularProgress size={18} color="inherit" /> : t('fb_submit')}
        </Button>
      </DialogActions>
    </Dialog>

    {/* 提交成功弹窗：只有「好的」，点击后关闭全部弹窗 */}
    <Dialog open={done} maxWidth="xs" fullWidth disableEscapeKeyDown
      onClose={(e, reason) => { if (reason !== 'backdropClick') setDone(false); }}>
      <DialogContent sx={{ pt: 3 }}>
        <Typography variant="body1" sx={{ textAlign: 'center', py: 1 }}>{t('fb_submitted')}</Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, justifyContent: 'center' }}>
        <Button variant="contained" onClick={() => { setDone(false); reset(); }}>{t('btn_ok')}</Button>
      </DialogActions>
    </Dialog>
    </>
  );
}
