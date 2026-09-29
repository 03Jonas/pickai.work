/**
 * JAI-work 业务中台 · 邀请码管理（独立页面）
 * 批量生成（数量/备注/自定义码，弹窗内）+ 状态筛选 + 搜索 + 分页列表；用户注册时消费。
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Chip, IconButton, Tooltip, Alert, Stack, TextField, Table, TableHead,
  TableBody, TableRow, TableCell, Dialog, DialogTitle, DialogContent, DialogActions,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SearchIcon from '@mui/icons-material/Search';
import InputAdornment from '@mui/material/InputAdornment';
import { api } from '../api';
import PagedList from '../components/PagedList';
import { useT } from '../i18n';

const STATUS_FILTERS = [
  { key: 'all', label: 'invites_filter_all' },
  { key: 'unused', label: 'invites_filter_unused' },
  { key: 'used', label: 'invites_filter_used' },
];

export default function InvitesPage() {
  const t = useT();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // 生成弹窗
  const [genOpen, setGenOpen] = useState(false);
  const [count, setCount] = useState('5');
  const [note, setNote] = useState('');
  const [custom, setCustom] = useState('');
  const [genErr, setGenErr] = useState('');
  const [genning, setGenning] = useState(false);
  // 筛选 + 搜索 + 分页
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.listInvites();
      setRows(d.invites || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const copyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      setNotice(t('invites_copied', { code }));
    } catch {
      setError(t('invites_err_copy'));
    }
  };

  const gen = async () => {
    setGenErr('');
    const n = parseInt(count, 10) || 1;
    if (n < 1 || n > 50) { setGenErr(t('invites_err_range')); return; }
    if (custom.trim() && n > 1) { setGenErr(t('invites_err_custom')); return; }
    setGenning(true);
    try {
      const r = await api.createInvites({ count: n, note: note.trim(), code: custom.trim() });
      setNotice(t('invites_gen_ok', { n: r.invites.length, codes: r.invites.map((i) => i.code).join('、') }));
      setGenOpen(false);
      setNote('');
      setCustom('');
      setFilter('all');
      setPagerPage(0);
      load();
    } catch (err) {
      setGenErr(err.message);
    } finally {
      setGenning(false);
    }
  };

  const del = async (code) => {
    if (!window.confirm(t('invites_del_confirm', { code }))) return;
    try {
      await api.deleteInvite(code);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  // 状态筛选（前端过滤）
  const filtered = filter === 'all' ? rows : rows.filter((i) => i.status === filter);
  // 搜索：码 / 备注 / 使用人
  const kw = q.trim().toLowerCase();
  const shown = kw
    ? filtered.filter((i) => [i.code, i.note, i.used_by].some((s) => String(s || '').toLowerCase().includes(kw)))
    : filtered;

  const maxPage = Math.max(0, Math.ceil(shown.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = shown.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行规范：左=主操作（生成），右=辅助（状态筛选 + 搜索） */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setGenErr(''); setGenOpen(true); }}>
          {t('invites_btn_gen')}
        </Button>
        <Stack direction="row" spacing={1} alignItems="center">
          {STATUS_FILTERS.map((f) => (
            <Chip key={f.key} label={t(f.label)}
              color={filter === f.key ? 'primary' : 'default'}
              variant={filter === f.key ? 'filled' : 'outlined'}
              onClick={() => { setFilter(f.key); setPagerPage(0); }} />
          ))}
          <TextField size="small" placeholder={t('invites_search_ph')} sx={{ width: 220 }}
            value={q} onChange={(e) => { setQ(e.target.value); setPagerPage(0); }}
            InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }} />
        </Stack>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setError('')}>{error}</Alert>}

      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={shown.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('invites_col_code')}</TableCell>
              <TableCell>{t('invites_col_note')}</TableCell>
              <TableCell>{t('invites_col_used_by')}</TableCell>
              <TableCell>{t('col_created')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {rows.length === 0 ? t('invites_empty') : t('invites_no_match')}
              </TableCell></TableRow>
            )}
            {pagedRows.map((iv, idx) => (
              <TableRow key={iv.code} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {iv.status === 'unused' && (
                    <>
                      <Tooltip title={t('btn_copy')}><IconButton size="small" onClick={() => copyCode(iv.code)}><ContentCopyIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title={t('btn_del')}><IconButton size="small" color="error" onClick={() => del(iv.code)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                    </>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" label={iv.status === 'used' ? t('invites_st_used') : t('invites_st_unused')}
                    color={iv.status === 'used' ? 'default' : 'success'} variant="outlined" />
                </TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{iv.code}</TableCell>
                <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{iv.note || '-'}</TableCell>
                <TableCell>
                  {iv.used_by || '-'}
                  {iv.used_email && (
                    <Typography variant="caption" display="block" color="text.secondary" sx={{ fontSize: 11 }}>
                      {iv.used_email}
                    </Typography>
                  )}
                  {iv.used_at && (
                    <Typography variant="caption" display="block" color="text.secondary">
                      {new Date(iv.used_at).toLocaleString('zh-CN')}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {iv.created_at ? new Date(iv.created_at).toLocaleString('zh-CN') : '-'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

      {/* 生成弹窗 */}
      <Dialog open={genOpen} onClose={() => setGenOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('invites_gen_title')}</DialogTitle>
        <DialogContent>
          {genErr && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{genErr}</Alert>}
          <TextField label={t('invites_f_count')} type="number" size="small" fullWidth sx={{ mb: 2 }}
            value={count} onChange={(e) => setCount(e.target.value)}
            InputProps={{ inputProps: { min: 1, max: 50 } }} />
          <TextField label={t('invites_f_note')} size="small" fullWidth sx={{ mb: 2 }}
            value={note} onChange={(e) => setNote(e.target.value)} />
          <TextField label={t('invites_f_custom')} size="small" fullWidth
            value={custom} onChange={(e) => setCustom(e.target.value)} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setGenOpen(false)}>{t('btn_cancel')}</Button>
          <Button variant="contained" onClick={gen} disabled={genning}>
            {genning ? t('invites_gen_ing') : t('btn_confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
