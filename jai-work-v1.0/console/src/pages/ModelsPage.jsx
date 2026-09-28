import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, CircularProgress, Stack, IconButton, Tooltip, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { api } from '../api';
import PagedList from '../components/PagedList';

const PROVIDERS = ['deepseek', 'openai', 'moonshot', 'zhipu', 'qwen', 'custom'];

export default function ModelsPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // 分页
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(rows.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = rows.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ provider: 'deepseek', model: '', display_name: '', api_base: '', api_key: '', note: '', is_default: false });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.listModels();
      setRows(d.models || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openAdd = () => {
    setForm({ provider: 'deepseek', model: '', display_name: '', api_base: '', api_key: '', note: '', is_default: rows.length === 0 });
    setFormError('');
    setOpen(true);
  };

  const openEdit = (m) => {
    setForm({
      id: m.id, provider: m.provider, model: m.model, display_name: m.display_name || '',
      api_base: m.api_base || '', api_key: '', note: m.note || '', is_default: !!m.is_default,
    });
    setFormError('');
    setOpen(true);
  };

  const save = async () => {
    setFormError('');
    if (!form.model.trim()) { setFormError('模型名必填'); return; }
    setSaving(true);
    try {
      await api.saveModel(form);
      setOpen(false);
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (m) => {
    try {
      await api.toggleModel(m.id, m.status === 'active' ? 'disabled' : 'active');
      load();
    } catch (err) { alert(err.message); }
  };

  const setDefault = async (m) => {
    try {
      await api.setDefaultModel(m.id, true);
      load();
    } catch (err) { alert(err.message); }
  };

  const del = async (m) => {
    if (!window.confirm(`删除模型 ${m.provider}/${m.model}？`)) return;
    try {
      await api.deleteModel(m.id);
      load();
    } catch (err) { alert(err.message); }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" justifyContent="flex-end" sx={{ mb: 1, flexShrink: 0 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>添加模型</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, flexShrink: 0 }}>
        配置平台使用的 AI 模型（对话生成 / PRD 生成用）。带 ⭐ 的是当前兜底模型；用户自带 Key（BYOK）时优先用用户的。
        当前引擎仍为规则版演示，配置先落库，接真模型后自动生效。
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={rows.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>操作</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>默认</TableCell>
              <TableCell>供应商</TableCell>
              <TableCell>模型</TableCell>
              <TableCell>API 地址</TableCell>
              <TableCell>API Key</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && !loading && (
              <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                还没有配置模型——点击右上角「添加模型」
              </TableCell></TableRow>
            )}
            {pagedRows.map((m, idx) => (
              <TableRow key={m.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Button size="small" onClick={() => openEdit(m)}>编辑</Button>
                  <Button size="small" color={m.status === 'active' ? 'warning' : 'success'} onClick={() => toggle(m)}>
                    {m.status === 'active' ? '停用' : '启用'}
                  </Button>
                  <Tooltip title="删除"><IconButton size="small" color="error" onClick={() => del(m)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" label={m.status === 'active' ? '启用' : '停用'}
                    color={m.status === 'active' ? 'success' : 'default'} variant="outlined" />
                </TableCell>
                <TableCell>
                  {m.is_default ? (
                    <StarIcon sx={{ color: '#F59E0B' }} fontSize="small" />
                  ) : (
                    <Tooltip title="设为默认">
                      <IconButton size="small" onClick={() => setDefault(m)}><StarBorderIcon fontSize="small" /></IconButton>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell><Chip size="small" label={m.provider} variant="outlined" /></TableCell>
                <TableCell sx={{ fontWeight: 600 }}>{m.model}</TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{m.api_base || '-'}</TableCell>
                <TableCell sx={{ fontSize: 12 }}>{m.api_key || '（未填）'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{form.id ? '编辑模型' : '添加模型'}</DialogTitle>
        <DialogContent>
          {formError && <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="供应商" size="small"
              value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
              {PROVIDERS.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
            <TextField label="模型名" size="small" placeholder="deepseek-chat / gpt-4o / kimi…"
              value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            <TextField label="显示名（可选）" size="small"
              value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
            <TextField label="API 地址（可选，默认官方地址）" size="small"
              value={form.api_base} onChange={(e) => setForm({ ...form, api_base: e.target.value })} />
            <TextField label={form.id ? 'API Key（留空保持不变）' : 'API Key（平台兜底，BYOK 用户不需要）'} size="small" type="password"
              value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} />
            <TextField label="备注（可选）" size="small"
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
