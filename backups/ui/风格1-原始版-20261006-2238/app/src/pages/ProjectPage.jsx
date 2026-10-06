/**
 * JAI-work · 项目详情页（二级页面，双栏：左版本列表 + 右版本详情）
 *
 * 从「我的项目」列表点进来：看项目概况（描述 / 状态 / 版本 / 项目文件 / 版本历史），
 * 并作为「继续迭代」入口 —— 用户撰写或上传本轮修改需求 → 走中台「继续迭代」工作流
 * （mode=iterate，原项目上下文由服务端按 iterateOf 注入）→ 产出下一版（版本号 +0.1）。
 *
 * 布局（2026-10-06 双栏改版，与消息中心 / 我的工单同一套结构）：
 *   页头全宽（返回 + 项目名 + 状态 + 项目级动作，内含可编辑的项目描述）
 *   └─ 双栏：左 340px 版本列表（可选中，内部滚动）/ 右 flex:1 选中版本详情（交付物 + 评论）
 *
 * 选中联动：点左栏任一行 → 右栏整块切到该版本（交付物、评论、三个动作按钮全部跟随），
 * 没有展开动作。选中键用 **taskId（稳定主键）**，不用数组下标 —— 下标在列表重排/新增版本后会指错人。
 * 列表显式按 createdAt 倒序（服务端返回顺序不受约束，不排则顺序不可控）。
 *
 * 版本评论的草稿由本页持有，**切版本时重置** —— 否则在 A 版本打了一半的字会跑到 B 版本。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { statusKey, ACTIVE } from '@shared/constants/taskStatus';
import { CARD_SX } from '@shared/theme/styles';
import ArtifactRow from '../components/ArtifactRow';
import VersionComments from '../components/VersionComments';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PROJECT_DESC_MAX } from '../components/ui';
import { fmtDateTime, fmtMsgTime } from '@shared/utils/format';

/** 列表行：预留 3px 透明左条 → 选中时换成品牌橙，文字不会横向跳动（与消息中心 ROW_SX 同款） */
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

/** 选中行底色（品牌橙 6%，深浅模式同一套 alpha） */
const selBg = (theme) => alpha(theme.palette.primary.main, 0.06);

/** 色块里只放主次版本号（36px 装不下三段；完整版本号在右侧文字行） */
const shortVer = (v) => String(v || '—').replace(/^v/i, '').split('.').slice(0, 2).join('.');

const byNewest = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);

export default function ProjectPage({ row, user, onBack, onIterate, onOpenBuild , onOpenQa }) {
  const t = useT();
  const [desc, setDesc] = useState(row.description || '');
  const [draft, setDraft] = useState(row.description || '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // 版本历史：同名项目的历次任务（版本号由服务端按同名同用户递增推导）
  const [history, setHistory] = useState(null);
  // 选中的版本（稳定主键，默认落最新版本）：右栏内容与头部操作全部跟随它
  const [selectedTaskId, setSelectedTaskId] = useState(null);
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
    setHistory(null);
    api.myTasks()
      .then((d) => {
        if (!alive) return;
        const hist = (d.tasks || []).filter((x) => x.projectName === row.projectName);
        setHistory(hist);
        // 默认选中当前任务（找不到时退最新版本）
        const sorted = [...hist].sort(byNewest);
        const init = sorted.find((x) => x.taskId === row.taskId) || sorted[0];
        setSelectedTaskId(init ? init.taskId : null);
      })
      .catch(() => { if (alive) { setHistory([]); setSelectedTaskId(null); } });
    return () => { alive = false; };
  }, [row.projectName, row.taskId]);

  // 列表固定倒序；选中版本由 taskId 派生（列表整体为空时回退当前任务，保证右栏不空）
  const sorted = useMemo(() => [...(history || [])].sort(byNewest), [history]);
  const selected = useMemo(() => {
    if (history === null) return null;
    const found = sorted.find((x) => x.taskId === selectedTaskId);
    if (found) return found;
    if (sorted.length === 0) return row ? { ...row, comments: row.comments || [] } : null;
    return sorted[0];
  }, [history, sorted, selectedTaskId, row]);

  /** 切版本：只改选中键 + 清评论草稿（右栏其余内容全部由 selected 派生） */
  const pickVersion = (taskId) => {
    if (taskId === selectedTaskId) return;
    setSelectedTaskId(taskId);
    setCmTaskId(null);
    setCmDraft('');
  };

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

  /** 交付物动作（跟随选中版本）：问答型进问答，其余在流转中可看开发进度 */
  const artifactActions = (h) => (<>
    <Button size="small" startIcon={<DownloadRoundedIcon />}
      onClick={() => download(h.taskId, h.packageName)}>
      {t('proj_download')}
    </Button>
    {h.flow === 'answer' ? (
      <Button size="small" variant="contained" onClick={() => onOpenQa(h)}>
        {t('qa_enter')}
      </Button>
    ) : ACTIVE.has(h.status) ? (
      <Button size="small" startIcon={<TimelineRoundedIcon />} onClick={() => onOpenBuild(h.taskId)}>
        {t('proj_open_build')}
      </Button>
    ) : null}
  </>);

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto' }}>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 页头（全宽）：返回 + 标题/状态 + 项目级动作，下方承载可编辑的项目描述 */}
      <Paper elevation={0} sx={{ ...CARD_SX, p: 3, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2 }} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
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
                  label={t(statusKey(row.status))}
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
                  row.createdAt && `${t('proj_created')}${fmtDateTime(row.createdAt)}`,
                  row.version && `${t('proj_version')}${row.version}`,
                  history && `${t('proj_history_t')} ${history.length}`,
                ].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            {row.flow === 'answer' ? (
              <Button variant="contained" startIcon={<AutorenewRoundedIcon />}
                onClick={() => onOpenQa(row, true)}>
                {t('qa_new_round')}
              </Button>
            ) : (
              <Button variant="contained" startIcon={<AutorenewRoundedIcon />}
                onClick={() => { setIterText(''); setDocInfo(null); setError(null); setIterOpen(true); }}>
                {t('proj_iterate')}
              </Button>
            )}
          </Stack>
        </Stack>

        <Divider sx={{ my: 2 }} />

        {/* 项目描述（可编辑）：项目级字段，不属于任何版本，留在页头全宽 */}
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

      {/* 双栏：左版本列表 / 右所选版本详情（与消息中心同款结构，两栏各自内滚） */}
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
        {/* 左：版本列表（按 createdAt 倒序，选中高亮 = 3px 橙左条 + 浅橙底） */}
        <Paper
          elevation={0}
          sx={{ ...CARD_SX, width: { xs: '100%', md: 340 }, flexShrink: 0, height: { xs: 420, md: 'calc(100vh - 380px)' }, minHeight: 420, overflowY: 'auto' }}
        >
          {!history ? (
            <Box sx={{ py: 3, display: 'flex', justifyContent: 'center' }}><CircularProgress size={20} /></Box>
          ) : sorted.length === 0 ? (
            <Box sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary">{t('proj_files_empty')}</Typography>
            </Box>
          ) : sorted.map((h) => {
            const on = h.taskId === selectedTaskId;
            const isCur = h.taskId === row.taskId;
            return (
              <Box
                key={h.taskId}
                onClick={() => pickVersion(h.taskId)}
                sx={{
                  ...ROW_SX,
                  bgcolor: on ? selBg : 'transparent',
                  borderLeftColor: on ? 'primary.main' : 'transparent',
                  '&:hover': { bgcolor: on ? selBg : 'action.hover' },
                }}
              >
                {/* 版本色块：当前版本品牌橙实心，历史版本降灰（未读/已读同一套语言） */}
                <Box sx={{
                  width: 36, height: 36, borderRadius: '10px', flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontFamily: 'monospace', fontSize: 12, fontWeight: 700,
                  bgcolor: isCur ? 'primary.main' : 'action.disabledBackground',
                  color: isCur ? '#fff' : 'text.secondary',
                }}>
                  {shortVer(h.version)}
                </Box>

                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" alignItems="baseline" spacing={1}>
                    <Typography
                      variant="body2" noWrap
                      sx={{ flex: 1, minWidth: 0, fontFamily: 'monospace', fontWeight: on ? 700 : 400 }}
                    >
                      {h.version || '—'}
                    </Typography>
                    <Typography sx={{ fontSize: 11, color: 'text.disabled', whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {h.createdAt ? fmtMsgTime(h.createdAt) : ''}
                    </Typography>
                  </Stack>
                  <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.5 }}>
                    <Chip
                      size="small" variant="outlined"
                      color={h.status === 'FAILED' ? 'error' : 'default'}
                      label={t(statusKey(h.status))}
                      sx={{ height: 20, fontSize: 11 }}
                    />
                    {isCur && (
                      <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'primary.main' }}>
                        {t('proj_row_current')}
                      </Typography>
                    )}
                  </Stack>
                </Box>
              </Box>
            );
          })}
        </Paper>

        {/* 右：所选版本详情（交付物 + 版本评论） */}
        <Paper
          elevation={0}
          sx={{ ...CARD_SX, flex: 1, minWidth: 0, minHeight: 420, p: 2.5, height: { xs: 'auto', md: 'calc(100vh - 380px)' }, overflowY: 'auto' }}
        >
          {!selected ? (
            <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ height: '100%', minHeight: 320 }}>
              <Box sx={{
                width: 56, height: 56, borderRadius: '50%',
                bgcolor: (th) => alpha(th.palette.primary.main, 0.08),
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <HistoryRoundedIcon sx={{ fontSize: 26, color: 'primary.main' }} />
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('proj_pick')}</Typography>
              <Typography variant="caption" color="text.disabled">{t('proj_pick_sub')}</Typography>
            </Stack>
          ) : (
            <>
              {/* 版本头 */}
              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 16 }}>
                  {selected.version || '—'}
                </Typography>
                <Chip
                  size="small" variant="outlined"
                  color={selected.status === 'FAILED' ? 'error' : 'default'}
                  label={t(statusKey(selected.status))}
                />
                {selected.taskId === row.taskId && (
                  <Chip size="small" label={t('proj_row_current')} sx={{ bgcolor: 'primary.main', color: '#fff' }} />
                )}
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }}>
                  {selected.createdAt ? fmtDateTime(selected.createdAt) : ''}
                </Typography>
              </Stack>

              <Divider sx={{ my: 2 }} />

              {/* 交付物文件行（格式色块 + 文件名 + 动作） */}
              {selected.packageName ? (
                <ArtifactRow name={selected.packageName} extra={artifactActions(selected)} />
              ) : (
                <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ py: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t('proj_files_empty')}</Typography>
                  {selected.flow !== 'answer' && ACTIVE.has(selected.status) && (
                    <Button size="small" startIcon={<TimelineRoundedIcon />}
                      onClick={() => onOpenBuild(selected.taskId)}>
                      {t('proj_open_build')}
                    </Button>
                  )}
                  {selected.flow === 'answer' && (
                    <Button size="small" variant="contained" onClick={() => onOpenQa(selected)}>
                      {t('qa_enter')}
                    </Button>
                  )}
                </Stack>
              )}

              <Divider sx={{ my: 2, borderStyle: 'dashed' }} />

              {/* 版本评论（与开发进度页同款，见 VersionComments；草稿按 taskId 分桶，切版本已重置） */}
              <VersionComments
                comments={selected.comments || []}
                user={user}
                busy={busy}
                draft={cmTaskId === selected.taskId ? cmDraft : ''}
                onDraftChange={(text) => { setCmTaskId(selected.taskId); setCmDraft(text); }}
                onDraftFocus={() => setCmTaskId(selected.taskId)}
                onSend={() => addComment(selected.taskId, cmDraft.trim())}
                onDelete={(id) => delComment(selected.taskId, id)}
              />
            </>
          )}
        </Paper>
      </Box>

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
