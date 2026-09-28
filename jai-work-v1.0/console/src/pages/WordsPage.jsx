import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, CircularProgress, Stack, IconButton, Tooltip, MenuItem, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/Search';
import BlockIcon from '@mui/icons-material/Block';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../api';
import PagedList from '../components/PagedList';

const LEVEL_META = {
  block: { label: '拦截', color: 'error', icon: <BlockIcon fontSize="small" />, desc: '命中直接禁止生成' },
  warn: { label: '警告', color: 'warning', icon: <WarningAmberIcon fontSize="small" />, desc: '命中提示但可继续' },
  hint: { label: '提示', color: 'info', icon: <InfoOutlinedIcon fontSize="small" />, desc: '命中仅作提醒' },
};

export default function WordsPage() {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('all');     // all / block / warn / hint
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);    // 编辑中的词条
  const [form, setForm] = useState({ word: '', level: 'block', category: '自定义', note: '' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.listWords();
      setRows(d.words || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = rows.filter((w) =>
    (filter === 'all' || w.level === filter) &&
    (!q.trim() || w.word.includes(q.trim()) || (w.category || '').includes(q.trim()))
  );

  const openAdd = () => {
    setEditing(null);
    setForm({ word: '', level: 'block', category: '自定义', note: '' });
    setFormError('');
    setOpen(true);
  };

  const openEdit = (w) => {
    setEditing(w);
    setForm({ word: w.word, level: w.level, category: w.category || '', note: w.note || '' });
    setFormError('');
    setOpen(true);
  };

  const save = async () => {
    setFormError('');
    if (!form.word.trim()) { setFormError('敏感词必填'); return; }
    setSaving(true);
    try {
      if (editing) {
        await api.updateWord(editing.id, form);
      } else {
        await api.createWord(form);
      }
      setOpen(false);
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (w) => {
    try {
      await api.updateWord(w.id, { enabled: !w.enabled });
      load();
    } catch (err) { alert(err.message); }
  };

  const del = async (w) => {
    if (!window.confirm(`删除敏感词「${w.word}」？`)) return;
    try {
      await api.deleteWord(w.id);
      load();
    } catch (err) { alert(err.message); }
  };

  const count = (lv) => rows.filter((w) => w.level === lv && w.enabled).length;

  // 分页（筛选 + 搜索后的 filtered 基础上切片）
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(filtered.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = filtered.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" justifyContent="flex-end" sx={{ mb: 1 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>添加敏感词</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        生成应用时会扫描这些词（你写的行业内容，自己往里加）。分类说明：
        <Chip size="small" sx={{ ml: 1 }} label={`拦截 ${count('block')}`} color="error" variant="outlined" />
        <Chip size="small" sx={{ ml: 1 }} label={`警告 ${count('warn')}`} color="warning" variant="outlined" />
        <Chip size="small" sx={{ ml: 1 }} label={`提示 ${count('hint')}`} color="info" variant="outlined" />
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 工具条：级别筛选 + 搜索 */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, alignItems: 'center' }}>
        {['all', 'block', 'warn', 'hint'].map((lv) => (
          <Chip key={lv} label={lv === 'all' ? '全部' : LEVEL_META[lv].label}
            color={lv === 'all' ? 'default' : LEVEL_META[lv].color}
            variant={filter === lv ? 'filled' : 'outlined'}
            onClick={() => setFilter(lv)} />
        ))}
        <Box sx={{ flex: 1 }} />
        <TextField size="small" placeholder="搜索词或分类…" sx={{ width: 220 }}
          value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }} />
      </Stack>

      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={filtered.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>操作</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>敏感词</TableCell>
              <TableCell>级别</TableCell>
              <TableCell>分类</TableCell>
              <TableCell>备注</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filtered.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                没有匹配的词条
              </TableCell></TableRow>
            )}
            {pagedRows.map((w, idx) => {
              const meta = LEVEL_META[w.level] || LEVEL_META.warn;
              return (
                <TableRow key={w.id} hover sx={{ opacity: w.enabled ? 1 : 0.5 }}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title="编辑"><IconButton size="small" onClick={() => openEdit(w)}><EditOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="删除"><IconButton size="small" color="error" onClick={() => del(w)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                  <TableCell>
                    <Chip size="small" label={w.enabled ? '启用' : '停用'}
                      color={w.enabled ? 'success' : 'default'} variant="outlined" onClick={() => toggleEnabled(w)} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{w.word}</TableCell>
                  <TableCell>
                    <Chip size="small" icon={meta.icon} label={meta.label} color={meta.color} variant="outlined" />
                  </TableCell>
                  <TableCell>{w.category || '-'}</TableCell>
                  <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {w.note || '-'}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </PagedList>

      {/* 添加/编辑弹窗 */}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{editing ? '编辑敏感词' : '添加敏感词'}</DialogTitle>
        <DialogContent>
          {formError && <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="敏感词" size="small" fullWidth autoFocus
              value={form.word} disabled={!!editing}
              onChange={(e) => setForm({ ...form, word: e.target.value })} />
            <TextField select label="级别" size="small" fullWidth
              value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
              {Object.entries(LEVEL_META).map(([lv, m]) => (
                <MenuItem key={lv} value={lv}>{m.label}——{m.desc}</MenuItem>
              ))}
            </TextField>
            <TextField label="分类" size="small" fullWidth
              value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            <TextField label="备注（可选，为什么加它）" size="small" fullWidth multiline minRows={2}
              value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)}>取消</Button>
          <Button variant="contained" disabled={saving} onClick={save}>
            {saving ? <CircularProgress size={18} /> : '保存'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
