/**
 * JAI-work 用户端 · 消息中心
 *
 * 两类消息（合并成一个消息流，按时间倒序）：
 *   ① 工单消息：中台管理员对我工单的回复 / 状态变化（点「查看工单」跳我的工单页）
 *   ② 公告消息：中台定向推送的公告（富文本，点开阅读后标记已读）
 *
 * 未读口径：公告 = announcement_reads 未读；工单 = 工单接口的 unread 标记。
 * SSE：中台发布/撤回公告时 App 层收到推送 → 广播 'jai:announcement' → 本页自动刷新。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, IconButton, Tooltip, CircularProgress, Divider,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import ErrorAlert from '@shared/components/ErrorAlert';

export default function MessagesPage({ onBack, onGoTickets }) {
  const t = useT();
  const [announcements, setAnnouncements] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [expanded, setExpanded] = useState(null); // 展开阅读的公告 id

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [a, tk] = await Promise.all([api.myAnnouncements(), api.myTickets()]);
      setAnnouncements(a.announcements || []);
      setTickets(tk.tickets || []);
      setErr('');
    } catch (e) {
      if (!silent) setErr(e.message);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const onEvt = () => load(true);
    window.addEventListener('jai:announcement', onEvt);
    window.addEventListener('jai:ticket', onEvt);
    return () => {
      window.removeEventListener('jai:announcement', onEvt);
      window.removeEventListener('jai:ticket', onEvt);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openAnnouncement = async (a) => {
    setExpanded((cur) => (cur === a.id ? null : a.id));
    if (!a.read) {
      try {
        await api.readAnnouncement(a.id);
        setAnnouncements((list) => list.map((x) => (x.id === a.id ? { ...x, read: true } : x)));
      } catch { /* 标记失败不影响阅读 */ }
    }
  };

  // 消息流：公告 + 工单未读回复，按时间倒序
  const feed = useMemo(() => {
    const items = [];
    for (const a of announcements) {
      items.push({ kind: 'announcement', at: a.createdAt, data: a });
    }
    for (const tk of tickets) {
      for (const c of (tk.comments || [])) {
        if (c.author_role !== 'admin') continue;
        items.push({
          kind: 'ticket',
          at: c.created_at,
          data: { ticket: tk, comment: c },
        });
      }
      // 状态变化（已回复/已关闭）也作为一条消息提示
      if (tk.status !== 'pending') {
        items.push({ kind: 'status', at: tk.updated_at || tk.created_at, data: tk });
      }
    }
    return items.sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')));
  }, [announcements, tickets]);

  const unreadCount = announcements.filter((a) => !a.read).length + tickets.filter((x) => x.unread).length;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, p: { xs: 2, md: 3 }, maxWidth: 860, width: '100%', mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Tooltip title={t('home_back')}>
          <IconButton size="small" onClick={onBack}><ArrowBackRoundedIcon /></IconButton>
        </Tooltip>
        <Typography sx={{ fontWeight: 700, fontSize: 17 }}>{t('msg_title')}</Typography>
        {unreadCount > 0 && <Chip size="small" color="warning" label={t('msg_unread', { n: unreadCount })} sx={{ height: 20, fontSize: 11 }} />}
        <Box sx={{ flex: 1 }} />
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={() => load()}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>

      {!!err && <ErrorAlert error={err} />}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {loading ? (
          <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={24} /></Stack>
        ) : feed.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: 'center', py: 6 }}>{t('msg_empty')}</Typography>
        ) : feed.map((item) => {
          if (item.kind === 'announcement') {
            const a = item.data;
            const open = expanded === a.id;
            return (
              <Paper key={`a_${a.id}`} variant="outlined" sx={{ p: 2, mb: 1.5, borderColor: a.read ? 'divider' : 'warning.main' }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <CampaignOutlinedIcon fontSize="small" sx={{ color: 'primary.main' }} />
                  <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{a.title}</Typography>
                  {!a.read && <Chip size="small" color="warning" label={t('msg_new')} sx={{ height: 18, fontSize: 10 }} />}
                  <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>
                    {t('msg_from_announce')} · {fmtDateTime(a.createdAt)}
                  </Typography>
                </Stack>
                {open && (
                  <>
                    <Divider sx={{ my: 1 }} />
                    {/* 内容由服务端白名单清理后落库（server/rich-text.cjs） */}
                    <Box sx={{
                      fontSize: 14, lineHeight: 1.8, color: 'text.primary',
                      '& img': { maxWidth: '100%', borderRadius: 1, my: 0.5 },
                      '& blockquote': { borderLeft: '3px solid', borderColor: 'divider', ml: 0, pl: 1.5, color: 'text.secondary' },
                    }} dangerouslySetInnerHTML={{ __html: a.contentHtml }} />
                  </>
                )}
                <Button size="small" sx={{ mt: open ? 1 : 0.5 }} onClick={() => openAnnouncement(a)}>
                  {open ? t('msg_collapse') : t('msg_read')}
                </Button>
              </Paper>
            );
          }
          if (item.kind === 'ticket') {
            const { ticket, comment } = item.data;
            return (
              <Paper key={`c_${comment.id}`} variant="outlined" sx={{ p: 2, mb: 1.5, borderColor: ticket.unread ? 'warning.main' : 'divider' }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <ForumOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                  <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{t('msg_ticket_reply', { name: comment.author_name || t('fb_admin') })}</Typography>
                  <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>{fmtDateTime(comment.created_at)}</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, whiteSpace: 'pre-wrap' }}>
                  {String(comment.content || '').slice(0, 120)}
                </Typography>
                <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5 }}>
                  {t('msg_ticket_of')}：{String(ticket.title || '').slice(0, 30)}
                </Typography>
                <Button size="small" sx={{ mt: 0.5 }} onClick={onGoTickets}>{t('msg_view_ticket')}</Button>
              </Paper>
            );
          }
          const tk = item.data;
          return (
            <Paper key={`s_${tk.id}`} variant="outlined" sx={{ p: 2, mb: 1.5 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <ForumOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                <Typography sx={{ fontWeight: 600, fontSize: 14 }}>
                  {tk.status === 'closed' ? t('msg_ticket_closed') : t('msg_ticket_replied')}
                </Typography>
                <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>{fmtDateTime(tk.updated_at || tk.created_at)}</Typography>
              </Stack>
              <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5 }}>
                {String(tk.title || '').slice(0, 40)}
              </Typography>
              <Button size="small" sx={{ mt: 0.5 }} onClick={onGoTickets}>{t('msg_view_ticket')}</Button>
            </Paper>
          );
        })}
      </Box>
    </Box>
  );
}
