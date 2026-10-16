/**
 * pickai.work 业务中台 · 工单管理（分栏样式）
 *
 * 布局（2026-10-04 改版）：
 *   工具行 —— 左：「自动处理」开关（开启后 workflow 类工单由 AI 直接建工作流，**仅提交者可见**）
 *             右：类型筛选 + 搜索 + 刷新
 *   主体   —— 左栏工单列表（按状态分组、可折叠）｜ 右栏详情（对话样式：内容/备注/评论 + 回复）
 *
 * 详情底部操作：保存备注（不动状态）｜关闭工单 / 重新打开。
 */
import { fmtDateTime } from '@shared/utils/format';
import EmptyState from '@shared/components/EmptyState';
import ChatBubble from '@shared/components/ChatBubble';
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, TextField, Alert, CircularProgress, Avatar,
  IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions,
  Checkbox,
  FormControlLabel,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import PageToolbar from '@shared/components/PageToolbar';
import FilterChips from '@shared/components/FilterChips';
import ErrorAlert from '@shared/components/ErrorAlert';
import { alpha } from '@mui/material/styles';
import { useT } from '../i18n';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import AutoReplyDialog from '../components/AutoReplyDialog';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import AttachmentPicker from '@shared/components/AttachmentPicker';
import AttachmentList from '@shared/components/AttachmentList';
// 工单常量 / 卡片样式已上提公共层（原为两端 TicketsPage 逐字重复的 5 个常量 + CARD_SX）
import {
  TICKET_TYPES as TYPES,
  TICKET_STATUS_FILTERS as STATUS_FILTERS,
  TICKET_DEFAULT_STATUS_FILTER as DEFAULT_STATUS_FILTER,
  TICKET_ATT_MAX_COUNT as ATT_MAX_COUNT,
  TICKET_ATT_MAX_MB as ATT_MAX_MB,
} from '@shared/constants/tickets';
import { CARD_SX } from '@shared/theme/styles';

// 常量与 CARD_SX 见文件头 import。
// 注：CARD_SX 圆角随公共层统一为 16px（原中台为 14px）；此处原有一个未被任何地方引用的
//     本地 fmt（全文件实际都用 fmtDateTime），一并删除。

export default function TicketsPage({ user, onPrefs }) {
  const t = useT();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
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
  const [replyDraft, setReplyDraft] = useState('');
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
    sendReply();
  };
  const [confirmClose, setConfirmClose] = useState(false); // 关闭工单二次确认
  const [arOpen, setArOpen] = useState(false); // 自动回复配置弹窗（当前登录账号）
  const [busy, setBusy] = useState(false);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setErr((prev) => (silent ? prev : ''));
    try {
      const r = await api.listTickets();
      const list = r.tickets || [];
      setRows(list);
      // 选中项交给下面「状态/筛选变化」的 effect 统一校正（这里不擅自切换，避免跳到其它状态的工单）
    } catch (e) {
      if (!silent) setErr(e.message);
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

  const active = rows.find((x) => x.id === activeId) || null;
  useEffect(() => {
    if (active) setReplyDraft('');
  }, [activeId]);
  // 换工单时清空待发附件（防误发到别的工单）
  useEffect(() => { setAtt([]); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [aiBusy, setAiBusy] = useState(false); // AI 自动处理进行中
  /** 提需求工单 → AI 自动建工作流（把用户第一段话交给兜底模型；生成后仅该用户可见） */
  const doAutoProcess = async (id) => {
    setAiBusy(true);
    setError(null);
    try {
      const r = await api.autoProcessTicket(id);
      setNotice(t('tk_ai_ok', { name: r.name || r.mode || '' }));
      await load(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setAiBusy(false);
    }
  };

  /** 状态流转（关闭 / 重新打开）；不再手填处理备注 → 传空串，后端保留原备注
   *  （AI 自动处理写入的说明不会被清掉） */
  const save = async (nextStatus) => {
    if (!active) return;
    setBusy(true); setErr('');
    try {
      await api.updateTicketStatus(active.id, { status: nextStatus || active.status, note: '' });
      setNotice(t('tk_saved'));
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const sendReply = async () => {
    if (!active || (!replyDraft.trim() && !att.length)) return;
    setBusy(true); setErr('');
    try {
      await api.addTicketComment(active.id, replyDraft.trim(), att);
      setReplyDraft(''); setAtt([]);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const kw = q.trim().toLowerCase();
  // 列表 = 当前状态 + 类型筛选 + 关键词（2026-10-04 状态改由左侧按钮切换，列表不再分组）
  const shown = rows.filter((x) => {
    if (statusFilter === 'unread' && !x.unread) return false;
    if (statusFilter === 'read' && (x.unread || x.status === 'closed')) return false;
    if (statusFilter === 'closed' && x.status !== 'closed') return false;
    if (typeFilter !== 'all' && x.type !== typeFilter) return false;
    if (!kw) return true;
    return [x.title, x.content, x.username, x.id].some((s) => String(s || '').toLowerCase().includes(kw));
  });
  // 各状态数量（左侧按钮上的数字，处理量大时最直接的积压信号）
  const counts = STATUS_FILTERS.reduce((m, k) => {
    if (k === 'all') m[k] = rows.length;
    else if (k === 'unread') m[k] = rows.filter((x) => x.unread).length;
    else if (k === 'read') m[k] = rows.filter((x) => !x.unread && x.status !== 'closed').length;
    else m[k] = rows.filter((x) => x.status === 'closed').length;
    return m;
  }, {});
  // 打开工单即记为已读（未读 → 已读，同时更新本地，无需等下次刷新）
  useEffect(() => {
    const cur = rows.find((x) => x.id === activeId);
    if (!cur || !cur.unread) return;
    api.markTicketRead(activeId)
      .then(() => setRows((list) => list.map((x) => (x.id === activeId ? { ...x, unread: false } : x))))
      .catch(() => { /* 标记失败不影响阅读 */ });
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 状态/筛选变化后，选中项若已不在列表 → 自动切到第一条
  const shownKey = shown.map((x) => x.id).join(',');
  useEffect(() => {
    setActiveId((cur) => (cur && shown.some((x) => x.id === cur) ? cur : (shown[0] ? shown[0].id : null)));
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行：左 自动回复（当前登录账号，独立于「工单设置」）｜ 右 类型筛选 + 搜索 + 刷新 */}
      <PageToolbar
        primary={(
          <Button
            variant="outlined" size="small"
            startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
            onClick={() => setArOpen(true)}
          >
            {t('tk_ar_title')}
          </Button>
        )}
        filters={(
          <FilterChips
            options={STATUS_FILTERS.map((st) => ({
              key: st,
              label: (
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                  {t(`tk_status_${st}`)}
                  <Box component="span" sx={{ fontSize: 12, opacity: 0.65 }}>{counts[st] || 0}</Box>
                </Box>
              ),
            }))}
            value={statusFilter}
            onChange={pickStatus}
          />
        )}
        search={{ placeholder: t('tk_search_ph'), value: q, onChange: (e) => setQ(e.target.value) }}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={load}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      />

      {/* 数据隔离：客服只看得到指派给自己的工单 */}
      <Alert severity="info" sx={{ py: 0.25, mb: 1.5, flexShrink: 0 }}>{t('tk_scope_hint')}</Alert>
      {notice && <Alert severity="success" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {err && <ErrorAlert error={err} sx={{ flexShrink: 0 }} onClose={() => setErr('')} />}

      {loading && <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={26} /></Box>}

      {!loading && (
        <Box sx={{ display: 'flex', gap: 2, flex: 1, minHeight: 0 }}>
          {/* 左：状态按钮列 + 工单列表（2026-10-04 三栏：状态 / 列表 / 对话） */}
          <Box sx={{ width: 480, flexShrink: 0, display: 'flex', gap: 1.5, minHeight: 0 }}>
            {/* 类型导航（卡片式，与列表同款容器）：2026-10-04 与状态筛选互换位置 */}
            <Paper
              elevation={0}
              sx={{
                ...CARD_SX, width: 104, flexShrink: 0,
                p: 0.75, display: 'flex', flexDirection: 'column', gap: 0.25,
              }}
            >
              {['all', ...TYPES].map((f) => {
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
                    <Box component="span">{f === 'all' ? t('tk_type_all') : t(`tk_type_${f}`)}</Box>
                  </Box>
                );
              })}
            </Paper>

            {/* 工单列表（白底 · 内部滚动；状态已移到左侧按钮，这里不再分组） */}
            <Paper elevation={0} sx={{ ...CARD_SX, flex: 1, minWidth: 0, overflowY: 'auto' }}>
              {shown.length === 0 ? (
                <EmptyState sx={{ p: 3 }} title={rows.length === 0 ? t('tk_empty') : t('tk_no_match')} />
              ) : shown.map((row) => {
                const on = row.id === activeId;
                return (
                  <Box
                    key={row.id}
                    onClick={() => setActiveId(row.id)}
                    data-jai-tk-row={row.id}
                    sx={{
                      p: 1.5, cursor: 'pointer',
                      borderBottom: '1px solid', borderColor: 'divider',
                      bgcolor: on ? 'action.selected' : 'transparent',
                      borderLeft: '3px solid', borderLeftColor: on ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: on ? 'action.selected' : 'action.hover' },
                    }}
                  >
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
                      <Chip size="small" variant="outlined" label={t(`tk_type_${row.type}`)} sx={{ height: 20, fontSize: 11 }} />
                      {/* 指派客服（用户下单时选定 / 服务端自动分配）——中台一眼看出这单归谁 */}
                      <Tooltip title={t('tk_agent_hint')}>
                        <Chip
                          size="small" variant="outlined" sx={{ height: 20, fontSize: 11, maxWidth: 150 }}
                          avatar={row.supportAvatarUrl ? <Avatar src={row.supportAvatarUrl} /> : undefined}
                          label={row.supportName ? `${t('tk_agent')}：${row.supportName}` : t('tk_agent_none')}
                        />
                      </Tooltip>
                      <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>{row.username || '-'}</Typography>
                    </Stack>
                    {/* 标题（主）+ 正文摘要（次）——2026-10-04 工单带标题 */}
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 600, mb: 0.25,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {row.title || row.content}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{
                        display: 'block', mb: 0.25,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}
                    >
                      {row.content}
                    </Typography>
                    <Typography variant="caption" color="text.disabled">{fmtDateTime(row.created_at)}</Typography>
                  </Box>
                );
              })}
            </Paper>
          </Box>

          {/* 右：详情（对话样式） */}
          <Paper
            elevation={0}
            sx={{ ...CARD_SX, flex: 1, minWidth: 0, p: 2.5, display: 'flex', flexDirection: 'column' }}
          >
            {active ? (
              <>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, flexWrap: 'wrap', flexShrink: 0 }}>
                  <TypeTag label={t(`tk_type_${active.type}`)} />
                  {/* 提需求工单：AI 自动处理（用户第一段话 → 专属工作流，仅提交者可见） */}
                  {active.type === 'workflow' && (
                    active.ai_result ? (
                      <Tooltip title={t('tk_ai_done_hint')}>
                        <Chip size="small" color="success" variant="outlined" label={t('tk_ai_done')} />
                      </Tooltip>
                    ) : (
                      <Button size="small" variant="outlined" color="primary"
                        startIcon={aiBusy ? <CircularProgress size={12} /> : <AutoAwesomeOutlinedIcon />}
                        disabled={aiBusy}
                        onClick={() => doAutoProcess(active.id)}>
                        {aiBusy ? t('tk_ai_running') : t('tk_ai_btn')}
                      </Button>
                    )
                  )}
                  {active.supportName && (
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <Avatar src={active.supportAvatarUrl || undefined} sx={{ width: 20, height: 20, fontSize: 11 }}>
                        {active.supportName.slice(0, 1)}
                      </Avatar>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                        {t('tk_agent')}：{active.supportName}
                      </Typography>
                    </Stack>
                  )}
                  <Chip
                    size="small" variant="outlined"
                    color={active.status === 'closed' ? 'default' : (active.unread ? 'warning' : 'info')}
                    label={t(active.status === 'closed' ? 'tk_status_closed' : (active.unread ? 'tk_status_unread' : 'tk_status_read'))}
                  />
                  <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>
                    {active.username || '-'} · {fmtDateTime(active.created_at)}
                  </Typography>
                </Stack>

                {/* 对话流（内部滚动） */}
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 0.5 }}>
                  <ChatBubble
                    side="user" self={false}
                    name={active.username || t('tk_reply_user')}
                    time={fmtDateTime(active.created_at)}
                    avatar={active.avatarUrl}
                  >
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.content}</Typography>
                    <AttachmentList items={active.attachments} />
                  </ChatBubble>

                  {active.admin_note && (
                    <ChatBubble side="admin" self name={active.handler || t('tk_reply_admin')} time={fmtDateTime(active.handled_at || active.updated_at)}>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{active.admin_note}</Typography>
                    </ChatBubble>
                  )}

                  {(active.comments || []).map((c) => (
                    <ChatBubble
                      key={c.id}
                      side={c.author_role === 'admin' ? 'admin' : 'user'}
                      self={c.author_role === 'admin'}
                      name={c.author_name || (c.author_role === 'admin' ? t('tk_reply_admin') : t('tk_reply_user'))}
                      time={fmtDateTime(c.created_at)}
                      avatar={c.avatarUrl}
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

                {/* 底部：回复 + 关闭/重开（不随对话滚动）；已关闭 → 隐藏输入框，只留「重新打开」 */}
                <Box sx={{ flexShrink: 0, pt: 1.5 }}>
                  {active.status === 'closed' ? (
                    <Button variant="outlined" fullWidth disabled={busy} onClick={() => save('pending')}>
                      {t('tk_reopen')}
                    </Button>
                  ) : (
                    <Box>
                      {/* 按回车发送（默认关；可记住账号选择） */}
                      <FormControlLabel
                        control={<Checkbox size="small" checked={enterSend} onChange={(e) => toggleEnterSend(e.target.checked)} />}
                        label={<Typography sx={{ fontSize: 12 }}>{t('tk_enter_send')}</Typography>}
                        sx={{ ml: 0, mb: 0.5 }}
                      />
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <TextField
                          size="small" fullWidth multiline maxRows={4}
                          placeholder={t('tk_reply_ph')}
                          onKeyDown={onReplyKeyDown}
                          value={replyDraft} onChange={(e) => setReplyDraft(e.target.value)}
                          inputProps={{ maxLength: 2000 }}
                        />
                        <Button variant="contained" sx={{ whiteSpace: 'nowrap' }} disabled={busy || (!replyDraft.trim() && !att.length)} onClick={sendReply}>
                          {t('tk_reply_send')}
                        </Button>
                      </Stack>
                      {/* 下方操作行：左 = 附件（最多 3 个、单个 ≤3MB，可只发文件不写文字）；右 = 关闭工单
                          （2026-10-04 关闭按钮由回复行挪到这里，避免挤压输入框） */}
                      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 0.75 }}>
                        <AttachmentPicker
                          dense
                          value={att}
                          onChange={setAtt}
                          upload={(name, dataUrl) => api.uploadTicketFile(name, dataUrl)}
                          max={ATT_MAX_COUNT}
                          maxMB={ATT_MAX_MB}
                          disabled={busy}
                          labels={{
                            add: t('tk_att_add'),
                            uploading: t('tk_att_uploading'),
                            max: t('tk_att_max', { n: ATT_MAX_COUNT }),
                            big: (name) => t('tk_att_big', { name, n: ATT_MAX_MB }),
                            fail: t('tk_att_fail'),
                          }}
                        />
                        <Button
                          color="error" size="small"
                          startIcon={<CloseOutlinedIcon fontSize="small" />}
                          sx={{ whiteSpace: 'nowrap' }}
                          disabled={busy}
                          onClick={() => setConfirmClose(true)}
                        >
                          {t('tk_close')}
                        </Button>
                      </Stack>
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

      {/* 关闭工单二次确认（关闭后用户端不能再发消息，属不可逆操作） */}
      <Dialog open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('tk_close_confirm_t')}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">{t('tk_close_confirm_body')}</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmClose(false)}>{t('btn_cancel')}</Button>
          <Button
            variant="contained" color="error" disabled={busy}
            onClick={async () => { setConfirmClose(false); await save('closed'); }}
          >
            {t('tk_close_confirm_ok')}
          </Button>
        </DialogActions>
      </Dialog>
      <AutoReplyDialog open={arOpen} onClose={() => setArOpen(false)} username={user?.username} />
    </Box>
  );
}

/** 类型吊牌：左端尖角 + 圆孔 + 右端圆角（与用户端同款） */
function TypeTag({ label }) {
  return (
    <Box sx={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <Box
        sx={{
          width: 0, height: 0,
          borderTop: '9px solid transparent',
          borderBottom: '9px solid transparent',
          borderRight: '8px solid', borderRightColor: 'action.hover',
        }}
      />
      <Box
        sx={{
          position: 'absolute', left: '3px', top: '50%', transform: 'translateY(-50%)',
          width: 3, height: 3, borderRadius: '50%', bgcolor: 'background.paper',
        }}
      />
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

// 原先此处有一套「中台反视角」的自造气泡（用户在左 / 平台在右），
// 与 @shared/components/ChatBubble 结构完全相同、仅方向相反。
// 2026-10-05 已收编：改用 ChatBubble 并传 self（见文件内三处调用）。
// 注：头像改用公共 UserAvatar —— 原自造版是「客服蓝底 / 用户灰底」的首字母块，
//     统一后与用户端工单、问答页的头像观感一致。
