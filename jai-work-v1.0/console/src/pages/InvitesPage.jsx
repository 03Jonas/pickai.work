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

const STATUS_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'unused', label: '未使用' },
  { key: 'used', label: '已使用' },
];

export default function InvitesPage() {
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
      setNotice(`已复制邀请码：${code}`);
    } catch {
      setError('复制失败，请手动选中复制');
    }
  };

  const gen = async () => {
    setGenErr('');
    const n = parseInt(count, 10) || 1;
    if (n < 1 || n > 50) { setGenErr('生成数量需在 1-50 之间'); return; }
    if (custom.trim() && n > 1) { setGenErr('使用自定义邀请码时，一次只能生成 1 个'); return; }
    setGenning(true);
    try {
      const r = await api.createInvites({ count: n, note: note.trim(), code: custom.trim() });
      setNotice(`已生成 ${r.invites.length} 个邀请码${r.invites[0]?.code ? `：${r.invites.map((i) => i.code).join('、')}` : ''}`);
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
    if (!window.confirm(`删除邀请码「${code}」？`)) return;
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
          生成邀请码
        </Button>
        <Stack direction="row" spacing={1} alignItems="center">
          {STATUS_FILTERS.map((f) => (
            <Chip key={f.key} label={f.label}
              color={filter === f.key ? 'primary' : 'default'}
              variant={filter === f.key ? 'filled' : 'outlined'}
              onClick={() => { setFilter(f.key); setPagerPage(0); }} />
          ))}
          <TextField size="small" placeholder="搜索码 / 备注 / 使用人…" sx={{ width: 220 }}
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
              <TableCell sx={{ whiteSpace: 'nowrap' }}>操作</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>邀请码</TableCell>
              <TableCell>备注</TableCell>
              <TableCell>使用人</TableCell>
              <TableCell>创建时间</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {rows.length === 0 ? '还没有邀请码——点击右上角「生成邀请码」' : '没有匹配的邀请码'}
              </TableCell></TableRow>
            )}
            {pagedRows.map((iv, idx) => (
              <TableRow key={iv.code} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {iv.status === 'unused' && (
                    <>
                      <Tooltip title="复制"><IconButton size="small" onClick={() => copyCode(iv.code)}><ContentCopyIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="删除"><IconButton size="small" color="error" onClick={() => del(iv.code)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                    </>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" label={iv.status === 'used' ? '已使用' : '未使用'}
                    color={iv.status === 'used' ? 'default' : 'success'} variant="outlined" />
                </TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{iv.code}</TableCell>
                <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{iv.note || '-'}</TableCell>
                <TableCell>
                  {iv.used_by || '-'}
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
        <DialogTitle sx={{ fontWeight: 700 }}>生成邀请码</DialogTitle>
        <DialogContent>
          {genErr && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{genErr}</Alert>}
          <TextField label="生成数量（1-50）" type="number" size="small" fullWidth sx={{ mb: 2 }}
            value={count} onChange={(e) => setCount(e.target.value)}
            InputProps={{ inputProps: { min: 1, max: 50 } }} />
          <TextField label="备注（给谁用的，可选）" size="small" fullWidth sx={{ mb: 2 }}
            value={note} onChange={(e) => setNote(e.target.value)} />
          <TextField label="自定义邀请码（可选，留空自动生成）" size="small" fullWidth
            value={custom} onChange={(e) => setCustom(e.target.value)} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setGenOpen(false)}>取消</Button>
          <Button variant="contained" onClick={gen} disabled={genning}>
            {genning ? '生成中…' : '生成'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
