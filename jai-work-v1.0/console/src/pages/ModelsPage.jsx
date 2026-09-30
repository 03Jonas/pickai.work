import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, TextField, Alert, CircularProgress, Stack, IconButton, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { api } from '../api';
import PagedList from '../components/PagedList';
import PageToolbar from '../components/PageToolbar';
import FormDialog from '../components/FormDialog';
import { useT } from '../i18n';

export default function ModelsPage() {
  const t = useT();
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
  const [form, setForm] = useState({ model: '', display_name: '', api_base: '', api_key: '', note: '', is_default: false });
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
    setForm({ model: '', display_name: '', api_base: '', api_key: '', note: '', is_default: rows.length === 0 });
    setFormError('');
    setOpen(true);
  };

  const openEdit = (m) => {
    // provider 不再在表单展示/编辑，编辑时透传存量值避免被兜底值改写
    setForm({
      id: m.id, provider: m.provider, model: m.model, display_name: m.display_name || '',
      api_base: m.api_base || '', api_key: '', note: m.note || '', is_default: !!m.is_default,
    });
    setFormError('');
    setOpen(true);
  };

  const save = async () => {
    setFormError('');
    if (!form.model.trim()) { setFormError(t('models_err_model')); return; }
    setSaving(true);
    try {
      // 对齐用户端 BYOK：先真调一次模型接口验证，通过才落库（编辑时 Key 留空由服务端沿用已存 Key 验证）
      const v = await api.verifyModel(form);
      if (!v.ok) { setFormError(v.error || t('models_verify_fail')); return; }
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
    if (!window.confirm(t('models_del_confirm', { model: `${m.provider}/${m.model}` }))) return;
    try {
      await api.deleteModel(m.id);
      load();
    } catch (err) { alert(err.message); }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行规范：左=主操作（新增），右=辅助 */}
      <PageToolbar
        primary={(
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('models_btn_add')}</Button>
        )}
      />
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={rows.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('models_col_default')}</TableCell>
              <TableCell>{t('models_col_model')}</TableCell>
              <TableCell>{t('models_col_apibase')}</TableCell>
              <TableCell>{t('models_col_apikey')}</TableCell>
              <TableCell>{t('models_col_note')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && !loading && (
              <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                {t('models_empty')}
              </TableCell></TableRow>
            )}
            {pagedRows.map((m, idx) => (
              <TableRow key={m.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={t('btn_edit')}>
                    <IconButton size="small" onClick={() => openEdit(m)}><EditOutlinedIcon fontSize="small" /></IconButton>
                  </Tooltip>
                  <Tooltip title={m.status === 'active' ? t('st_disabled') : t('st_active')}>
                    <IconButton size="small" color={m.status === 'active' ? 'warning' : 'success'} onClick={() => toggle(m)}>
                      {m.status === 'active' ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={t('btn_del')}><IconButton size="small" color="error" onClick={() => del(m)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" label={m.status === 'active' ? t('st_active') : t('st_disabled')}
                    color={m.status === 'active' ? 'success' : 'default'} variant="outlined" />
                </TableCell>
                <TableCell>
                  {m.is_default ? (
                    <StarIcon sx={{ color: '#F59E0B' }} fontSize="small" />
                  ) : (
                    <Tooltip title={t('models_set_default')}>
                      <IconButton size="small" onClick={() => setDefault(m)}><StarBorderIcon fontSize="small" /></IconButton>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>{m.model}</TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{m.api_base || '-'}</TableCell>
                <TableCell sx={{ fontSize: 12 }}>{m.api_key || t('models_no_key')}</TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.note || '-'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

      {/* 添加/编辑弹窗（保存 = 先真调验证再落库，见 save） */}
      <FormDialog
        open={open} onClose={() => setOpen(false)} maxWidth="sm"
        title={form.id ? t('models_dialog_edit') : t('models_dialog_add')}
        busy={saving} error={formError}
        submitLabel={t('models_verify_save')}
        onSubmit={save}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('models_f_model')} size="small" placeholder={t('models_f_model_ph')}
            value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          <TextField label={t('models_f_display')} size="small"
            value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
          {/* autoComplete：服务商 api_base / api_key 非站点账号密码，显式声明防浏览器密码管理器误填 */}
          <TextField label={t('models_f_apibase')} size="small" name="model_api_base" autoComplete="off"
            value={form.api_base} onChange={(e) => setForm({ ...form, api_base: e.target.value })} />
          <TextField label={form.id ? t('models_f_apikey_edit') : t('models_f_apikey_add')} size="small" type="password"
            name="model_api_key" autoComplete="new-password"
            value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} />
          <TextField label={t('models_f_note')} size="small"
            value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Stack>
      </FormDialog>
    </Box>
  );
}
