/**
 * JAI-work 业务中台 · 公告管理
 *
 * 中台发布公告 → 用户端「消息中心」接收。能力：
 *   - 富文本内容（RichTextEditor；服务端白名单清理后落库）
 *   - 定向推送：全体 / 按分组（多选）/ 按指定人（多选）
 *   - 撤回：撤回后用户端立即不可见（`status=retracted`，记录保留可审计）
 *   - SSE：发布/撤回实时推给目标用户（用户端消息红点即时更新）
 *
 * 列表形态（2026-10-04 改版）：卡片式 → **分页表格**，与其他中台数据管理页统一
 * （`CrudPage` + `useCrudList`）：工具行（新建 ｜ 状态筛选 + 搜索 + 刷新）+ 分页表格。
 * 列序按《17-设计规范》§6.2：操作 → # → 状态 → 主名称 → 属性 → 时间（最右）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Stack, Typography, Button, Chip, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, RadioGroup, Radio, FormControlLabel, Tooltip, IconButton,
  List, ListItemButton, ListItemText, Checkbox,
  Table, TableHead, TableBody, TableRow, TableCell,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import CrudPage from '../components/CrudPage';
import FilterChips from '@shared/components/FilterChips';
import BusyButton from '@shared/components/BusyButton';
import RichTextEditor from '../components/RichTextEditor';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useConfirm } from '@shared/components/ConfirmDialog';

const EMPTY = { id: null, title: '', contentHtml: '', scope: 'public', groupIds: [], userIds: [] };
const STATUS_FILTERS = [
  { key: 'all', label: 'an_filter_all' },
  { key: 'published', label: 'an_status_published' },
  { key: 'retracted', label: 'an_status_retracted' },
];
/** 表格长文本列统一单行截断（完整内容在弹窗里看） */
const CELL_ELLIPSIS = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function AnnouncementsPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();
  const [dlg, setDlg] = useState(null); // { form }
  const [dlgErr, setDlgErr] = useState(''); // 弹窗内就地报错（弹窗是 modal，页面级错误条会被挡住）
  const [groups, setGroups] = useState([]);
  const [users, setUsers] = useState([]);
  const [userQ, setUserQ] = useState('');
  const [saving, setSaving] = useState(false);

  // 列表状态（拉取 / 状态筛选 / 搜索 / 分页）统一交给公共 hook
  const list = useCrudList({
    fetcher: async () => (await api.listAnnouncements()).announcements || [],
    filterFn: (f) => (row) => f === 'all' || row.status === f,
    searchFn: (kw) => (row) => [row.title, row.preview].some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  // 分组 / 用户：把「推送范围」里的 id 显示成人能看懂的名字
  useEffect(() => {
    api.listUserGroups().then((r) => setGroups(r.groups || [])).catch(() => {});
    api.listUsers().then((r) => setUsers(r.users || [])).catch(() => {});
  }, []);

  // SSE：公告发布 / 撤回 → 静默刷新列表（不闪加载遮罩）
  const { setRows } = list;
  useEffect(() => {
    const onEvt = () => {
      api.listAnnouncements().then((r) => setRows(r.announcements || [])).catch(() => {});
    };
    window.addEventListener('jai:announcement', onEvt);
    return () => window.removeEventListener('jai:announcement', onEvt);
  }, [setRows]);

  const openNew = () => { setDlgErr(''); setUserQ(''); setDlg({ form: { ...EMPTY } }); };

  const openEdit = (row) => {
    setDlgErr(''); setUserQ('');
    setDlg({
      form: {
        id: row.id, title: row.title, contentHtml: row.contentHtml, scope: row.scope,
        groupIds: row.targetIds?.groupIds || [], userIds: row.targetIds?.userIds || [],
      },
    });
  };

  const saveDlg = async () => {
    const f = dlg.form;
    setSaving(true); setDlgErr('');
    try {
      await api.saveAnnouncement({
        id: f.id || undefined, title: f.title, contentHtml: f.contentHtml,
        scope: f.scope, groupIds: f.groupIds, userIds: f.userIds,
      });
      setDlg(null);
      list.load();
    } catch (e) {
      setDlgErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const retract = async (row) => {
    const okGo = await confirm({ title: t('an_retract'), message: t('an_retract_confirm'), danger: true, confirmLabel: t('an_retract') });
    if (!okGo) return;
    try {
      await api.retractAnnouncement(row.id);
      list.load();
    } catch (e) {
      list.setError(e.message);
    }
  };

  const scopeLabel = (row) => {
    if (row.scope === 'public') return t('an_scope_public');
    if (row.scope === 'group') {
      const names = (row.targetIds?.groupIds || []).map((id) => (groups.find((g) => g.id === id) || {}).name || id);
      return `${t('an_scope_group')}：${names.join('、') || '-'}`;
    }
    const names = (row.targetIds?.userIds || []).map((id) => (users.find((u) => u.id === id) || {}).nickname || id);
    return `${t('an_scope_user')}：${names.join('、') || '-'}`;
  };

  const filteredUsers = users.filter((u) => {
    if (!userQ.trim()) return true;
    const k = userQ.trim().toLowerCase();
    return [u.nickname, u.username, u.id].some((v) => String(v || '').toLowerCase().includes(k));
  });

  const toggleIn = (key, id) => setDlg((d) => {
    const cur = d.form[key] || [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    return { ...d, form: { ...d.form, [key]: next } };
  });

  return (
    <>
      {confirmDialog}
      <CrudPage
        list={list}
        primary={(
          <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>{t('an_new')}</Button>
        )}
        filters={(
          <FilterChips
            options={STATUS_FILTERS.map((f) => ({ ...f, label: t(f.label) }))}
            value={list.filter}
            onChange={list.setFilter}
          />
        )}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton onClick={() => list.load()}><RefreshIcon /></IconButton>
          </Tooltip>
        )}
        searchPlaceholder={t('an_search_ph')}
        dialogs={(
          <Dialog open={!!dlg} onClose={saving ? undefined : () => setDlg(null)} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{dlg?.form?.id ? t('an_edit') : t('an_new')}</DialogTitle>
            <DialogContent dividers>
              {dlg && (
                <Stack spacing={2}>
                  {!!dlgErr && <Alert severity="error">{dlgErr}</Alert>}
                  <TextField
                    label={t('an_title')} size="small" fullWidth required
                    value={dlg.form.title}
                    onChange={(e) => setDlg((d) => ({ ...d, form: { ...d.form, title: e.target.value } }))}
                    inputProps={{ maxLength: 80 }}
                  />
                  <Box>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('an_content')}</Typography>
                    <RichTextEditor
                      value={dlg.form.contentHtml}
                      onChange={(html) => setDlg((d) => ({ ...d, form: { ...d.form, contentHtml: html } }))}
                    />
                  </Box>

                  <Box>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('an_target')}</Typography>
                    <RadioGroup
                      row
                      value={dlg.form.scope}
                      onChange={(e) => setDlg((d) => ({ ...d, form: { ...d.form, scope: e.target.value } }))}
                    >
                      <FormControlLabel value="public" control={<Radio size="small" />} label={t('an_scope_public')} />
                      <FormControlLabel value="group" control={<Radio size="small" />} label={t('an_scope_group')} />
                      <FormControlLabel value="user" control={<Radio size="small" />} label={t('an_scope_user')} />
                    </RadioGroup>

                    {dlg.form.scope === 'group' && (
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                        {groups.map((g) => (
                          <Chip
                            key={g.id} size="small" label={g.name}
                            color={dlg.form.groupIds.includes(g.id) ? 'primary' : 'default'}
                            variant={dlg.form.groupIds.includes(g.id) ? 'filled' : 'outlined'}
                            onClick={() => toggleIn('groupIds', g.id)}
                          />
                        ))}
                        {groups.length === 0 && <Typography variant="caption" color="text.disabled">{t('an_no_group')}</Typography>}
                      </Stack>
                    )}

                    {dlg.form.scope === 'user' && (
                      <Box sx={{ mt: 0.5 }}>
                        <TextField
                          size="small" fullWidth placeholder={t('an_user_search')}
                          value={userQ} onChange={(e) => setUserQ(e.target.value)}
                        />
                        <List dense sx={{ maxHeight: 200, overflowY: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1, mt: 0.5 }}>
                          {filteredUsers.map((u) => (
                            <ListItemButton key={u.id} onClick={() => toggleIn('userIds', u.id)}>
                              <Checkbox size="small" checked={dlg.form.userIds.includes(u.id)} sx={{ p: 0.5, mr: 1 }} />
                              <ListItemText
                                primary={u.nickname || u.username}
                                secondary={u.username}
                                primaryTypographyProps={{ fontSize: 14 }}
                              />
                            </ListItemButton>
                          ))}
                          {filteredUsers.length === 0 && (
                            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', p: 2, textAlign: 'center' }}>
                              {t('an_no_user')}
                            </Typography>
                          )}
                        </List>
                        {dlg.form.userIds.length > 0 && (
                          <Typography variant="caption" color="text.secondary">
                            {t('an_picked', { n: dlg.form.userIds.length })}
                          </Typography>
                        )}
                      </Box>
                    )}
                  </Box>
                </Stack>
              )}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button onClick={() => setDlg(null)} disabled={saving}>{t('btn_cancel')}</Button>
              <BusyButton variant="contained" busy={saving} onClick={saveDlg}>{t('an_publish')}</BusyButton>
            </DialogActions>
          </Dialog>
        )}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('an_title')}</TableCell>
              <TableCell>{t('an_target')}</TableCell>
              <TableCell>{t('an_col_preview')}</TableCell>
              <TableCell>{t('an_col_publisher')}</TableCell>
              <TableCell>{t('col_created')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {list.total === 0 && !list.loading && (
              <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {list.rows.length === 0 ? t('an_empty') : t('an_no_match')}
              </TableCell></TableRow>
            )}
            {list.pagedRows.map((row, idx) => (
              <TableRow key={row.id} hover sx={{ opacity: row.status === 'retracted' ? 0.6 : 1 }}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {row.status === 'retracted' ? (
                    <Typography component="span" sx={{ color: 'text.disabled', fontSize: 12 }}>—</Typography>
                  ) : (
                    <>
                      <Tooltip title={t('edit')}>
                        <IconButton size="small" onClick={() => openEdit(row)}><EditOutlinedIcon fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title={t('an_retract')}>
                        <IconButton size="small" color="error" onClick={() => retract(row)}><UndoOutlinedIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    </>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {list.page * list.rowsPerPage + idx + 1}
                </TableCell>
                <TableCell>
                  <Chip
                    size="small" variant="outlined"
                    label={row.status === 'retracted' ? t('an_status_retracted') : t('an_status_published')}
                    color={row.status === 'retracted' ? 'default' : 'success'}
                  />
                </TableCell>
                <TableCell sx={{ fontWeight: 600, ...CELL_ELLIPSIS, maxWidth: 260 }}>{row.title}</TableCell>
                <TableCell sx={{ ...CELL_ELLIPSIS, maxWidth: 220 }}>{scopeLabel(row)}</TableCell>
                <TableCell sx={{ color: 'text.secondary', ...CELL_ELLIPSIS, maxWidth: 280 }}>{row.preview || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.publisherName || '—'}</TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12, whiteSpace: 'nowrap' }}>
                  {fmtDateTime(row.createdAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CrudPage>
    </>
  );
}
