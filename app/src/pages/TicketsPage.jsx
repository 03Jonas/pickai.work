/**
 * pickai.work 用户端 · 我的工单（独立页面 · 左右布局 · 对话样式）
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
import { fmtDateTime } from '@shared/utils/format';
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, TextField, Alert, CircularProgress,
  IconButton,
  Tooltip,
  Checkbox,
  FormControlLabel,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import UserAvatar from '@shared/components/UserAvatar';
import { alpha } from '@mui/material/styles';
import { useT } from '../i18n';
import { api } from '../api';
import ChatBubble from '@shared/components/ChatBubble';
import AttachmentPicker from '@shared/components/AttachmentPicker';
import AttachmentList from '@shared/components/AttachmentList';
import PageToolbar from '@shared/components/PageToolbar';
import FilterChips from '@shared/components/FilterChips';
import RefreshIcon from '@mui/icons-material/Refresh';
// 工单常量 / 卡片样式已上提公共层：原为两端 TicketsPage 逐字重复的 5 个常量 + CARD_SX，
// 且 ATT_MAX_* 与后端 ticket.cjs 是契约关系，散着写任一处漏改即「前端放行、后端 400」。
import {
  TICKET_TYPES as TYPES,
  TICKET_TYPE_FILTERS as FILTERS,
  TICKET_STATUS_FILTERS as STATUS_FILTERS,
  TICKET_DEFAULT_STATUS_FILTER as DEFAULT_STATUS_FILTER,
  TICKET_ATT_MAX_COUNT as ATT_MAX_COUNT,
  TICKET_ATT_MAX_MB as ATT_MAX_MB,
} from '@shared/constants/tickets';
import { CARD_SX } from '@shared/theme/styles';

export default function TicketsPage({ onBack, onFeedback, brand, user, onPrefs }) {
  const t = useT();
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState('all');
  const [q, setQ] = useState(''); // 搜索：标题 / 内容 / 编号
  // 状态筛选（顶部 Chip）：**只在本机当前登录会话内记住**（2026-10-04 语义定稿）
  //   进入页面 → 默认「未读」；同一会话内切换过 → 刷新仍保持该状态；
  //   **退出登录 → 清掉记忆**（App.handleLogout），再登录回到「未读」。
  //   刻意不记账号偏好：换账号 / 重新登录都该从「未读」开始，只有刷新才延续用户选择。
  const [statusFilter, setStatusFilter] = useState(() => {
    try {
      const local = localStorage.getItem('jai_ticket_status');
      if (STATUS_FILTERS.includes(local)) return local;
    } catch { /* 忽略 */ }
    return DEFAULT_STATUS_FILTER;
  });
  /** 切换状态筛选：本地立即生效并记住（清理时机 = 退出登录） */
  const pickStatus = (k) => {
    setStatusFilter(k);
    try { localStorage.setItem('jai_ticket_status', k); } catch { /* 忽略 */ }
  };
  const [activeId, setActiveId] = useState(null);
  const [draft, setDraft] = useState('');
  const [att, setAtt] = useState([]); // 本次回复待发送的附件
  // 工单输入框：按回车发送（2026-10-04）。默认关；选择记到**账号偏好**（账号 > 本机兜底）
  const [enterSend, setEnterSend] = useState(() => {
    const fromAccount = user?.prefs?.enterSend;
    if (typeof fromAccount === 'boolean') return fromAccount;
    try { return localStorage.getItem('jai_enter_send') === '1'; } catch { return false; }
  });
  const enterTouchedRef = useRef(false);
  const toggleEnterSend = (v) => {
    enterTouchedRef.current = true;
    setEnterSend(v);
    try { localStorage.setItem('jai_enter_send', v ? '1' : '0'); } catch { /* 忽略 */ }
    api.savePrefs({ enterSend: v }).catch(() => { /* 保存失败不影响本机使用 */ });
    onPrefs?.({ enterSend: v });
  };
  // 账号偏好后到同样补同步（同上）
  useEffect(() => {
    if (enterTouchedRef.current) return;
    if (typeof user?.prefs?.enterSend === 'boolean') setEnterSend(user.prefs.enterSend);
  }, [user?.prefs?.enterSend]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 回车发送（Shift+Enter 换行；输入法组合中不触发） */
  const onReplyKeyDown = (e) => {
    if (!enterSend) return;
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent && e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await api.myTickets();
      const rows = r.tickets || [];
      setList(rows);
      // 选中项交给下面「状态/筛选变化」的 effect 统一校正（这里不擅自切换，避免跳到其它状态的工单）
    } catch (e) {
      if (!silent) setErr(e.message); // 轮询失败静默，不闪错误
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // 首载 + SSE 实时刷新（App 层订阅推送后广播 'jai:ticket'）+ 60s 兜底轮询
  useEffect(() => {
    load();
    const onEvt = () => load(true);
    window.addEventListener('jai:ticket', onEvt);
    const timer = setInterval(() => { if (!document.hidden) load(true); }, 60000);
    return () => { window.removeEventListener('jai:ticket', onEvt); clearInterval(timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 换工单时清空待发附件（防误发到别的工单）
  useEffect(() => { setAtt([]); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if ((!draft.trim() && !att.length) || !active) return;
    setSending(true); setErr('');
    try {
      await api.addTicketComment(active.id, draft.trim(), att);
      setDraft(''); setAtt([]);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSending(false);
    }
  };

  const kw = q.trim().toLowerCase();
  // 列表 = 当前状态 + 类型筛选 + 关键词（2026-10-04 状态改由左侧按钮切换，列表不再分组）
  const shown = (list || []).filter((x) => {
    if (statusFilter === 'unread' && !x.unread) return false;
    if (statusFilter === 'read' && (x.unread || x.status === 'closed')) return false;
    if (statusFilter === 'closed' && x.status !== 'closed') return false;
    if (typeFilter !== 'all' && x.type !== typeFilter) return false;
    if (!kw) return true;
    return [x.title, x.content, x.id].some((v) => String(v || '').toLowerCase().includes(kw));
  });
  // 各状态数量（左侧按钮上的数字，一眼看出积压）
  const counts = STATUS_FILTERS.reduce((m, k) => {
    const all = list || [];
    if (k === 'all') m[k] = all.length;
    else if (k === 'unread') m[k] = all.filter((x) => x.unread).length;
    else if (k === 'read') m[k] = all.filter((x) => !x.unread && x.status !== 'closed').length;
    else m[k] = all.filter((x) => x.status === 'closed').length;
    return m;
  }, {});
  // 打开工单即记为已读（2026-10-04）：未读 → 已读，同步更新本地计数
  useEffect(() => {
    const cur = (list || []).find((x) => x.id === activeId);
    if (!cur || !cur.unread) return;
    api.markTicketRead(activeId)
      .then(() => setList((rows) => (rows || []).map((x) => (x.id === activeId ? { ...x, unread: false } : x))))
      .catch(() => { /* 标记失败不影响阅读 */ });
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 状态/筛选变化后，选中项若已不在列表 → 自动切到第一条
  const shownKey = shown.map((x) => x.id).join(',');
  useEffect(() => {
    setActiveId((cur) => (cur && shown.some((x) => x.id === cur) ? cur : (shown[0] ? shown[0].id : null)));
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = (list || []).find((x) => x.id === activeId) || null;

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Tooltip title={t('home_back')}>
          <IconButton size="small" onClick={onBack}><ArrowBackRoundedIcon /></IconButton>
        </Tooltip>
        <Typography variant="h5">{t('menu_my_tickets')}</Typography>
      </Stack>

      {/* 工具行（与中台同款标准件）：左 = 提工单；右 = 类型筛选 + 搜索 + 刷新。
          「提工单」= 新建工单：加号图标（与「新建项目 / 新建工作流」统一）+ 主题青 #33CCCC 实心、**无阴影**；
          显式收小尺寸 —— theme 的 MuiButton.root padding 会盖掉 size="small"，这里给 sx 让它与工具行齐平 */}
      <PageToolbar
        sx={{
          flexWrap: 'wrap', rowGap: 1.5,
          // 窄屏：主操作区撑满整行 →「提工单」与下方类型列表同宽（宽屏仍按内容宽，与右侧筛选同排）
          '& > .MuiStack-root:first-of-type': { width: { xs: '100%', md: 'auto' } },
        }}
        primary={(
          <Button size="small" variant="contained" color="success" startIcon={<AddRoundedIcon />} onClick={onFeedback}
            sx={{
              padding: '6px 16px', fontSize: 13, boxShadow: 'none', '&:hover': { boxShadow: 'none' },
              width: { xs: '100%', md: 'auto' },
              justifyContent: 'center', // 撑满整行时图标 + 文字居中（与下方列表同宽、观感对齐）
            }}>
            {t('menu_feedback')}
          </Button>
        )}
        filters={(
          <FilterChips
            options={STATUS_FILTERS.map((st) => ({
              key: st,
              label: (
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                  {t(`fb_status_${st}`)}
                  <Box component="span" sx={{ fontSize: 12, opacity: 0.65 }}>{counts[st] || 0}</Box>
                </Box>
              ),
            }))}
            value={statusFilter}
            onChange={pickStatus}
          />
        )}
        search={{ placeholder: t('fb_search_ph'), value: q, onChange: (e) => setQ(e.target.value) }}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={() => load()}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      />

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading && <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={24} /></Box>}

      {!loading && (!list || list.length === 0) && (
        <Typography variant="body2" color="text.disabled" sx={{ py: 6, textAlign: 'center' }}>
          {t('fb_empty')}
        </Typography>
      )}

      {!loading && list && list.length > 0 && (
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
          {/* 左：状态按钮列 + 工单列表（2026-10-04 三栏：状态 / 列表 / 对话） */}
          <Box
            sx={{
              width: { xs: '100%', md: 480 }, flexShrink: 0,
              display: 'flex', gap: 1.5,
              height: { xs: 420, md: 'calc(100vh - 240px)' }, minHeight: 420,
            }}
          >
            {/* 类型导航（卡片式，与列表同款容器）：2026-10-04 与状态筛选互换位置 */}
            <Paper
              elevation={0}
              sx={{
                ...CARD_SX, width: 104, flexShrink: 0,
                p: 0.75, display: 'flex', flexDirection: 'column', gap: 0.25,
              }}
            >
              {FILTERS.map((f) => {
                const on = typeFilter === f;
                return (
                  <Box
                    key={f}
                    component="button"
                    type="button"
                    onClick={() => setTypeFilter(f)}
                    data-jai-tk-type={f}
                    sx={{
                      appearance: 'none', WebkitAppearance: 'none', border: 0, cursor: 'pointer', textAlign: 'left',
                      fontFamily: 'inherit', fontSize: 13,
                      display: 'flex', alignItems: 'center',
                      gap: 1, px: 1.25, py: 1, borderRadius: '10px',
                      bgcolor: (th) => (on
                        ? alpha(th.palette.primary.main, th.palette.mode === 'dark' ? 0.22 : 0.1)
                        : 'transparent'),
                      color: on ? 'primary.main' : 'text.secondary',
                      fontWeight: on ? 600 : 400,
                      '&:hover': {
                        bgcolor: (th) => (on
                          ? alpha(th.palette.primary.main, th.palette.mode === 'dark' ? 0.28 : 0.15)
                          : th.palette.action.hover),
                      },
                    }}
                  >
                    <Box component="span">{f === 'all' ? t('fb_type_all') : t(`fb_type_${f}`)}</Box>
                  </Box>
                );
              })}
            </Paper>

            {/* 工单列表（白底 · 内部滚动；状态已移到左侧按钮，这里不再分组） */}
            <Paper elevation={0} sx={{ ...CARD_SX, flex: 1, minWidth: 0, overflowY: 'auto' }}>
              {shown.length === 0 ? (
                <Typography variant="body2" color="text.disabled" sx={{ p: 3, textAlign: 'center' }}>
                  {t('fb_no_match')}
                </Typography>
              ) : shown.map((tk) => {
                const on = tk.id === activeId;
                return (
                  <Box
                    key={tk.id}
                    onClick={() => setActiveId(tk.id)}
                    data-jai-tk-row={tk.id}
                    sx={{
                      p: 1.5, cursor: 'pointer',
                      borderBottom: '1px solid', borderColor: 'divider',
                      bgcolor: on ? 'action.selected' : 'transparent',
                      borderLeft: '3px solid', borderLeftColor: on ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: on ? 'action.selected' : 'action.hover' },
                    }}
                  >
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
                      <Chip size="small" variant="outlined" label={t(`fb_type_${tk.type}`)} sx={{ height: 20, fontSize: 11 }} />
                    </Stack>
                    {/* 标题（主）+ 正文摘要（次）——2026-10-04 工单带标题 */}
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 600, mb: 0.25,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {tk.title || tk.content}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{
                        display: 'block', mb: 0.25,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {tk.content}
                    </Typography>
                    <Typography variant="caption" color="text.disabled">{fmtDateTime(tk.created_at)}</Typography>
                  </Box>
                );
              })}
            </Paper>
          </Box>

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
                {/* 头部：类型 + 状态 + 跟进客服（不随对话滚动） */}
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, flexWrap: 'wrap', flexShrink: 0 }}>
                  <TypeTag label={t(`fb_type_${active.type}`)} />
                  <Chip
                    size="small" variant="outlined"
                    color={active.status === 'closed' ? 'default' : (active.unread ? 'warning' : 'info')}
                    label={t(active.status === 'closed' ? 'fb_status_closed' : (active.unread ? 'fb_status_unread' : 'fb_status_read'))}
                  />
                  {/* 本次跟进客服（提交时选定 / 服务端自动分配；未分配则不显示） */}
                  {active.supportName && (
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <UserAvatar
                        name={active.supportName}
                        src={active.supportAvatarUrl || undefined}
                        size={22}
                      />
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                        {t('tk_agent')}：{active.supportName}
                      </Typography>
                    </Stack>
                  )}
                </Stack>

                {/* 对话流（内部滚动） */}
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 0.5 }}>
                  {/* ① 工单正文 = 用户的第一条消息 */}
                  <ChatBubble
                    side="user"
                    name={user?.username || t('fb_me')}
                    time={fmtDateTime(active.created_at)}
                    avatar={user?.avatarUrl}
                    brand={brand} user={user}
                  >
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.content}</Typography>
                    <AttachmentList items={active.attachments} />
                  </ChatBubble>

                  {/* ② 管理员处理备注（若有） */}
                  {active.admin_note && (
                    <ChatBubble side="admin" name={active.handler || t('fb_admin')} time={fmtDateTime(active.handled_at || active.updated_at)} brand={brand} user={user}>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.admin_note}</Typography>
                    </ChatBubble>
                  )}

                  {/* ③ 评论往来（按角色分左右；管理员头像 = 作者真实头像，无则平台 logo） */}
                  {(active.comments || []).map((c) => (
                    <ChatBubble
                      key={c.id}
                      side={c.author_role === 'admin' ? 'admin' : 'user'}
                      name={c.author_name || (c.author_role === 'admin' ? t('fb_admin') : t('fb_me'))}
                      time={fmtDateTime(c.created_at)}
                      avatar={c.avatarUrl}
                      brand={brand} user={user}
                    >
                      {!!c.content && (
                        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{c.content}</Typography>
                      )}
                      <AttachmentList items={c.attachments} />
                    </ChatBubble>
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
                    <Box>
                      {/* 按回车发送（默认关；可记住账号选择） */}
                      <FormControlLabel
                        control={<Checkbox size="small" checked={enterSend} onChange={(e) => toggleEnterSend(e.target.checked)} />}
                        label={<Typography sx={{ fontSize: 12 }}>{t('fb_enter_send')}</Typography>}
                        sx={{ ml: 0, mb: 0.5 }}
                      />
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <TextField
                          size="small" fullWidth multiline maxRows={5}
                          placeholder={t('fb_reply_ph')}
                          onKeyDown={onReplyKeyDown}
                          value={draft} onChange={(e) => setDraft(e.target.value)}
                          inputProps={{ maxLength: 2000 }}
                        />
                        <Button
                          variant="contained" sx={{ whiteSpace: 'nowrap' }}
                          disabled={sending || (!draft.trim() && !att.length)}
                          onClick={send}
                        >
                          {sending ? <CircularProgress size={16} color="inherit" /> : t('fb_reply_send')}
                        </Button>
                      </Stack>
                      {/* 沟通支持发文件（2026-10-04）：最多 3 个、单个 ≤3MB；可只发文件不写文字 */}
                      <AttachmentPicker
                        dense
                        value={att}
                        onChange={setAtt}
                        upload={(name, dataUrl) => api.uploadTicketFile(name, dataUrl)}
                        max={ATT_MAX_COUNT}
                        maxMB={ATT_MAX_MB}
                        disabled={sending}
                        sx={{ mt: 0.75 }}
                        labels={{
                          add: t('fb_att_add'),
                          uploading: t('fb_att_uploading'),
                          max: t('fb_att_max', { n: ATT_MAX_COUNT }),
                          big: (name) => t('fb_att_big', { name, n: ATT_MAX_MB }),
                          fail: t('fb_att_fail'),
                        }}
                      />
                    </Box>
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
