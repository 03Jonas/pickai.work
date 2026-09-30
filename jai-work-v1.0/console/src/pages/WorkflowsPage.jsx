/**
 * JAI-work 业务中台 · 工作流（v2）
 * - 列表形态与「模型管理」一致：工具行 + 分页表格（PagedList / PageToolbar）
 * - 行内操作：编辑文案（同步用户端向导卡片）/ 恢复内置文案 / 进入工作流编辑器
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Button, Stack, Chip, Alert, Tooltip, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField,
} from '@mui/material';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import { useT } from '../i18n';
import PagedList from '../components/PagedList';
import PageToolbar from '../components/PageToolbar';
import WorkflowEditor from './WorkflowEditor';

const ellipsis = { maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function WorkflowsPage() {
  const t = useT();
  const [modes, setModes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);   // 进入工作流编辑器的模式
  const [metaEdit, setMetaEdit] = useState(null); // 文案编辑弹窗 {mode, meta}
  const [saving, setSaving] = useState(false);
  // 分页
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const load = () => {
    setLoading(true);
    api.listModes()
      .then((d) => setModes(d.modes || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const saveMeta = async (meta) => {
    setSaving(true);
    try {
      const r = await api.saveMode(metaEdit.mode, { meta });
      setModes((list) => list.map((m) => (m.mode === r.mode ? r : m)));
      setMetaEdit(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const resetMeta = async (mode) => {
    try {
      const r = await api.saveMode(mode, { meta: { name: '', desc: '', examples: '', emoji: '', type_name: '' } });
      setModes((list) => list.map((m) => (m.mode === r.mode ? r : m)));
    } catch (e) {
      setError(e.message);
    }
  };

  // 编辑器视图
  if (editing) {
    const cur = modes.find((m) => m.mode === editing);
    return (
      <WorkflowEditor
        mode={editing}
        meta={cur?.meta}
        initialConfig={cur?.config}
        onBack={() => { setEditing(null); load(); }}
        onSaved={(r) => setModes((list) => list.map((m) => (m.mode === r.mode ? r : m)))}
      />
    );
  }

  const maxPage = Math.max(0, Math.ceil(modes.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = modes.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={(
          <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 760, lineHeight: 1.5 }}>
            {t('wf_list_hint')}
          </Typography>
        )}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={load}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      />
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setError('')}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={modes.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('wf_meta_name')}</TableCell>
              <TableCell>{t('wf_meta_desc')}</TableCell>
              <TableCell>{t('wf_meta_examples')}</TableCell>
              <TableCell>{t('wf_generator')}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('wf_max_fix')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {modes.length === 0 && !loading && (
              <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                {t('wf_empty')}
              </TableCell></TableRow>
            )}
            {pagedRows.map((m, idx) => (
              <TableRow key={m.mode} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Button size="small" startIcon={<TuneOutlinedIcon />} onClick={() => setEditing(m.mode)}>
                    {t('wf_edit_flow')}
                  </Button>
                  <Tooltip title={t('wf_edit_meta')}>
                    <IconButton size="small" onClick={() => setMetaEdit({ mode: m.mode, meta: { ...m.meta } })}>
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  {m.meta.overridden && (
                    <Tooltip title={t('wf_reset_meta')}>
                      <IconButton size="small" onClick={() => resetMeta(m.mode)}>
                        <RestartAltOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={m.meta.overridden ? 'primary' : 'default'}
                    label={m.meta.overridden ? t('wf_customized') : t('wf_builtin')} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  <Box component="span" sx={{ mr: 0.75 }}>{m.meta.emoji}</Box>{m.meta.name}
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', ...ellipsis }}>
                  <Tooltip title={m.meta.desc || ''}><span>{m.meta.desc}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <Tooltip title={m.meta.examples || ''}><span>{m.meta.examples}</span></Tooltip>
                </TableCell>
                <TableCell>
                  <Chip size="small" label={m.config.generator === 'auto' ? t('wf_gen_auto') : t('wf_gen_template')} />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{m.config.maxFixAttempts}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PagedList>

      {/* 文案编辑弹窗（保存后同步用户端向导卡片） */}
      <Dialog open={!!metaEdit} onClose={() => setMetaEdit(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_edit_meta')}</DialogTitle>
        <DialogContent>
          {metaEdit && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('wf_meta_name')} size="small" value={metaEdit.meta.name}
                onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, name: e.target.value } }))} />
              <TextField label={t('wf_meta_desc')} size="small" multiline minRows={2} value={metaEdit.meta.desc}
                onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, desc: e.target.value } }))} />
              <TextField label={t('wf_meta_examples')} size="small" value={metaEdit.meta.examples}
                onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, examples: e.target.value } }))} />
              <TextField label={t('wf_meta_emoji')} size="small" sx={{ width: 140 }} value={metaEdit.meta.emoji}
                onChange={(e) => setMetaEdit((s) => ({ ...s, meta: { ...s.meta, emoji: e.target.value } }))} />
              <Alert severity="info" sx={{ py: 0.5 }}>{t('wf_meta_sync_hint')}</Alert>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMetaEdit(null)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={saving} onClick={() => saveMeta(metaEdit.meta)}>{t('save')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
