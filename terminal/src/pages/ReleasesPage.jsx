/**
 * pickai.work 终端管理平台 · 版本管理（2026-10-18）
 *
 * 平台级资产：发布包（`code-<版本>.tar.gz` / `deps-<lockhash>.tar.gz`）。
 * 之前只能在本机跑 `tools/make-release.cjs` + 手工写 releases 表 —— 交付现场没法这么干，故补此页。
 *
 * 用途：给实例升级提供可选的版本来源（升级按钮 / 升级令牌都从这张清单里选）。
 * ⚠️ 被某实例 `target_version` 指向的版本不允许删除（后端拦截）。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, Stack, Button, Typography, IconButton, Tooltip, Table, TableHead, TableBody,
  TableRow, TableCell, Chip, Alert, CircularProgress, Divider,
} from '@mui/material';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import { useT } from '../i18n';
import EmptyState from '@shared/components/EmptyState';
import { fmtDateTime } from '@shared/utils/format';
import { useConfirm } from '@shared/components/ConfirmDialog';

function fmtSize(n) {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(0)} KB`;
  return `${v} B`;
}

/** 时间展示统一走公共层（本地时区；空/非法值回落 '—'） */
const fmtTime = (iso) => fmtDateTime(iso) || '—';

export default function ReleasesPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();
  const [data, setData] = useState({ codes: [], deps: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const r = await api.releases();
      setData({ codes: r.codes || [], deps: r.deps || [] });
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onPick = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    setErr('');
    setNotice('');
    try {
      const buf = await f.arrayBuffer();
      const r = await api.uploadRelease(f.name, buf);
      setNotice(t('rel_uploaded', { name: r.fileName, v: r.version }));
      await load();
    } catch (e2) {
      setErr(e2.message || String(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row) => {
    const ok = await confirm({
      title: t('rel_del_title'),
      message: t('rel_del_msg', { name: row.fileName }),
      confirmText: t('btn_delete'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setErr('');
    setNotice('');
    try {
      await api.deleteRelease(row.id);
      await load();
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const section = (title, hint, rows, showVersion) => (
    <>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>{title}</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>{hint}</Typography>
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden' }}>
        <Table size="small" stickyHeader sx={{
          bgcolor: '#fff',
          // 2026-10-18 用户要求 + 设计规范 §6.2：
          //   · 数据行纯白；**表头米黄**（与 PagedList 分页条同色 #FBFAF7）
          //   · cell 有实色底会盖住 TableRow 的 hover → hover 一并下放
          '& .MuiTableCell-body': { bgcolor: '#fff' },
          '& .MuiTableCell-head': { bgcolor: (th) => (th.palette.mode === 'dark' ? '#26231E' : '#FBFAF7') },
          '& .MuiTableRow-hover:hover .MuiTableCell-root': { bgcolor: (th) => (th.palette.mode === 'dark' ? '#2C2823' : 'grey.50') },
        }}>
          <TableHead>
            <TableRow>
              {/* 设计规范 §6.2：操作列最左 → # → 其余列 */}
              <TableCell sx={{ width: 64 }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              {showVersion && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('rel_col_version')}</TableCell>}
              <TableCell>{t('rel_col_file')}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('rel_col_size')}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('rel_col_sha')}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('rel_col_time')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 ? (
              loading ? (
                <TableRow>
                  <TableCell colSpan={showVersion ? 7 : 6} align="center" sx={{ py: 4 }}>
                    <CircularProgress size={18} />
                  </TableCell>
                </TableRow>
              ) : (
                <EmptyState variant="row" colSpan={showVersion ? 7 : 6} title={t('rel_empty')} sx={{ py: 4, color: 'text.disabled' }} />
              )
            ) : rows.map((r, i) => (
              <TableRow key={r.id} hover>
                <TableCell>
                  <Tooltip title={t('btn_delete')}>
                    <span>
                      <IconButton size="small" color="error" disabled={busy} onClick={() => remove(r)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.disabled', fontSize: 12 }}>{i + 1}</TableCell>
                {showVersion && <TableCell sx={{ fontFamily: 'monospace', fontSize: 13 }}>{r.version}</TableCell>}
                <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{r.fileName}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>{fmtSize(r.size)}</TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5, color: 'text.secondary' }}>
                  {String(r.sha256 || '').slice(0, 12)}…
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>{fmtTime(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </>
  );

  return (
    <>
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      {!!notice && <Alert severity="success" sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {!!err && <Alert severity="error" sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2, flexShrink: 0 }}>
        <Button variant="contained" startIcon={<UploadFileOutlinedIcon />} disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>
          {t('rel_upload')}
        </Button>
        <Button variant="text" startIcon={<RefreshIcon />} disabled={busy || loading} onClick={load}>{t('btn_refresh')}</Button>
        <input ref={fileRef} type="file" accept=".gz,.tgz,application/gzip" hidden onChange={onPick} />
        <Typography variant="caption" color="text.secondary">{t('rel_upload_hint')}</Typography>
      </Stack>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('rel_intro')}
      </Typography>

      {section(t('rel_sec_code'), t('rel_sec_code_hint'), data.codes, true)}
      <Divider sx={{ my: 3 }} />
      {section(t('rel_sec_deps'), t('rel_sec_deps_hint'), data.deps, false)}
    </Box>
    {confirmDialog}
    </>
  );
}
