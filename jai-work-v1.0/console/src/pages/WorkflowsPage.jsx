/**
 * JAI-work 业务中台 · 工作流（v2）
 * - 工作模式列表：5 个模式（名称/描述/示例/图标），文案可直接编辑 → 保存后同步用户端向导卡片
 * - 点「编辑工作流」进入 WorkflowEditor（固定节点连线图 + 节点提示词/skill 配置）
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, Alert, CircularProgress,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, IconButton, Tooltip,
} from '@mui/material';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import WorkflowEditor from './WorkflowEditor';

export default function WorkflowsPage() {
  const t = useT();
  const [modes, setModes] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);   // 进入工作流编辑器的模式
  const [metaEdit, setMetaEdit] = useState(null); // 文案编辑弹窗 {mode, meta}
  const [saving, setSaving] = useState(false);

  const load = () => {
    api.listModes()
      .then((d) => setModes(d.modes || []))
      .catch((e) => setError(e.message));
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

  if (!modes) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={24} /></Box>;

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

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Stack spacing={1.5}>
        {modes.map((m) => (
          <Paper key={m.mode} variant="outlined" sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 2 }}>
            <Box sx={{ fontSize: 26, width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center',
              bgcolor: 'action.hover', borderRadius: 2, flexShrink: 0 }}>
              {m.meta.emoji}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontWeight: 700, fontSize: 15.5 }}>{m.meta.name}</Typography>
                {m.meta.overridden && <Chip size="small" color="primary" variant="outlined" label={t('wf_customized')} />}
              </Stack>
              <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 720 }}>
                {m.meta.desc}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('wf_examples')}：{m.meta.examples}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
              <Chip size="small" label={m.config.generator === 'auto' ? t('wf_gen_auto') : t('wf_gen_template')} />
              <Chip size="small" variant="outlined" label={`${t('wf_max_fix')} ${m.config.maxFixAttempts}`} />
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
              <Button size="small" variant="outlined" startIcon={<TuneOutlinedIcon />} onClick={() => setEditing(m.mode)}>
                {t('wf_edit_flow')}
              </Button>
            </Stack>
          </Paper>
        ))}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ mt: 2 }}>
        {t('wf_list_hint')}
      </Typography>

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
