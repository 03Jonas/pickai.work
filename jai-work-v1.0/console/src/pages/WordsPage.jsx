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
import ImportExport from '../components/ImportExport';
import { useT } from '../i18n';

const LEVEL_META = {
  block: { labelKey: 'words_level_block', color: 'error', icon: <BlockIcon fontSize="small" /> },
  warn: { labelKey: 'words_level_warn', color: 'warning', icon: <WarningAmberIcon fontSize="small" /> },
  hint: { labelKey: 'words_level_hint', color: 'info', icon: <InfoOutlinedIcon fontSize="small" /> },
};

export default function WordsPage() {
  const t = useT();
  // 导入模板与级别解析跟随当前语言；同时接受中/英文级别名与 key 本身
  const WORDS_TEMPLATE = {
    headers: [t('words_col_word'), t('words_col_level'), t('words_col_category'), t('words_col_note')],
    rows: [[t('words_tpl_example'), t('words_level_block'), t('words_tpl_cat'), t('words_tpl_note')]],
  };
  const LEVEL_BY_LABEL = {
    block: 'block', warn: 'warn', hint: 'hint',
    [t('words_level_block')]: 'block', [t('words_level_warn')]: 'warn', [t('words_level_hint')]: 'hint',
  };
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
    if (!form.word.trim()) { setFormError(t('words_err_word')); return; }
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
    if (!window.confirm(t('words_del_confirm', { word: w.word }))) return;
    try {
      await api.deleteWord(w.id);
      load();
    } catch (err) { alert(err.message); }
  };

  // ---- 导入导出（公共组件 ImportExport） ----
  const parseRows = (dataRows) => dataRows.map((r, i) => {
    const word = (r[0] || '').trim();
    if (!word) throw new Error(t('words_err_row_word', { row: i + 2 }));
    const lvRaw = (r[1] || '').trim();
    const level = LEVEL_BY_LABEL[lvRaw] || (LEVEL_META[lvRaw] ? lvRaw : null);
    if (!level) throw new Error(t('words_err_row_level', { row: i + 2, lv: lvRaw || t('words_tpl_empty') }));
    return { word, level, category: (r[2] || '').trim(), note: (r[3] || '').trim() };
  });

  const getDuplicates = async (data) => {
    const existing = new Set(rows.map((w) => w.word));
    const seen = new Set(); const dups = [];
    for (const d of data) {
      if (existing.has(d.word) || seen.has(d.word)) dups.push(d.word);
      seen.add(d.word);
    }
    return dups;
  };

  const doImport = (data, mode) => api.importWords(data, mode);

  const exportData = async () => ({
    headers: WORDS_TEMPLATE.headers,
    rows: rows.map((w) => [w.word, t(LEVEL_META[w.level]?.labelKey || w.level), w.category || '', w.note || '']),
  });

  // 分页（筛选 + 搜索后的 filtered 基础上切片）
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(filtered.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = filtered.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行规范：左=主操作（新增 + 导入导出），右=辅助（级别筛选 + 搜索） */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0 }}>
        <Stack direction="row" spacing={1}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('words_btn_add')}</Button>
          <ImportExport
            name={t('words_name')} fileName="sensitive-words"
            template={WORDS_TEMPLATE} parseRows={parseRows}
            getDuplicates={getDuplicates} doImport={doImport}
            exportData={exportData} onDone={load}
          />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          {['all', 'block', 'warn', 'hint'].map((lv) => (
            <Chip key={lv} label={lv === 'all' ? t('words_filter_all') : t(LEVEL_META[lv].labelKey)}
              color={lv === 'all' ? 'default' : LEVEL_META[lv].color}
              variant={filter === lv ? 'filled' : 'outlined'}
              onClick={() => { setFilter(lv); setPagerPage(0); }} />
          ))}
          <TextField size="small" placeholder={t('words_search_ph')} sx={{ width: 220 }}
            value={q} onChange={(e) => { setQ(e.target.value); setPagerPage(0); }}
            InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }} />
        </Stack>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }}>{error}</Alert>}

      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={filtered.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('words_col_word')}</TableCell>
              <TableCell>{t('words_col_level')}</TableCell>
              <TableCell>{t('words_col_category')}</TableCell>
              <TableCell>{t('words_col_note')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filtered.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                {t('words_empty')}
              </TableCell></TableRow>
            )}
            {pagedRows.map((w, idx) => {
              const meta = LEVEL_META[w.level] || LEVEL_META.warn;
              return (
                <TableRow key={w.id} hover sx={{ opacity: w.enabled ? 1 : 0.5 }}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title={t('btn_edit')}><IconButton size="small" onClick={() => openEdit(w)}><EditOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title={t('btn_del')}><IconButton size="small" color="error" onClick={() => del(w)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                  <TableCell>
                    <Chip size="small" label={w.enabled ? t('words_st_enabled') : t('words_st_disabled')}
                      color={w.enabled ? 'success' : 'default'} variant="outlined" onClick={() => toggleEnabled(w)} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{w.word}</TableCell>
                  <TableCell>
                    <Chip size="small" icon={meta.icon} label={t(meta.labelKey)} color={meta.color} variant="outlined" />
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
        <DialogTitle sx={{ fontWeight: 700 }}>{editing ? t('words_dialog_edit') : t('words_dialog_add')}</DialogTitle>
        <DialogContent>
          {formError && <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('words_f_word')} size="small" fullWidth autoFocus
              value={form.word} disabled={!!editing}
              onChange={(e) => setForm({ ...form, word: e.target.value })} />
            <TextField select label={t('words_f_level')} size="small" fullWidth
              value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
              {Object.entries(LEVEL_META).map(([lv, m]) => (
                <MenuItem key={lv} value={lv}>{t(m.labelKey)}</MenuItem>
              ))}
            </TextField>
            <TextField label={t('words_f_category')} size="small" fullWidth
              value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            <TextField label={t('words_f_note2')} size="small" fullWidth multiline minRows={2}
              value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={saving} onClick={save}>
            {saving ? <CircularProgress size={18} /> : t('btn_save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
