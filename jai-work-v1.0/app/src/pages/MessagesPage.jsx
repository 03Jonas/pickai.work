/**
 * JAI-work 用户端 · 消息中心（二级页面，结构与「我的工单」一致：左列表 + 右详情）
 *
 * 列表 = 公告 + 工单回复两类消息（按时间倒序），只区分**已读 / 未读**：
 *   未读：左侧橙点 + 标题加粗 + 「未读」标记；已读：普通灰 + 「已读」标记。
 * 工具行：「全部已读」（一键把未读公告标记已读）+ 刷新。
 * 详情：公告 → 富文本正文（服务端白名单清理后落库）；工单回复 → 回复内容 + 「查看工单」。
 * SSE：中台发布/撤回公告 → App 层订阅后广播 'jai:announcement' → 本页自动刷新。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, IconButton, Tooltip, CircularProgress, Divider,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import ErrorAlert from '@shared/components/ErrorAlert';

const CARD_SX = {
  borderRadius: '16px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
};

export default function MessagesPage({ onBack, onGoTickets }) {
  const t = useT();
  const [announcements, setAnnouncements] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [activeKey, setActiveKey] = useState(null); // 选中消息的 key
  const [busy, setBusy] = useState(false);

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

  // 统一消息流：公告 + 管理员回复（工单状态变化不单列，避免列表噪音）
  const feed = useMemo(() => {
    const items = [];
    for (const a of announcements) {
      items.push({ key: `a_${a.id}`, kind: 'announcement', at: a.createdAt, unread: !a.read, data: a });
    }
    for (const tk of tickets) {
      for (const c of (tk.comments || [])) {
        if (c.author_role !== 'admin') continue;
        items.push({
          key: `c_${c.id}`, kind: 'ticket', at: c.created_at,
          // 工单未读标注在工单级别（服务端 user_read_at；打开工单详情即已读）
          unread: !!tk.unread,
          data: { ticket: tk, comment: c },
        });
      }
    }
    return items.sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')));
  }, [announcements, tickets]);

  const active = feed.find((x) => x.key === activeKey) || null;
  const unreadCount = feed.filter((x) => x.unread).length;

  const openItem = async (item) => {
    setActiveKey(item.key);
    if (item.kind === 'announcement' && item.unread) {
      try {
        await api.readAnnouncement(item.data.id);
        setAnnouncements((list) => list.map((x) => (x.id === item.data.id ? { ...x, read: true } : x)));
      } catch { /* 标记失败不影响阅读 */ }
    }
  };

  const readAll = async () => {
    setBusy(true); setErr('');
    try {
      await api.readAllAnnouncements();
      setAnnouncements((list) => list.map((x) => ({ ...x, read: true })));
      load(true); // 让工单未读标注与服务端对齐
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Tooltip title={t('home_back')}>
          <IconButton size="small" onClick={onBack}><ArrowBackRoundedIcon /></IconButton>
        </Tooltip>
        <Typography variant="h5">{t('msg_title')}</Typography>
        {unreadCount > 0 && <Chip size="small" color="warning" label={t('msg_unread', { n: unreadCount })} sx={{ height: 20, fontSize: 11 }} />}
        <Box sx={{ flex: 1 }} />
        <Button
          size="small" variant="outlined" startIcon={<DoneAllRoundedIcon />}
          disabled={busy || announcements.every((a) => a.read)}
          onClick={readAll}
        >
          {t('msg_read_all')}
        </Button>
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={() => load()}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>

      {!!err && <ErrorAlert error={err} />}

      {loading ? (
        <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={24} /></Box>
      ) : feed.length === 0 ? (
        <Typography variant="body2" color="text.disabled" sx={{ py: 6, textAlign: 'center' }}>{t('msg_empty')}</Typography>
      ) : (
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
          {/* 左：消息列表（与工单页同款：白底 · 固定高度 · 内部滚动） */}
          <Paper
            elevation={0}
            sx={{ ...CARD_SX, width: { xs: '100%', md: 340 }, flexShrink: 0, height: { xs: 420, md: 'calc(100vh - 240px)' }, minHeight: 420, overflowY: 'auto' }}
          >
            {feed.map((item) => {
              const on = item.key === activeKey;
              const isAnn = item.kind === 'announcement';
              const title = isAnn ? item.data.title : t('msg_ticket_reply', { name: item.data.comment.author_name || t('fb_admin') });
              return (
                <Box
                  key={item.key}
                  onClick={() => openItem(item)}
                  sx={{
                    px: 1.5, py: 1.25, cursor: 'pointer',
                    borderBottom: '1px solid', borderColor: 'divider',
                    bgcolor: on ? 'action.selected' : 'transparent',
                    '&:hover': { bgcolor: on ? 'action.selected' : 'action.hover' },
                    display: 'flex', alignItems: 'flex-start', gap: 1,
                  }}
                >
                  {/* 未读橙点 */}
                  <Box sx={{ width: 8, pt: 0.75, flexShrink: 0 }}>
                    {item.unread && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main' }} />}
                  </Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" alignItems="center" spacing={0.5}>
                      {isAnn
                        ? <CampaignOutlinedIcon sx={{ fontSize: 14, color: 'primary.main' }} />
                        : <ForumOutlinedIcon sx={{ fontSize: 14, color: 'text.secondary' }} />}
                      <Typography
                        variant="body2" noWrap
                        sx={{ fontWeight: item.unread ? 700 : 400, color: item.unread ? 'text.primary' : 'text.secondary' }}
                      >
                        {title}
                      </Typography>
                    </Stack>
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.25 }}>
                      {fmtDateTime(item.at)}
                    </Typography>
                  </Box>
                  {/* 已读 / 未读标记 */}
                  <Chip
                    size="small" variant="outlined"
                    color={item.unread ? 'warning' : 'default'}
                    label={item.unread ? t('msg_new') : t('msg_read_mark')}
                    sx={{ height: 18, fontSize: 10, flexShrink: 0, mt: 0.25 }}
                  />
                </Box>
              );
            })}
          </Paper>

          {/* 右：消息详情 */}
          <Paper
            elevation={0}
            sx={{ ...CARD_SX, flex: 1, minWidth: 0, minHeight: 420, p: 2.5, height: { xs: 'auto', md: 'calc(100vh - 240px)' }, overflowY: 'auto' }}
          >
            {!active ? (
              <Typography variant="body2" color="text.disabled" sx={{ textAlign: 'center', py: 8 }}>{t('msg_pick')}</Typography>
            ) : active.kind === 'announcement' ? (
              <>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <CampaignOutlinedIcon fontSize="small" sx={{ color: 'primary.main' }} />
                  <Typography sx={{ fontWeight: 700, fontSize: 16 }}>{active.data.title}</Typography>
                </Stack>
                <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5 }}>
                  {t('msg_from_announce')}{active.data.publisherName ? ` · ${active.data.publisherName}` : ''} · {fmtDateTime(active.data.createdAt)}
                </Typography>
                <Divider sx={{ my: 1.5 }} />
                {/* 内容由服务端白名单清理后落库（server/rich-text.cjs） */}
                <Box
                  sx={{
                    fontSize: 14, lineHeight: 1.9,
                    '& img': { maxWidth: '100%', borderRadius: 1, my: 0.5 },
                    '& blockquote': { borderLeft: '3px solid', borderColor: 'divider', ml: 0, pl: 1.5, color: 'text.secondary' },
                    '& h2': { fontSize: 17, mt: 1.5, mb: 0.5 },
                    '& h3': { fontSize: 15, mt: 1.5, mb: 0.5 },
                  }}
                  dangerouslySetInnerHTML={{ __html: active.data.contentHtml }}
                />
              </>
            ) : (
              <>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <ForumOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                  <Typography sx={{ fontWeight: 700, fontSize: 16 }}>
                    {t('msg_ticket_reply', { name: active.data.comment.author_name || t('fb_admin') })}
                  </Typography>
                </Stack>
                <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.5 }}>
                  {fmtDateTime(active.data.comment.created_at)}
                </Typography>
                <Divider sx={{ my: 1.5 }} />
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.9 }}>
                  {active.data.comment.content}
                </Typography>
                <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 2 }}>
                  {t('msg_ticket_of')}：{String(active.data.ticket.title || '').slice(0, 40)}
                </Typography>
                <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={onGoTickets}>{t('msg_view_ticket')}</Button>
              </>
            )}
          </Paper>
        </Box>
      )}
    </Box>
  );
}
