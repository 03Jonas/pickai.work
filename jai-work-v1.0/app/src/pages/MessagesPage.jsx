/**
 * JAI-work 用户端 · 消息中心（二级页面，结构与「我的工单」一致：左列表 + 右详情）
 *
 * 列表 = 公告 + 工单回复两类消息（按时间倒序），只区分**已读 / 未读**：
 *   未读：36px 类型色块图标 + 右上角橙点 + 标题加粗；已读：图标与文字整体降灰。
 *   类型靠图标底色区分（公告 = 品牌橙 primary，工单 = 次级青绿 secondary），已读统一走 action.disabledBackground。
 *   每行「标题 + 一行摘要」，不点开也能看出大意。
 * 工具行：未读数用品牌橙圆形徽标 + 「全部已读」+ 刷新。
 * 详情：公告 → 富文本正文；工单回复 → 回复内容 + 「查看工单」；未选中 → 图标化空态。
 * SSE：中台发布/撤回公告 → App 层订阅后广播 'jai:announcement' → 本页自动刷新。
 *
 * 视觉要点（2026-10-05 改版）：
 *   - **去掉每行的「已读」胶囊**——已读是默认态，不该每行占一个位置；未读只靠橙点 + 加粗表达。
 *   - 选中态 = 左侧 3px 品牌橙竖条 + 浅橙底；所有行预留透明左条，选中瞬间文字不横向跳动。
 *   - 时间走 fmtMsgTime（今天只显示 HH:mm，更早显示 MM-DD），避免列表里全是完整日期。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, IconButton, Tooltip, CircularProgress, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { fmtDateTime, fmtMsgTime } from '@shared/utils/format';
import ErrorAlert from '@shared/components/ErrorAlert';

const CARD_SX = {
  borderRadius: '16px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
};

/** 列表行：预留 3px 透明左条 → 选中时换成品牌橙，文字不会横向跳动 */
const ROW_SX = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1.25,
  px: 1.75,
  py: 1.5,
  cursor: 'pointer',
  borderLeft: '3px solid transparent',
  borderBottom: '1px solid',
  borderBottomColor: 'divider',
  '&:last-child': { borderBottom: 'none' },
};

/** 摘要压成一行（工单回复可能是多行文本） */
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** 选中行底色（品牌橙 6%，深浅模式都用同一套 alpha） */
const selBg = (theme) => alpha(theme.palette.primary.main, 0.06);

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
        {unreadCount > 0 && (
          <Box sx={{
            minWidth: 20, height: 20, px: 0.75, borderRadius: '999px',
            bgcolor: 'primary.main', color: '#fff', fontSize: 11, fontWeight: 600,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {unreadCount}
          </Box>
        )}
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
              const summary = isAnn ? item.data.preview : item.data.comment.content;
              return (
                <Box
                  key={item.key}
                  onClick={() => openItem(item)}
                  sx={{
                    ...ROW_SX,
                    bgcolor: on ? selBg : 'transparent',
                    borderLeftColor: on ? 'primary.main' : 'transparent',
                    '&:hover': { bgcolor: on ? selBg : 'action.hover' },
                  }}
                >
                  {/* 类型色块（未读上色，已读降灰）+ 右上角未读橙点 */}
                  <Box sx={{ position: 'relative', flexShrink: 0 }}>
                    <Box sx={{
                      width: 36, height: 36, borderRadius: '10px', color: '#fff',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      bgcolor: item.unread
                        ? (isAnn ? 'primary.main' : 'secondary.main')
                        : 'action.disabledBackground',
                    }}>
                      {isAnn
                        ? <CampaignOutlinedIcon sx={{ fontSize: 19 }} />
                        : <ForumOutlinedIcon sx={{ fontSize: 19 }} />}
                    </Box>
                    {item.unread && (
                      <Box sx={{
                        position: 'absolute', top: -2, right: -2, width: 9, height: 9,
                        borderRadius: '50%', bgcolor: 'primary.main',
                        border: '2px solid', borderColor: 'background.paper',
                      }} />
                    )}
                  </Box>

                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" alignItems="baseline" spacing={1}>
                      <Typography
                        variant="body2" noWrap
                        sx={{
                          flex: 1, minWidth: 0,
                          fontWeight: item.unread ? 600 : 400,
                          color: item.unread ? 'text.primary' : 'text.secondary',
                        }}
                      >
                        {title}
                      </Typography>
                      <Typography sx={{ fontSize: 11, color: 'text.disabled', whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {fmtMsgTime(item.at)}
                      </Typography>
                    </Stack>
                    <Typography
                      variant="caption" noWrap
                      sx={{ display: 'block', mt: 0.5, color: item.unread ? 'text.secondary' : 'text.disabled' }}
                    >
                      {oneLine(summary) || '—'}
                    </Typography>
                  </Box>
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
              /* 空态：图标 + 主句 + 副句（原来是整块白纸配一行灰字） */
              <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ height: '100%', minHeight: 320 }}>
                <Box sx={{
                  width: 56, height: 56, borderRadius: '50%',
                  bgcolor: (th) => alpha(th.palette.primary.main, 0.08),
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <ForumOutlinedIcon sx={{ fontSize: 26, color: 'primary.main' }} />
                </Box>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('msg_pick')}</Typography>
                <Typography variant="caption" color="text.disabled">{t('msg_pick_sub')}</Typography>
              </Stack>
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
                  <ForumOutlinedIcon fontSize="small" sx={{ color: 'secondary.main' }} />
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
