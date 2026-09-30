/**
 * JAI-work 业务中台 · Skill 仓库
 * skill = markdown 提示词片段（领域知识包），供工作流 LLM 节点挂载，执行时注入模型。
 * 支持：新建（粘贴文本 / 上传 .md/.txt 文件）、编辑、启停、删除。
 * 列表形态与「模型管理」一致：工具行 + 分页表格（PagedList / PageToolbar）。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Button, Chip, Alert, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, IconButton, Tooltip, Stack, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import { useT } from '../i18n';
import PagedList from '../components/PagedList';
import PageToolbar from '../components/PageToolbar';

const EMPTY = { id: '', name: '', description: '', content: '', enabled: true };
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function SkillsPage() {
  const t = useT();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // {id?, name...} | null
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const fileRef = useRef(null);
  // 分页
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(list.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = list.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  const load = () => {
    setLoading(true);
    api.listSkills()
      .then((d) => setList(d.skills || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveSkill(editing);
      setList((l) => {
        const next = l.filter((x) => x.id !== r.skill.id);
        return [r.skill, ...next];
      });
      setEditing(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s) => {
    try {
      await api.saveSkill({ ...s, enabled: !s.enabled });
      setList((l) => l.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (id) => {
    try {
      await api.deleteSkill(id);
      setList((l) => l.filter((x) => x.id !== id));
      setConfirmDel(null);
    } catch (e) {
      setError(e.message);
    }
  };

  // 上传 .md/.txt → 填入编辑器内容
  const onFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 64 * 1024) { setError(t('sk_file_too_big')); e.target.value = ''; return; }
    const rd = new FileReader();
    rd.onload = () => {
      const text = String(rd.result || '');
      setEditing((s) => ({ ...(s || EMPTY), content: text, name: (s?.name || f.name.replace(/\.(md|txt|markdown)$/i, '')) }));
    };
    rd.readAsText(f, 'utf-8');
    e.target.value = '';
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={(
          <>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ ...EMPTY })}>
              {t('sk_new')}
            </Button>
            <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => fileRef.current?.click()}>
              {t('sk_upload')}
            </Button>
            <input ref={fileRef} type="file" accept=".md,.markdown,.txt" hidden onChange={onFile} />
            <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 340, lineHeight: 1.5 }}>
              {t('sk_hint')}
            </Typography>
          </>
        )}
        right={(
          <>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {t('sk_count', { n: list.length, on: list.filter((s) => s.enabled).length })}
            </Typography>
            <Tooltip title={t('btn_refresh')}>
              <IconButton size="small" onClick={load}><RefreshIcon fontSize="small" /></IconButton>
            </Tooltip>
          </>
        )}
      />
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setError('')}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={list.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell sx={{ minWidth: 140 }}>{t('sk_name')}</TableCell>
              <TableCell>{t('sk_col_desc')}</TableCell>
              <TableCell>{t('sk_col_content')}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_col_size')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {list.length === 0 && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                {t('sk_empty')}
              </TableCell></TableRow>
            )}
            {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
            {pagedRows.map((row, idx) => {
              const excerpt = (row.content || '').replace(/\s+/g, ' ').trim();
              return (
                <TableRow key={row.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title={t('edit')}>
                      <IconButton size="small" onClick={() => setEditing({ ...row })}><EditOutlinedIcon fontSize="small" /></IconButton>
                    </Tooltip>
                    <Tooltip title={row.enabled ? t('sk_disable') : t('sk_enable')}>
                      <IconButton size="small" color={row.enabled ? 'warning' : 'success'} onClick={() => toggle(row)}>
                        {row.enabled ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                      </IconButton>
                    </Tooltip>
                    {row.builtin ? (
                      <Tooltip title={t('sk_builtin_locked')}>
                        <span><IconButton size="small" disabled><DeleteOutlineIcon fontSize="small" /></IconButton></span>
                      </Tooltip>
                    ) : (
                      <Tooltip title={t('delete')}>
                        <IconButton size="small" color="error" onClick={() => setConfirmDel(row)}><DeleteOutlineIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{safePage * rowsPerPage + idx + 1}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" color={row.enabled ? 'success' : 'default'}
                      label={row.enabled ? t('st_active') : t('sk_disabled')} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600, maxWidth: 280, ...ellipsis }}>
                    {row.builtin && (
                      <Chip size="small" label={t('sk_builtin')} color="primary" variant="outlined"
                        sx={{ mr: 0.75, height: 18, fontSize: 11, verticalAlign: 'middle' }} />
                    )}
                    <span>{row.name}</span>
                  </TableCell>
                  <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', maxWidth: 260, ...ellipsis }}>
                    <Tooltip title={row.description || ''}><span>{row.description || '-'}</span></Tooltip>
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 380, ...ellipsis }}>
                    <Tooltip title={excerpt.slice(0, 300)}><span>{excerpt.slice(0, 120)}</span></Tooltip>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12, color: 'text.secondary' }}>
                    {t('sk_size', { n: (row.content || '').length })}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </PagedList>

      {/* 新建 / 编辑弹窗 */}
      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{editing?.id ? t('sk_edit') : t('sk_new')}</DialogTitle>
        <DialogContent>
          {editing && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('sk_name')} size="small" value={editing.name} required
                onChange={(e) => setEditing((s) => ({ ...s, name: e.target.value }))} />
              <TextField label={t('sk_desc')} size="small" value={editing.description}
                onChange={(e) => setEditing((s) => ({ ...s, description: e.target.value }))} />
              <TextField label={t('sk_content')} multiline minRows={10} maxRows={22} value={editing.content} required
                placeholder={t('sk_content_ph')}
                onChange={(e) => setEditing((s) => ({ ...s, content: e.target.value }))}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end" sx={{ alignSelf: 'flex-start', mt: 1 }}>
                      <Tooltip title={t('sk_upload')}>
                        <IconButton size="small" onClick={() => fileRef.current?.click()}><UploadFileRoundedIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    </InputAdornment>
                  ),
                }} />
              <Alert severity="info" sx={{ py: 0.5 }}>{t('sk_content_hint')}</Alert>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={saving || !editing?.name?.trim() || !editing?.content?.trim()} onClick={save}>
            {t('save')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除确认 */}
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)}>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('sk_del_title')}</DialogTitle>
        <DialogContent>
          <Typography>{t('sk_del_msg', { name: confirmDel?.name || '' })}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDel(null)}>{t('btn_cancel')}</Button>
          <Button color="error" variant="contained" onClick={() => remove(confirmDel.id)}>{t('delete')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
