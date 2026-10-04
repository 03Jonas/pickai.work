/**
 * JAI-work 业务中台 · 公告管理
 *
 * 中台发布公告 → 用户端「消息中心」接收。能力：
 *   - 富文本内容（RichTextEditor；服务端白名单清理后落库）
 *   - 定向推送：全体 / 按分组（多选）/ 按指定人（多选）
 *   - 撤回：撤回后用户端立即不可见（`status=retracted`，记录保留可审计）
 *   - SSE：发布/撤回实时推给目标用户（用户端消息红点即时更新）
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Stack, Typography, Button, Paper, Chip, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, CircularProgress, RadioGroup, Radio, FormControlLabel, Tooltip, IconButton,
  List, ListItemButton, ListItemText, Checkbox, Divider,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import PageToolbar from '@shared/components/PageToolbar';
import ErrorAlert from '@shared/components/ErrorAlert';
import RichTextEditor from '../components/RichTextEditor';
import { useConfirm } from '@shared/components/ConfirmDialog';

const EMPTY = { id: null, title: '', contentHtml: '', scope: 'public', groupIds: [], userIds: [] };

export default function AnnouncementsPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [dlg, setDlg] = useState(null); // { open, form }
  const [groups, setGroups] = useState([]);
  const [users, setUsers] = useState([]);
  const [userQ, setUserQ] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await api.listAnnouncements();
      setRows(r.announcements || []);
      setErr('');
    } catch (e) {
      if (!silent) setErr(e.message);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    api.listUserGroups().then((r) => setGroups(r.groups || [])).catch(() => {});
    api.listUsers().then((r) => setUsers(r.users || [])).catch(() => {});
    const onEvt = () => load(true);
    window.addEventListener('jai:announcement', onEvt);
    return () => window.removeEventListener('jai:announcement', onEvt);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openNew = () => setDlg({ open: true, form: { ...EMPTY } });
  const openEdit = (row) => setDlg({
    open: true,
    form: {
      id: row.id, title: row.title, contentHtml: row.contentHtml, scope: row.scope,
      groupIds: row.targetIds?.groupIds || [], userIds: row.targetIds?.userIds || [],
    },
  });

  const saveDlg = async () => {
    const f = dlg.form;
    setSaving(true); setErr('');
    try {
      await api.saveAnnouncement({
        id: f.id || undefined, title: f.title, contentHtml: f.contentHtml,
        scope: f.scope, groupIds: f.groupIds, userIds: f.userIds,
      });
      setDlg(null);
      load(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const retract = async (row) => {
    const okGo = await confirm({ title: t('an_retract'), message: t('an_retract_confirm'), danger: true, confirmLabel: t('an_retract') });
    if (!okGo) return;
    try {
      await api.retractAnnouncement(row.id);
      load(true);
    } catch (e) {
      setErr(e.message);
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
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={(
          <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>{t('an_new')}</Button>
        )}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton onClick={() => load()}><RefreshIcon /></IconButton>
          </Tooltip>
        )}
      />

      {!!err && <ErrorAlert error={err} />}

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 0.5 }}>
        {loading ? (
          <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={24} /></Stack>
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.disabled" sx={{ textAlign: 'center', py: 6 }}>{t('an_empty')}</Typography>
        ) : rows.map((row) => (
          <Paper key={row.id} variant="outlined" sx={{ p: 2, mb: 1.5, opacity: row.status === 'retracted' ? 0.6 : 1 }}>
            <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
              <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{row.title}</Typography>
              <Chip
                size="small"
                label={row.status === 'retracted' ? t('an_status_retracted') : t('an_status_published')}
                color={row.status === 'retracted' ? 'default' : 'success'}
                variant={row.status === 'retracted' ? 'outlined' : 'filled'}
                sx={{ height: 20, fontSize: 11 }}
              />
              <Chip size="small" variant="outlined" label={scopeLabel(row)} sx={{ height: 20, fontSize: 11 }} />
              <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>
                {row.publisherName || '-'} · {fmtDateTime(row.createdAt)}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{row.preview}</Typography>
            {row.status !== 'retracted' && (
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => openEdit(row)}>{t('edit')}</Button>
                <Button size="small" color="error" startIcon={<UndoOutlinedIcon />} onClick={() => retract(row)}>{t('an_retract')}</Button>
              </Stack>
            )}
          </Paper>
        ))}
      </Box>

      {/* 发布 / 编辑弹窗 */}
      <Dialog open={!!dlg} onClose={saving ? undefined : () => setDlg(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{dlg?.form?.id ? t('an_edit') : t('an_new')}</DialogTitle>
        <DialogContent dividers>
          {dlg && (
            <Stack spacing={2}>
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
          <Button variant="contained" onClick={saveDlg} disabled={saving}>{t('an_publish')}</Button>
        </DialogActions>
      </Dialog>

      {confirmDialog}
    </Box>
  );
}
