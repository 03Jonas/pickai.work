/**
import { fmtDateTime } from '@shared/utils/format';
 * JAI-work 用户端 · 我的工单（独立页面 · 左右布局 · 对话样式）
 *
 * 2026-10-04 调整：
 *   - 左右布局：左栏工单列表（白底固定高度、内部滚动），右栏**对话流**
 *   - 右栏做成聊天样式：用户消息靠右（浅黄气泡），管理员消息靠左（浅灰气泡），
 *     配色与「AI 理清需求」（ChatPage）完全一致
 *     工单正文 = 用户的第一条消息；管理员处理备注与评论按角色分列
 *   - 标题下方类型筛选（默认「全部」）；未读回复标橙点
 *   - 已关闭工单：底部改为提示，不能继续发消息
 *
 * 只展示当前登录用户自己的工单（服务端按登录用户强制过滤，前端不做筛选兜底）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, TextField, Alert, CircularProgress,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import UserAvatar from '@shared/components/UserAvatar';
import { useT } from '../i18n';
import { api } from '../api';

const TYPES = ['bug', 'workflow', 'suggestion', 'other'];
const FILTERS = ['all', ...TYPES];
// 左侧列表按状态分组展示（顺序固定：待处理 → 已回复 → 关闭）
const STATUS_ORDER = ['pending', 'replied', 'closed'];
const STATUS_COLOR = { pending: 'warning', replied: 'info', closed: 'default' };

const CARD_SX = {
  // 圆角必须写明确 px：MUI sx 里的裸数字会乘 theme.shape.borderRadius（12），写 2 会变成 24px
  borderRadius: '16px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
};

export default function TicketsPage({ onBack, brand, user }) {
  const t = useT();
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState('all');
  const [collapsed, setCollapsed] = useState(() => new Set()); // 已折叠的分组（状态 key）
  const [activeId, setActiveId] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await api.myTickets();
      const rows = r.tickets || [];
      setList(rows);
      setActiveId((cur) => (cur && rows.some((x) => x.id === cur) ? cur : (rows[0] ? rows[0].id : null)));
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!draft.trim() || !active) return;
    setSending(true); setErr('');
    try {
      await api.addTicketComment(active.id, draft.trim());
      setDraft('');
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSending(false);
    }
  };

  /** 折叠 / 展开某个状态分组 */
  const toggleGroup = (st) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(st)) next.delete(st); else next.add(st);
      return next;
    });
  };

  const shown = (list || []).filter((x) => typeFilter === 'all' || x.type === typeFilter);
  const active = (list || []).find((x) => x.id === activeId) || null;

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Button size="small" startIcon={<ArrowBackRoundedIcon />} onClick={onBack}>{t('home_back')}</Button>
        <Typography variant="h5">{t('menu_my_tickets')}</Typography>
      </Stack>

      {/* 类型筛选（默认全部） */}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        {FILTERS.map((f) => {
          const on = typeFilter === f;
          return (
            <Chip
              key={f}
              clickable
              label={f === 'all' ? t('fb_type_all') : t(`fb_type_${f}`)}
              color={on ? 'primary' : 'default'}
              variant={on ? 'filled' : 'outlined'}
              onClick={() => setTypeFilter(f)}
            />
          );
        })}
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading && <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={24} /></Box>}

      {!loading && (!list || list.length === 0) && (
        <Typography variant="body2" color="text.disabled" sx={{ py: 6, textAlign: 'center' }}>
          {t('fb_empty')}
        </Typography>
      )}

      {!loading && list && list.length > 0 && (
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
          {/* 左：工单列表（白底 · 固定高度 · 内部滚动） */}
          <Paper
            elevation={0}
            sx={{
              ...CARD_SX,
              width: { xs: '100%', md: 340 }, flexShrink: 0,
              height: { xs: 420, md: 'calc(100vh - 240px)' }, minHeight: 420,
              overflowY: 'auto',
            }}
          >
            {shown.length === 0 ? (
              <Typography variant="body2" color="text.disabled" sx={{ p: 3, textAlign: 'center' }}>
                {t('fb_no_match')}
              </Typography>
            ) : STATUS_ORDER.map((st) => {
              const group = shown.filter((x) => x.status === st);
              if (!group.length) return null; // 空分组不占位
              const isCollapsed = collapsed.has(st);
              return (
                <Box key={st}>
                  {/* 分组标题（吸顶 + 点击折叠） */}
                  <Box
                    onClick={() => toggleGroup(st)}
                    data-jai-tk-group={st}
                    sx={{
                      position: 'sticky', top: 0, zIndex: 1,
                      px: 1.5, py: 0.75,
                      display: 'flex', alignItems: 'center', gap: 0.5,
                      bgcolor: 'action.hover',
                      borderBottom: '1px solid', borderColor: 'divider',
                      cursor: 'pointer', userSelect: 'none',
                      '&:hover': { bgcolor: 'action.selected' },
                    }}
                  >
                    <ExpandMoreRoundedIcon
                      sx={{
                        fontSize: 16, color: 'text.disabled',
                        transform: isCollapsed ? 'rotate(-90deg)' : 'none',
                        transition: 'transform .15s',
                      }}
                    />
                    <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
                      {t(`fb_status_${st}`)}
                    </Typography>
                    <Typography variant="caption" color="text.disabled">{group.length}</Typography>
                  </Box>

                  {!isCollapsed && group.map((tk) => {
                    const on = tk.id === activeId;
                    const replies = (tk.comments || []).length;
                    return (
                      <Box
                        key={tk.id}
                        onClick={() => setActiveId(tk.id)}
                        sx={{
                          p: 1.5, cursor: 'pointer',
                          borderBottom: '1px solid', borderColor: 'divider',
                          bgcolor: on ? 'action.selected' : 'transparent',
                          borderLeft: '3px solid', borderLeftColor: on ? 'primary.main' : 'transparent',
                          '&:hover': { bgcolor: on ? 'action.selected' : 'action.hover' },
                        }}
                      >
                        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
                          {tk.unread && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main', flexShrink: 0 }} />}
                          <Chip size="small" variant="outlined" label={t(`fb_type_${tk.type}`)} sx={{ height: 20, fontSize: 11 }} />
                          {replies > 0 && (
                            <Chip size="small" variant="outlined" color="info" label={replies} sx={{ height: 20, fontSize: 11 }} />
                          )}
                        </Stack>
                        <Typography
                          variant="body2"
                          sx={{
                            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                            overflow: 'hidden', mb: 0.25,
                          }}
                        >
                          {tk.content}
                        </Typography>
                        <Typography variant="caption" color="text.disabled">{fmtDateTime(tk.created_at)}</Typography>
                      </Box>
                    );
                  })}
                </Box>
              );
            })}
          </Paper>

          {/* 右：工单详情（对话样式） */}
          <Paper
            elevation={0}
            sx={{
              ...CARD_SX, flex: 1, minWidth: 0, p: 2.5,
              height: { xs: 'auto', md: 'calc(100vh - 240px)' }, minHeight: 420,
              display: 'flex', flexDirection: 'column',
            }}
          >
            {active ? (
              <>
                {/* 头部：类型 + 状态（不随对话滚动） */}
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, flexWrap: 'wrap', flexShrink: 0 }}>
                  <TypeTag label={t(`fb_type_${active.type}`)} />
                  <Chip size="small" variant="outlined" color={STATUS_COLOR[active.status] || 'default'} label={t(`fb_status_${active.status}`)} />
                </Stack>

                {/* 对话流（内部滚动） */}
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 0.5 }}>
                  {/* ① 工单正文 = 用户的第一条消息 */}
                  <Bubble side="user" name={t('fb_me')} time={fmtDateTime(active.created_at)} brand={brand} user={user}>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.content}</Typography>
                    {(active.attachments || []).length > 0 && (
                      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
                        {(active.attachments || []).map((a) => (
                          <Chip
                            key={a.url} size="small" clickable
                            component="a" href={a.url} target="_blank" rel="noreferrer"
                            icon={<AttachFileRoundedIcon fontSize="small" />}
                            label={a.name}
                            sx={{ '& .MuiChip-icon': { color: 'text.secondary' } }}
                          />
                        ))}
                      </Stack>
                    )}
                  </Bubble>

                  {/* ② 管理员处理备注（若有） */}
                  {active.admin_note && (
                    <Bubble side="admin" name={active.handler || t('fb_admin')} time={fmtDateTime(active.handled_at || active.updated_at)} brand={brand} user={user}>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.admin_note}</Typography>
                    </Bubble>
                  )}

                  {/* ③ 评论往来（按角色分左右；管理员头像 = 作者真实头像，无则平台 logo） */}
                  {(active.comments || []).map((c) => (
                    <Bubble
                      key={c.id}
                      side={c.author_role === 'admin' ? 'admin' : 'user'}
                      name={c.author_name || (c.author_role === 'admin' ? t('fb_admin') : t('fb_me'))}
                      time={fmtDateTime(c.created_at)}
                      avatar={c.avatarUrl}
                      brand={brand} user={user}
                    >
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{c.content}</Typography>
                    </Bubble>
                  ))}

                  {(active.comments || []).length === 0 && !active.admin_note && (
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'block', textAlign: 'center', py: 2 }}>
                      {t('tk_thread_empty')}
                    </Typography>
                  )}
                </Box>

                {/* 底部：回复框 / 已关闭提示（不随对话滚动） */}
                <Box sx={{ flexShrink: 0, pt: 1.5 }}>
                  {active.status === 'closed' ? (
                    <Alert severity="info">{t('fb_closed_hint')}</Alert>
                  ) : (
                    <Stack direction="row" spacing={1} alignItems="flex-start">
                      <TextField
                        size="small" fullWidth multiline maxRows={5}
                        placeholder={t('fb_reply_ph')}
                        value={draft} onChange={(e) => setDraft(e.target.value)}
                        inputProps={{ maxLength: 2000 }}
                      />
                      <Button
                        variant="contained" sx={{ whiteSpace: 'nowrap' }}
                        disabled={sending || !draft.trim()}
                        onClick={send}
                      >
                        {sending ? <CircularProgress size={16} color="inherit" /> : t('fb_reply_send')}
                      </Button>
                    </Stack>
                  )}
                </Box>
              </>
            ) : (
              <Box sx={{ py: 8, textAlign: 'center', m: 'auto' }}>
                <Typography variant="body2" color="text.disabled">{t('tk_pick_hint')}</Typography>
              </Box>
            )}
          </Paper>
        </Box>
      )}
    </Box>
  );
}

/**
 * 类型吊牌：形状参考「吊牌 / 标签」—— 左端尖角 + 尖角内一个小圆孔 + 右端圆角。
 * 颜色不做特殊处理，跟随主题浅底（action.hover）与次要文字色。
 */
function TypeTag({ label }) {
  return (
    <Box sx={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      {/* 左端尖角 */}
      <Box
        sx={{
          width: 0, height: 0,
          borderTop: '9px solid transparent',
          borderBottom: '9px solid transparent',
          borderRight: '8px solid', borderRightColor: 'action.hover',
        }}
      />
      {/* 尖角内的圆孔 */}
      <Box
        sx={{
          position: 'absolute', left: '3px', top: '50%', transform: 'translateY(-50%)',
          width: 3, height: 3, borderRadius: '50%', bgcolor: 'background.paper',
        }}
      />
      {/* 主体（右端圆角） */}
      <Box
        sx={{
          height: 18, display: 'flex', alignItems: 'center',
          bgcolor: 'action.hover', color: 'text.secondary',
          borderRadius: '0 4px 4px 0', pl: 0.25, pr: 1,
          fontSize: 11, lineHeight: 1, whiteSpace: 'nowrap',
        }}
      >
        {label}
      </Box>
    </Box>
  );
}

/**
 * 对话气泡：配色与「AI 理清需求」（ChatPage）完全一致 ——
 *   用户侧靠右：浅色 #FEF3C7 / 深色 #2E343D（浅黄气泡）
 *   AI（管理员）侧靠左：浅色 #F5F6F7 / 深色 #232830（浅灰气泡）
 */
function Bubble({ side, name, time, children, brand, user, avatar }) {
  const mine = side === 'user';
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: mine ? 'row-reverse' : 'row',
        alignItems: 'flex-start',
        gap: 1,
        mb: 1.5,
      }}
    >
      {/* 头像：与「AI 理清需求」一致 —— 用户侧用个人头像；管理员侧优先用作者真实头像，无则平台 logo */}
      {mine ? (
        <UserAvatar
          user={user} size={32} fontSize={13}
          name={user?.nickname || user?.username || '友'}
          sx={{ fontWeight: 400, flexShrink: 0 }}
        />
      ) : avatar ? (
        <UserAvatar src={avatar} name={name} size={32} fontSize={13} sx={{ flexShrink: 0 }} />
      ) : (
        <Box
          component="img" src={(brand && brand.app_logo) || '/api/uploads/logo.png'} alt=""
          sx={{
            width: 32, height: 32, flexShrink: 0, objectFit: 'contain',
            boxSizing: 'border-box', p: '3px',
            borderRadius: '50%', bgcolor: 'background.paper',
            border: '1px solid', borderColor: 'divider',
          }}
        />
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', minWidth: 0, flex: 1 }}>
        <Typography variant="caption" color="text.disabled" sx={{ mb: 0.25, px: 0.5 }}>
          {name}{time ? ` · ${time}` : ''}
        </Typography>
        <Box
          sx={(th) => ({
            maxWidth: '86%',
            px: 1.5, py: 1,
            borderRadius: mine ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
            ...(mine
              ? (th.palette.mode === 'dark'
                ? { bgcolor: '#2E343D', color: '#E5E7EB' }
                : { bgcolor: '#FEF3C7', color: '#1F2937' })
              : (th.palette.mode === 'dark'
                ? { bgcolor: '#232830', color: '#D1D5DB' }
                : { bgcolor: '#F5F6F7', color: '#1F2937' })),
            wordBreak: 'break-word',
          })}
        >
          {children}
        </Box>
      </Box>
    </Box>
  );
}
