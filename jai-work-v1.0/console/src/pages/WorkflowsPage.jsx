/**
 * JAI-work 业务中台 · 工作流
 * 五类产品（官网/信息站/表单站/预约站/工具站）共用一条固定构建管线，
 * 本页按类型配置「生成方式 / 修复上限 / 模板兜底 / 试跑检查项」，保存即对下一次构建生效
 * （进行中的任务用开始时的快照，不受影响）。流程顺序固定不可编排，配置非法值由服务端回退默认。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Button, Alert, Stack, CircularProgress,
  FormControlLabel, Switch, Checkbox, Slider, MenuItem, TextField,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

const CHECK_ITEMS = ['content', 'placeholder', 'assets', 'siteName'];
const TYPE_LABEL_KEYS = {
  site: 'wf_type_site', content: 'wf_type_content', form: 'wf_type_form',
  booking: 'wf_type_booking', tool: 'wf_type_tool',
};

/** 单类型配置区块：独立保存（只提交本类型，互不影响） */
function WorkflowSection({ wf, onChange, onSaved }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const r = await api.saveWorkflow(wf.type, wf.config);
      setNotice(t('wf_saved'));
      onSaved?.(r.type, r.config, r.updatedAt);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const cfg = wf.config || {};
  const patch = (p) => onChange(wf.type, { ...cfg, ...p });

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t(TYPE_LABEL_KEYS[wf.type])}</Typography>
          <Typography variant="caption" color="text.secondary">
            {wf.updatedAt ? `${t('wf_updated')}: ${wf.updatedAt.slice(0, 16).replace('T', ' ')}` : t('wf_never_saved')}
          </Typography>
        </Box>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? <CircularProgress size={18} color="inherit" /> : t('wf_save')}
        </Button>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      {/* 生成方式 */}
      <TextField select size="small" fullWidth sx={{ mb: 1 }} label={t('wf_generator')}
        value={cfg.generator || 'template'}
        onChange={(e) => patch({ generator: e.target.value })}>
        <MenuItem value="auto">{t('wf_gen_auto')}</MenuItem>
        <MenuItem value="template">{t('wf_gen_template')}</MenuItem>
      </TextField>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>{t('wf_gen_hint')}</Typography>

      {/* 修复上限 */}
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('wf_max_attempts')}</Typography>
      <Stack direction="row" spacing={2} alignItems="center">
        <Slider size="small" min={1} max={5} step={1} marks sx={{ flex: 1, mr: 2 }}
          value={cfg.maxFixAttempts || 3}
          onChange={(_, v) => patch({ maxFixAttempts: v })} />
        <Typography variant="body2" color="text.secondary" sx={{ width: 56, textAlign: 'right', flexShrink: 0 }}>
          {cfg.maxFixAttempts || 3}
        </Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>{t('wf_max_hint')}</Typography>

      {/* 兜底开关 */}
      <FormControlLabel sx={{ display: 'flex', mb: 0.5 }} label={t('wf_fallback')} control={
        <Switch checked={cfg.fallback !== false} onChange={(e) => patch({ fallback: e.target.checked })} />
      } />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>{t('wf_fallback_hint')}</Typography>

      {/* 试跑检查项 */}
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{t('wf_checks')}</Typography>
      <Stack direction="row" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
        {CHECK_ITEMS.map((k) => (
          <FormControlLabel key={k} sx={{ width: '50%', m: 0 }} label={t(`wf_check_${k}`)} control={
            <Checkbox size="small" checked={cfg.checks ? cfg.checks[k] !== false : true}
              onChange={(e) => patch({ checks: { ...(cfg.checks || {}), [k]: e.target.checked } })} />
          } />
        ))}
      </Stack>
    </Paper>
  );
}

export default function WorkflowsPage() {
  const [items, setItems] = useState([]); // [{type, config, updatedAt}]
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const d = await api.listWorkflows();
      setItems(d.workflows || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  if (loading) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;

  return (
    <Box sx={{ height: '100%', overflowY: 'auto', maxWidth: 760 }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {items.map((wf) => (
        <WorkflowSection key={wf.type} wf={wf}
          onChange={(type, config) => setItems((prev) => prev.map((w) => (w.type === type ? { ...w, config } : w)))}
          onSaved={(type, config, updatedAt) => setItems((prev) => prev.map((w) => (w.type === type ? { ...w, config, updatedAt } : w)))}
        />
      ))}
    </Box>
  );
}
