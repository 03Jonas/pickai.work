/**
 * JAI-work 业务中台 · Skill 仓库
 * skill = markdown 提示词片段（领域知识包），供工作流 LLM 节点挂载，执行时注入模型。
 * 支持：新建（粘贴文本 / 上传 .md/.txt 文件）、编辑、启停、删除。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, Alert, CircularProgress,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField,
  IconButton, Tooltip, Switch, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import { api } from '../api';
import { useT } from '../i18n';

const EMPTY = { id: '', name: '', description: '', content: '', enabled: true };

export default function SkillsPage() {
  const t = useT();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // {id?, name...} | null
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const fileRef = useRef(null);

  const load = () => {
    api.listSkills().then((d) => setList(d.skills || [])).catch((e) => setError(e.message));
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

  if (!list) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={24} /></Box>;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setEditing({ ...EMPTY })}>
          {t('sk_new')}
        </Button>
        <Button variant="outlined" size="small" startIcon={<UploadFileRoundedIcon />} onClick={() => fileRef.current?.click()}>
          {t('sk_upload')}
        </Button>
        <input ref={fileRef} type="file" accept=".md,.markdown,.txt" hidden onChange={onFile} />
        <Box sx={{ flex: 1 }} />
        <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
          {t('sk_count', { n: list.length, on: list.filter((s) => s.enabled).length })}
        </Typography>
      </Stack>

      {list.length === 0 && (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
          <MenuBookOutlinedIcon sx={{ fontSize: 34, opacity: 0.4 }} />
          <Typography sx={{ mt: 1 }}>{t('sk_empty')}</Typography>
        </Paper>
      )}

      <Stack spacing={1.5}>
        {list.map((s) => (
          <Paper key={s.id} variant="outlined" sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 2 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{s.name}</Typography>
                {!s.enabled && <Chip size="small" label={t('sk_disabled')} />}
                <Chip size="small" variant="outlined" label={t('sk_size', { n: s.content.length })} />
              </Stack>
              {s.description && (
                <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 640 }}>{s.description}</Typography>
              )}
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.3, maxWidth: 760, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.content.replace(/\s+/g, ' ').slice(0, 120)}
              </Typography>
            </Box>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
              <Tooltip title={s.enabled ? t('sk_disable') : t('sk_enable')}>
                <Switch size="small" checked={s.enabled} onChange={() => toggle(s)} />
              </Tooltip>
              <Tooltip title={t('edit')}>
                <IconButton size="small" onClick={() => setEditing({ ...s })}><EditOutlinedIcon fontSize="small" /></IconButton>
              </Tooltip>
              <Tooltip title={t('delete')}>
                <IconButton size="small" color="error" onClick={() => setConfirmDel(s)}><DeleteOutlineIcon fontSize="small" /></IconButton>
              </Tooltip>
            </Stack>
          </Paper>
        ))}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ mt: 2 }}>
        {t('sk_hint')}
      </Typography>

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
