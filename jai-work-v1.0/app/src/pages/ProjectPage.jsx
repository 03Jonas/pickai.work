/**
 * JAI-work · 项目详情页
 * 从「我的项目」列表点进来：看项目概况（描述 / 状态 / 版本 / 项目文件 / 版本历史），
 * 并作为「继续迭代」入口 —— 用户撰写或上传本轮修改需求 → 走中台「继续迭代」工作流
 * （mode=iterate，原项目上下文由服务端按 iterateOf 注入）→ 产出下一版（版本号 +0.1）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress,
} from '@mui/material';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PROJECT_DESC_MAX, ellipsisSx } from '../components/ui';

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

/** 压缩包文件名：优先后端下发的 packageName，旧数据回退路径 basename */
const pkgFileName = (row) => row.packageName
  || (row.packagePath ? String(row.packagePath).split(/[\\/]/).pop() : '');

export default function ProjectPage({ row, onBack, onIterate, onOpenBuild }) {
  const t = useT();
  const [desc, setDesc] = useState(row.description || '');
  const [draft, setDraft] = useState(row.description || '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // 版本历史：同名项目的历次任务（版本号由服务端按同名同用户递增推导）
  const [history, setHistory] = useState(null);
  useEffect(() => {
    let alive = true;
    api.myTasks()
      .then((d) => { if (alive) setHistory((d.tasks || []).filter((x) => x.projectName === row.projectName)); })
      .catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [row.projectName]);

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
    <Box sx={{ maxWidth: 760, mx: 'auto' }}>
      <Button size="small" startIcon={<ArrowBackIosNewRoundedIcon sx={{ fontSize: 14 }} />}
        onClick={onBack} sx={{ mb: 1 }}>
        {t('proj_back')}
      </Button>
      <ErrorAlert error={error} onClose={() => setError(null)} />

      {/* 概况 */}
      <Paper variant="outlined" sx={{ p: 3, mb: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>{row.projectName}</Typography>
          <Chip
            size="small" variant="outlined"
            color={row.status === 'FAILED' ? 'error' : 'default'}
            label={STATUS_KEY[row.status] ? t(STATUS_KEY[row.status]) : row.status}
          />
        </Stack>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {row.version && (
            <Typography variant="caption" color="text.secondary">{t('proj_version')}{row.version}</Typography>
          )}
          {row.createdAt && (
            <Typography variant="caption" color="text.secondary">
              {t('proj_created')}{new Date(row.createdAt).toLocaleString('zh-CN')}
            </Typography>
          )}
        </Stack>
      </Paper>

      {/* 项目描述（可编辑） */}
      <Paper variant="outlined" sx={{ p: 3, mb: 2 }}>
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
          <Typography
            variant="body2"
            color={desc ? 'text.primary' : 'text.secondary'}
            sx={{ lineHeight: 1.8, ...ellipsisSx(3) }}
          >
            {desc || t('proj_desc_empty')}
          </Typography>
        )}
      </Paper>

      {/* 项目文件（压缩包名 + 下载，不给路径） */}
      {pkgFileName(row) && (
        <Paper variant="outlined" sx={{ p: 3, mb: 2 }}>
          <Typography variant="subtitle2" color="primary" sx={{ mb: 1 }}>{t('proj_files_t')}</Typography>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{pkgFileName(row)}</Typography>
            <Button size="small" variant="outlined" startIcon={<DownloadRoundedIcon />}
              onClick={() => download(row.taskId, pkgFileName(row))}>
              {t('apps_pkg')}
            </Button>
          </Stack>
        </Paper>
      )}

      {/* 版本历史：同一项目每迭代一次 +0.1 */}
      {history && history.length > 0 && (
        <Paper variant="outlined" sx={{ p: 3, mb: 2 }}>
          <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 1.5 }}>
            <HistoryRoundedIcon fontSize="small" sx={{ color: 'primary.main' }} />
            <Typography variant="subtitle2" color="primary">{t('proj_history_t')}</Typography>
          </Stack>
          <Stack divider={<Divider flexItem />} spacing={1}>
            {history.map((h) => (
              <Stack key={h.taskId} direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 13, minWidth: 62 }}>
                  {h.version || '—'}
                </Typography>
                <Chip
                  size="small" variant="outlined"
                  color={h.status === 'FAILED' ? 'error' : 'default'}
                  label={STATUS_KEY[h.status] ? t(STATUS_KEY[h.status]) : h.status}
                />
                <Typography variant="caption" color="text.secondary">
                  {h.createdAt ? new Date(h.createdAt).toLocaleString('zh-CN') : ''}
                </Typography>
                {h.taskId === row.taskId && (
                  <Chip size="small" color="primary" label={t('proj_history_current')} />
                )}
                <Box sx={{ flex: 1 }} />
                {h.previewUrl && (
                  <Button size="small" onClick={() => window.open(h.previewUrl, '_blank')}>{t('apps_preview')}</Button>
                )}
                {h.packageName && (
                  <Button size="small" onClick={() => download(h.taskId, h.packageName)}>{t('apps_pkg')}</Button>
                )}
              </Stack>
            ))}
          </Stack>
        </Paper>
      )}

      {/* 操作 */}
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <Button variant="contained" size="large" startIcon={<AutorenewRoundedIcon />}
          onClick={() => { setIterText(''); setDocInfo(null); setError(null); setIterOpen(true); }}>
          {t('proj_iterate')}
        </Button>
        {ACTIVE.has(row.status) && (
          <Button variant="outlined" size="large" startIcon={<TimelineRoundedIcon />}
            onClick={() => onOpenBuild(row.taskId)}>
            {t('proj_open_build')}
          </Button>
        )}
        {row.previewUrl && (
          <Button variant="outlined" size="large" startIcon={<OpenInNewRoundedIcon />}
            onClick={() => window.open(row.previewUrl, '_blank')}>
            {t('apps_preview')}
          </Button>
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        {t('proj_iterate_hint')}
      </Typography>

      {/* 继续迭代：撰写 / 上传本轮修改需求 */}
      <Dialog open={iterOpen} onClose={() => setIterOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{t('proj_iterate_title')}</DialogTitle>
        <DialogContent>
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
