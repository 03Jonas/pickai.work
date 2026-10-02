/**
 * JAI-work · 项目详情页
 * 从「我的项目」列表点进来：看项目概况（描述 / 状态 / 版本 / 项目文件 / 版本历史），
 * 并作为「继续迭代」入口 —— 用户撰写或上传本轮修改需求 → 走中台「继续迭代」工作流
 * （mode=iterate，原项目上下文由服务端按 iterateOf 注入）→ 产出下一版（版本号 +0.1）。
 */
import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress,
  Accordion, AccordionSummary, AccordionDetails, Avatar,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PROJECT_DESC_MAX } from '../components/ui';

const STATUS_KEY = {
  DRAFTING: 'st_drafting',
  PRD_READY: 'st_prd_ready',
  BUILDING: 'st_building',
  TESTING: 'st_testing',
  PACKAGING: 'st_packaging',
  READY_FOR_REVIEW: 'st_review',
  DELIVERED: 'st_delivered',
  FAILED: 'st_failed',
  STOPPED: 'st_stopped',
};
// 还没跑完的状态 → 可跳回开发进度页
const ACTIVE = new Set(['DRAFTING', 'PRD_READY', 'BUILDING', 'TESTING', 'PACKAGING', 'READY_FOR_REVIEW']);

/** 压缩包文件名：后端统一下发 packageName（绝对路径已不对外返回，服务端用 basename 兜底） */
const pkgFileName = (row) => row.packageName || '';

export default function ProjectPage({ row, user, onBack, onIterate, onOpenBuild }) {
  const t = useT();
  const [desc, setDesc] = useState(row.description || '');
  const [draft, setDraft] = useState(row.description || '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // 版本历史：同名项目的历次任务（版本号由服务端按同名同用户递增推导）
  const [history, setHistory] = useState(null);
  // 折叠块：默认展开最新版本（createdAt 最大），点击切换展开/收起
  const [expandedId, setExpandedId] = useState(null);
  // 选中的历史版本（默认最新）：头部「查看开发进度」等操作跟随选中版本，旧版本也能查看/验收
  const [selectedIdx, setSelectedIdx] = useState(0);
  // 版本评论：多条追加，头像+用户名+时间+内容，可删除（cmTaskId = 正在输入评论的 taskId）
  const [cmTaskId, setCmTaskId] = useState(null);
  const [cmDraft, setCmDraft] = useState('');
  const addComment = async (taskId, text) => {
    setBusy(true); setError(null);
    try {
      const r = await api.addBuildComment(taskId, text);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setHistory((list) => (list || []).map((x) => (x.taskId === taskId
        ? { ...x, comments: [...(x.comments || []), r.comment] } : x)));
      setCmDraft('');
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  };
  const delComment = async (taskId, cid) => {
    setBusy(true); setError(null);
    try {
      const r = await api.delBuildComment(taskId, cid);
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setHistory((list) => (list || []).map((x) => (x.taskId === taskId ? { ...x, comments: r.comments || [] } : x)));
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let alive = true;
    api.myTasks()
      .then((d) => {
        if (!alive) return;
        const hist = (d.tasks || []).filter((x) => x.projectName === row.projectName);
        setHistory(hist);
        // 默认展开最新版本
        if (hist.length) {
          const latest = hist.reduce((a, b) => (new Date(b.createdAt || 0) > new Date(a.createdAt || 0) ? b : a));
          setExpandedId(latest.taskId);
        }
      })
      .catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [row.projectName]);
  // 选中版本（history 加载中/为空时回退当前任务）
  const selectedRow = (history && history[selectedIdx]) || row;

  // 继续迭代弹窗：用户撰写 or 上传本轮修改需求
  const [iterOpen, setIterOpen] = useState(false);
  const [iterText, setIterText] = useState('');
  const [docBusy, setDocBusy] = useState(false);
  const [docInfo, setDocInfo] = useState(null); // { name, chars }

  // 保存描述（存量项目改造前描述没落库，这里可补录）
  const saveDesc = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.updateTaskDescription(row.taskId, draft.trim());
      if (!r.ok) throw new Error(r.error || t('proj_save'));
      setDesc(r.description || '');
      setDraft(r.description || '');
      setEditing(false);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const download = async (taskId, name) => {
    setError(null);
    try { await api.downloadBuild(taskId, name || undefined); }
    catch (e) { setError(e.message); }
  };

  // 上传修改说明（复用「上传文档建站」同一套解析接口）
  const pickDoc = (file) => {
    if (!file || docBusy) return;
    setDocBusy(true); setError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const b64 = String(reader.result || '').split(',')[1] || '';
        const r = await api.parseDoc(file.name, b64);
        if (!r.ok) throw new Error(r.error || t('proj_upload_fail'));
        setIterText((prev) => (prev ? `${prev}\n\n${r.text}` : r.text));
        setDocInfo({ name: file.name, chars: r.chars });
      } catch (e) { setError(e.message); }
      finally { setDocBusy(false); }
    };
    reader.onerror = () => { setDocBusy(false); setError(t('proj_upload_fail')); };
    reader.readAsDataURL(file);
  };

  const startIterate = () => {
    const text = iterText.trim();
    if (!text) { setError(t('proj_iterate_need_input')); return; }
    setIterOpen(false);
    onIterate(row, text);
  };

  return (
    <Box sx={{ maxWidth: 860, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 头部：返回 + 标题/元信息 + 状态徽章（与开发页头部同构） */}
      <Paper elevation={0} sx={{ p: 3, mb: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2 }} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1} alignItems="center">
            <Tooltip title={t('proj_back')}>
              <IconButton onClick={onBack} size="small" sx={{ border: '1px solid', borderColor: 'divider' }}>
                <ArrowBackIosNewRoundedIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h5">{row.projectName}</Typography>
                <Chip
                  size="small"
                  label={STATUS_KEY[row.status] ? t(STATUS_KEY[row.status]) : row.status}
                  sx={{
                    bgcolor: (row.status === 'READY_FOR_REVIEW' || row.status === 'DELIVERED')
                      ? '#33CCCC'
                      : row.status === 'FAILED' ? 'error.main' : 'primary.main',
                    color: '#fff',
                  }}
                />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {[
                  desc || t('proj_desc_empty'),
                  row.createdAt && `${t('proj_created')}${new Date(row.createdAt).toLocaleString('zh-CN')}`,
                  row.version && `${t('proj_version')}${row.version}`,
                ].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button variant="contained" startIcon={<AutorenewRoundedIcon />}
              onClick={() => { setIterText(''); setDocInfo(null); setError(null); setIterOpen(true); }}>
              {t('proj_iterate')}
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {/* 项目描述（可编辑） */}
      <Paper elevation={0} sx={{ p: 3, mb: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="subtitle2" color="primary">{t('proj_desc_t')}</Typography>
          {!editing && (
            <Tooltip title={t('proj_edit')}>
              <IconButton size="small" onClick={() => { setDraft(desc); setEditing(true); }}>
                <EditOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Stack>
        {editing ? (
          <>
            <TextField
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, PROJECT_DESC_MAX))}
              placeholder={t('proj_desc_ph')}
              fullWidth
              multiline
              minRows={2}
              inputProps={{ maxLength: PROJECT_DESC_MAX }}
              helperText={`${t('proj_desc_max', { n: PROJECT_DESC_MAX })}  ${draft.length}/${PROJECT_DESC_MAX}`}
            />
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <Button size="small" variant="contained" disabled={busy} onClick={saveDesc}>{t('proj_save')}</Button>
              <Button size="small" variant="outlined" disabled={busy} onClick={() => setEditing(false)}>{t('proj_cancel')}</Button>
            </Stack>
          </>
        ) : (
          <Typography variant="body2" color={desc ? 'text.primary' : 'text.secondary'} sx={{ lineHeight: 1.8, wordBreak: 'break-word' }}>
            {desc || t('proj_desc_empty')}
          </Typography>
        )}
      </Paper>

      {/* 版本历史：同一项目每迭代一次 +0.1（行式列表，与开发页测试报告同风格） */}
      <Paper elevation={0} sx={{ p: 3, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px' }}>
        <Typography variant="subtitle2" color="primary" sx={{ mb: 1.5, display: 'block' }}>{t('proj_history_t')}</Typography>
        {!history ? (
          <Box sx={{ py: 2, display: 'flex', justifyContent: 'center' }}><CircularProgress size={20} /></Box>
        ) : history.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t('proj_desc_empty')}</Typography>
        ) : (
          <Stack sx={{ gap: 1.25 }}>
            {history.map((h, i) => {
              const isCur = h.taskId === row.taskId;
              const open = expandedId === h.taskId;
              const selected = i === selectedIdx;
              return (
                <Accordion
                  key={h.taskId}
                  expanded={open}
                  onChange={() => { setExpandedId(open ? null : h.taskId); setSelectedIdx(i); }}
                  disableGutters
                  elevation={0}
                  sx={{
                    border: '1px solid', borderColor: selected ? '#33CCCC' : 'divider', borderRadius: '10px',
                    bgcolor: 'background.paper', overflow: 'hidden', '&:before': { display: 'none' },
                    // 间距由容器 gap 提供；MUI 的 expanded margin 必须清零（否则展开时额外撑开/覆盖上间距）
                    margin: '0 !important',
                  }}
                >
                  <AccordionSummary
                    expandIcon={<ExpandMoreRoundedIcon fontSize="small" />}
                    sx={{ px: 1.5, minHeight: 48, '& .MuiAccordionSummary-content': { my: 0.75, alignItems: 'center', flexWrap: 'wrap', gap: 1 } }}
                  >
                    <Typography sx={{
                      fontFamily: 'monospace', fontWeight: selected ? 800 : 700, fontSize: 13, minWidth: 62,
                      color: selected ? '#33CCCC' : 'text.primary',
                    }}>
                      {h.version || '—'}
                    </Typography>
                    <Chip
                      size="small" variant="outlined"
                      color={h.status === 'FAILED' ? 'error' : 'default'}
                      label={STATUS_KEY[h.status] ? t(STATUS_KEY[h.status]) : h.status}
                    />
                    {isCur && <Chip size="small" color="primary" label={t('proj_history_current')} />}
                    <Box sx={{ flex: 1 }} />
                    <Typography variant="caption" color="text.secondary">
                      {h.createdAt ? new Date(h.createdAt).toLocaleString('zh-CN') : ''}
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ px: 2, pt: 0.5, pb: 2, bgcolor: 'rgba(51,204,204,0.05)', borderTop: '1px dashed', borderColor: 'divider' }}>
                    {/* 交付物文件行：彩色格式色块（上打扩展名）+ 文件名 + 下载 */}
                    {h.packageName ? (() => {
                      // 平台可输出格式的完整配色（engines/artifacts 全集）
                      const ext = (h.packageName.split('.').pop() || '').toLowerCase();
                      const FMT = {
                        html: ['#F97316', 'html'],
                        md: ['#64748B', 'md'],
                        json: ['#7C3AED', 'json'],
                        csv: ['#16A34A', 'csv'],
                        code: ['#334155', 'code'],
                        xlsx: ['#217346', 'xlsx'],
                        docx: ['#2B579A', 'docx'],
                        doc: ['#2B579A', 'doc'],
                        pptx: ['#D24726', 'pptx'],
                        exe: ['#475569', 'exe'],
                        zip: ['#B45309', 'zip'],
                        pdf: ['#DC2626', 'pdf'],
                        txt: ['#64748B', 'txt'],
                      };
                      const [color, tag] = FMT[ext] || ['#64748B', ext || 'file'];
                      return (
                        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 1.5, mb: 1.5, gap: 1 }}>
                          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                            <Box sx={{
                              width: 60, height: 60, borderRadius: '8px', flexShrink: 0,
                              bgcolor: color, color: '#fff',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: 13, fontWeight: 700,
                            }}>
                              {tag}
                            </Box>
                            <Typography variant="body2" sx={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {h.packageName}
                            </Typography>
                          </Stack>
                          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                            <Button size="small" startIcon={<DownloadRoundedIcon />}
                              onClick={() => download(h.taskId, h.packageName)}>
                              {t('proj_download')}
                            </Button>
                            {ACTIVE.has(h.status) && (
                              <Button size="small" startIcon={<TimelineRoundedIcon />}
                                onClick={() => onOpenBuild(h.taskId)}>
                                {t('proj_open_build')}
                              </Button>
                            )}
                          </Stack>
                        </Stack>
                      );
                    })() : (
                      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 1.5, mb: 1.5 }}>
                        <Typography variant="body2" color="text.secondary">{t('proj_files_empty')}</Typography>
                        {ACTIVE.has(h.status) && (
                          <Button size="small" startIcon={<TimelineRoundedIcon />}
                            onClick={() => onOpenBuild(h.taskId)}>
                            {t('proj_open_build')}
                          </Button>
                        )}
                      </Stack>
                    )}
                    <Divider sx={{ mb: 1.5, borderStyle: 'dashed' }} />

                    {/* 版本评论：多条、头像+用户名+时间+内容，可删除 */}
                    {(h.comments || []).length > 0 && (
                      <Stack spacing={1.5} sx={{ mb: 2 }}>
                        {h.comments.map((c) => (
                          <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start"
                            sx={{ '&:hover .pv-cm-del': { opacity: 1 } }}>
                            <Avatar
                              src={(c.avatar || user?.avatarUrl) || undefined}
                              sx={{ width: 30, height: 30, flexShrink: 0, bgcolor: '#33CCCC', color: '#fff', fontSize: 12, fontWeight: 700 }}
                            >
                              {(c.user || '?').slice(0, 1)}
                            </Avatar>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Stack direction="row" spacing={1} alignItems="center">
                                <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.user}</Typography>
                                <Typography variant="caption" color="text.disabled">
                                  {c.createdAt ? new Date(c.createdAt).toLocaleString('zh-CN') : ''}
                                </Typography>
                                <Tooltip title={t('proj_note_del')}>
                                  <IconButton size="small" className="pv-cm-del" disabled={busy}
                                    onClick={() => delComment(h.taskId, c.id)}
                                    sx={{ ml: 'auto', opacity: 0.35, transition: 'opacity 0.15s' }}>
                                    <DeleteOutlineRoundedIcon sx={{ fontSize: 15 }} />
                                  </IconButton>
                                </Tooltip>
                              </Stack>
                              <Typography variant="body2" sx={{ lineHeight: 1.7, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{c.text}</Typography>
                            </Box>
                          </Stack>
                        ))}
                      </Stack>
                    )}

                    {/* 输入评论：头像 + 填充式输入框 + 圆形发送按钮（垂直居中） */}
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Avatar
                        src={user?.avatarUrl || undefined}
                        sx={{ width: 30, height: 30, flexShrink: 0, bgcolor: 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700 }}
                      >
                        {(user?.nickname || user?.username || '?').slice(0, 1)}
                      </Avatar>
                      <TextField
                        value={cmTaskId === h.taskId ? cmDraft : ''}
                        onChange={(e) => { setCmTaskId(h.taskId); setCmDraft(e.target.value.slice(0, 200)); }}
                        onFocus={() => setCmTaskId(h.taskId)}
                        placeholder={t('proj_note_ph')}
                        fullWidth multiline minRows={1} maxRows={4}
                        inputProps={{ maxLength: 200 }}
                        sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper', borderRadius: '12px' } }}
                      />
                      <Tooltip title={t('proj_comment_send')}>
                        <IconButton
                          disabled={busy || !(cmTaskId === h.taskId && cmDraft.trim())}
                          onClick={() => addComment(h.taskId, cmDraft.trim())}
                          sx={{
                            width: 36, height: 36, flexShrink: 0,
                            bgcolor: '#33CCCC', color: '#fff',
                            '&:hover': { bgcolor: '#2BB5B5' },
                            '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' },
                          }}
                        >
                          <SendRoundedIcon sx={{ fontSize: 17 }} />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </AccordionDetails>
                </Accordion>
              );
            })}
          </Stack>
        )}
      </Paper>

      {/* 继续迭代：撰写 / 上传本轮修改需求 */}
      <Dialog open={iterOpen} onClose={() => setIterOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{t('proj_iterate_title')}</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2, py: 0.5 }}>
            {row.artifact ? t('proj_iterate_inherit') : t('proj_iterate_inherit_unknown')}
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('proj_iterate_desc')}
          </Typography>
          <TextField
            value={iterText}
            onChange={(e) => setIterText(e.target.value)}
            placeholder={t('proj_iterate_ph')}
            fullWidth
            multiline
            minRows={5}
            autoFocus
          />
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
            <Button component="label" size="small" variant="outlined" startIcon={<UploadFileRoundedIcon />} disabled={docBusy}>
              {docBusy ? t('proj_upload_parsing') : t('proj_upload')}
              <input
                type="file" hidden
                accept=".md,.markdown,.txt,.doc,.docx,.pdf,.xls,.xlsx,.csv"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickDoc(f); }}
              />
            </Button>
            {docBusy && <CircularProgress size={16} />}
            {docInfo && (
              <Typography variant="caption" color="text.secondary">
                {t('proj_upload_ok', { name: docInfo.name, n: docInfo.chars })}
              </Typography>
            )}
          </Stack>
          {!docInfo && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {t('proj_upload_hint')}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setIterOpen(false)}>{t('proj_cancel')}</Button>
          <Button variant="contained" onClick={startIterate} disabled={!iterText.trim() || docBusy}>
            {t('proj_start_iterate')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
