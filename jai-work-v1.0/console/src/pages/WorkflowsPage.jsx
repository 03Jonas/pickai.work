/**
 * JAI-work 业务中台 · 工作流（v2.1）
 * - 列表形态与「模型管理」一致：工具行 + 分页表格（PagedList / PageToolbar）
 * - 行内操作：进编辑器 / 改文案 / 恢复内置文案 / 上移下移排序 / 删除（仅自定义）
 * - 排序直接决定**用户端向导卡片的顺序**；新建 = 派生自定义模式（主流程不变，差异靠提示词 + Skill）
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Button, Stack, Chip, Alert, Tooltip, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
} from '@mui/material';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../api';
import { useT } from '../i18n';
import PagedList from '../components/PagedList';
import PageToolbar from '../components/PageToolbar';
import WorkflowEditor from './WorkflowEditor';

const ellipsis = { maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
// 可作为派生来源的内置模式（与 server 的 BUILTIN_MODES 对齐）
const BASE_MODES = ['site', 'portal', 'tool', 'doc', 'chat'];
const EMPTY_DRAFT = { key: '', name: '', desc: '', baseMode: 'site' };

export default function WorkflowsPage() {
  const t = useT();
  const [modes, setModes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);   // 进入工作流编辑器的模式
  const [metaEdit, setMetaEdit] = useState(null); // 文案编辑弹窗 {mode, meta}
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false); // 新建弹窗
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [delTarget, setDelTarget] = useState(null);    // 删除确认的目标模式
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
      setModes((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)));
      setMetaEdit(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const resetMeta = async (mode) => {
    try {
      const r = await api.saveMode(mode, { meta: { name: '', desc: '', type_name: '' } });
      setModes((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)));
    } catch (e) {
      setError(e.message);
    }
  };

  const move = async (mode, dir) => {
    try {
      await api.moveMode(mode, dir);
      load(); // 顺序即语义，直接重拉保证与服务端一致
    } catch (e) {
      setError(e.message);
    }
  };

  const doCreate = async () => {
    setSaving(true);
    try {
      await api.createMode(draft);
      setCreateOpen(false);
      setDraft(EMPTY_DRAFT);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    setSaving(true);
    try {
      await api.deleteMode(delTarget);
      setDelTarget(null);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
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
        onSaved={(r) => setModes((list) => list.map((m) => (m.mode === r.mode ? { ...m, ...r } : m)))}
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
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
            <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => { setDraft(EMPTY_DRAFT); setCreateOpen(true); }}>
              {t('wf_new')}
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 640, lineHeight: 1.5 }}>
              {t('wf_list_hint')}
            </Typography>
          </Stack>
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
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('wf_max_fix')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {modes.length === 0 && !loading && (
              <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                {t('wf_empty')}
              </TableCell></TableRow>
            )}
            {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
            {pagedRows.map((row, idx) => {
              const globalIdx = safePage * rowsPerPage + idx;
              return (
                <TableRow key={row.mode} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title={t('wf_edit_flow')}>
                      <IconButton size="small" onClick={() => setEditing(row.mode)}>
                        <TuneOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={t('wf_edit_meta')}>
                      <IconButton size="small" onClick={() => setMetaEdit({ mode: row.mode, meta: { ...row.meta } })}>
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    {row.meta.overridden && (
                      <Tooltip title={t('wf_reset_meta')}>
                        <IconButton size="small" onClick={() => resetMeta(row.mode)}>
                          <RestartAltOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title={t('wf_move_up')}>
                      <span>
                        <IconButton size="small" disabled={globalIdx === 0} onClick={() => move(row.mode, 'up')}>
                          <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title={t('wf_move_down')}>
                      <span>
                        <IconButton size="small" disabled={globalIdx === modes.length - 1} onClick={() => move(row.mode, 'down')}>
                          <ArrowDownwardIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title={row.builtin ? t('wf_builtin_locked') : t('wf_delete')}>
                      <span>
                        <IconButton size="small" color="error" disabled={row.builtin} onClick={() => setDelTarget(row.mode)}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{globalIdx + 1}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" color={row.builtin ? 'default' : 'primary'}
                      label={row.builtin ? t('wf_builtin') : t('wf_custom')} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {row.meta.name}
                    <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontWeight: 400 }}>
                      {row.mode}{!row.builtin && ` · ${t('wf_derived')} ${row.baseMode}`}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', ...ellipsis }}>
                    <Tooltip title={row.meta.desc || ''}><span>{row.meta.desc}</span></Tooltip>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.config.maxFixAttempts}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </PagedList>

      {/* 新建工作流（派生自定义模式：主流程不变，差异靠提示词 + Skill） */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_new_title')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('wf_new_key')} size="small" required value={draft.key}
              helperText={t('wf_new_key_hint')}
              onChange={(e) => setDraft((s) => ({ ...s, key: e.target.value.trim().toLowerCase() }))} />
            <TextField label={t('wf_new_name')} size="small" required value={draft.name}
              onChange={(e) => setDraft((s) => ({ ...s, name: e.target.value }))} />
            <TextField label={t('wf_meta_desc')} size="small" multiline minRows={2} value={draft.desc}
              onChange={(e) => setDraft((s) => ({ ...s, desc: e.target.value }))} />
            <TextField select label={t('wf_new_base')} size="small" value={draft.baseMode}
              helperText={t('wf_new_base_hint')}
              onChange={(e) => setDraft((s) => ({ ...s, baseMode: e.target.value }))}>
              {BASE_MODES.map((m) => {
                const cur = modes.find((x) => x.mode === m);
                return <MenuItem key={m} value={m}>{cur?.meta?.name || m}（{m}）</MenuItem>;
              })}
            </TextField>
            <Alert severity="info" sx={{ py: 0.5 }}>{t('wf_new_note')}</Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={saving || !draft.key || !draft.name} onClick={doCreate}>{t('save')}</Button>
        </DialogActions>
      </Dialog>

      {/* 删除确认（仅自定义模式） */}
      <Dialog open={!!delTarget} onClose={() => setDelTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_delete')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('wf_delete_confirm')}</Typography>
          <Typography variant="body2" sx={{ mt: 1, fontFamily: 'monospace' }}>{delTarget}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDelTarget(null)}>{t('btn_cancel')}</Button>
          <Button color="error" variant="contained" disabled={saving} onClick={doDelete}>{t('btn_delete')}</Button>
        </DialogActions>
      </Dialog>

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
