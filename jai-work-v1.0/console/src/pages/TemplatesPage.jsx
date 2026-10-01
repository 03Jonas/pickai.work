import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Stack, Card, CardContent, Chip, Alert, CircularProgress, Button, TextField, Divider,
  MenuItem, FormControlLabel, Switch,
} from '@mui/material';
import TuneIcon from '@mui/icons-material/Tune';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import AddIcon from '@mui/icons-material/Add';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import { api } from '../api';
import MenuConfigDialog from '../components/MenuConfigDialog';
import FormDialog from '../components/FormDialog';
import { useT } from '../i18n';

const TYPE_META = {
  site: { nameKey: 'tpl_site', descKey: 'tpl_site_desc', color: 'primary' },
  content: { nameKey: 'tpl_content', descKey: 'tpl_content_desc', color: 'secondary' },
  form: { nameKey: 'tpl_form', descKey: 'tpl_form_desc', color: 'warning' },
};

const MT_NAME = { verify_code: 'mt_vc_name', task_done: 'mt_td_name', task_failed: 'mt_tf_name' };
const MT_DESC = { verify_code: 'mt_vc_desc', task_done: 'mt_td_desc', task_failed: 'mt_tf_desc' };

export default function TemplatesPage({ menuSettings, onMenuSaved }) {
  const t = useT();
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  // 邮件模板
  const [mailTemplates, setMailTemplates] = useState([]);
  const [mailEdit, setMailEdit] = useState(null);   // {key, subject, body}
  const [mailError, setMailError] = useState('');
  const [mailSaving, setMailSaving] = useState(false);
  // 行业模板（B4：向导第 2 步「你要做什么」的选项）
  const [indTpls, setIndTpls] = useState([]);
  const [indEdit, setIndEdit] = useState(null);   // {id?, mode, name, desc, enabled}
  const [indError, setIndError] = useState('');
  const [indSaving, setIndSaving] = useState(false);
  const [modes, setModes] = useState([]);

  const loadInd = () => {
    api.listIndustryTemplates()
      .then((d) => setIndTpls(d.templates || []))
      .catch(() => {});
  };

  const saveInd = async () => {
    if (!indEdit) return;
    setIndSaving(true);
    setIndError('');
    try {
      const r = await api.saveIndustryTemplate(indEdit);
      if (!r.ok) { setIndError(r.error || t('ind_save_fail')); return; }
      setIndTpls(r.templates || []);
      setIndEdit(null);
    } catch (err) {
      setIndError(err.message);
    } finally {
      setIndSaving(false);
    }
  };

  const delInd = async (row) => {
    if (!window.confirm(t('ind_del_confirm', { name: row.name }))) return;
    try {
      const r = await api.deleteIndustryTemplate(row.id);
      if (r.ok) setIndTpls(r.templates || []);
      else setError(r.error || t('ind_save_fail'));
    } catch (err) {
      setError(err.message);
    }
  };

  const loadMail = () => {
    api.listMailTemplates()
      .then((d) => setMailTemplates(d.templates || []))
      .catch(() => {});
  };

  const saveMail = async () => {
    if (!mailEdit) return;
    setMailSaving(true);
    setMailError('');
    try {
      const r = await api.saveMailTemplate(mailEdit.key, { subject: mailEdit.subject, body: mailEdit.body });
      if (!r.ok) { setMailError(r.error || t('mt_save_fail')); return; }
      setMailTemplates(r.templates || []);
      setMailEdit(null);
    } catch (err) {
      setMailError(err.message);
    } finally {
      setMailSaving(false);
    }
  };

  const resetOne = async (key) => {
    if (!window.confirm(t('mt_reset_confirm'))) return;
    try {
      const r = await api.resetMailTemplate(key);
      setMailTemplates(r.templates || []);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    api.listTemplates()
      .then((d) => setTemplates(d.templates || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    loadMail();
    loadInd();
    // 可选模式（行业模板要挂在某个模式上）：内置 5 + 中台自定义工作流
    api.listModes()
      .then((d) => setModes((d.modes || []).map((m) => m.mode)))
      .catch(() => {});
  }, []);

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {/* 页面说明在 App 顶栏副标题，此处不再重复 */}
      {/* 工具行规范：左=主操作（菜单配置入口），右=辅助 */}
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setMenuOpen(true)}>
          {t('templates_btn_menu')}
        </Button>
      </Stack>
      <MenuConfigDialog
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        settings={menuSettings}
        onSaved={onMenuSaved}
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 行业模板（B4）：用户在向导第 2 步看到的「你要做什么」选项 */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <CategoryOutlinedIcon color="primary" />
        <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('ind_section')}</Typography>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="contained" startIcon={<AddIcon />}
          onClick={() => setIndEdit({ mode: modes[0] || 'site', name: '', desc: '', enabled: 1 })}>
          {t('ind_new')}
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('ind_section_desc')}</Typography>
      <Stack spacing={1}>
        {indTpls.map((row) => (
          <Paper key={row.id} variant="outlined" sx={{ p: 1.5 }}>
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Chip size="small" variant="outlined" label={row.mode} />
              <Typography sx={{ fontWeight: 600, flexShrink: 0 }}>{row.name}</Typography>
              <Typography variant="body2" color="text.secondary"
                sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {row.desc}
              </Typography>
              {!row.enabled && <Chip size="small" label={t('ind_disabled')} />}
              <Button size="small" onClick={() => setIndEdit({ ...row })}>{t('ind_edit')}</Button>
              <Button size="small" color="error" onClick={() => delInd(row)}>{t('ind_delete')}</Button>
            </Stack>
          </Paper>
        ))}
        {!indTpls.length && (
          <Paper variant="outlined" sx={{ p: 3, textAlign: 'center', color: 'text.secondary' }}>{t('ind_empty')}</Paper>
        )}
      </Stack>
      <Divider sx={{ my: 3 }} />

      {loading && <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
      <Stack spacing={2}>
        {templates.map((tpl) => {
          const meta = TYPE_META[tpl.key] || { nameKey: null, descKey: null, color: 'default' };
          const name = meta.nameKey ? t(meta.nameKey) : tpl.key;
          const desc = meta.descKey ? t(meta.descKey) : t('tpl_fallback');
          return (
            <Card key={tpl.key} variant="outlined">
              <CardContent>
                <Stack direction="row" alignItems="center" spacing={1.5}>
                  <Chip label={name} color={meta.color} />
                  <Typography variant="body2" color="text.secondary">{desc}</Typography>
                </Stack>
                <Typography variant="body2" sx={{ mt: 1.5 }}>
                  {t('tpl_pages_n', { n: tpl.pages.length })}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 0.5 }}>
                  {tpl.pages.map((p) => (
                    <Chip key={p} size="small" variant="outlined" label={p} />
                  ))}
                </Stack>
              </CardContent>
            </Card>
          );
        })}
        {!loading && templates.length === 0 && (
          <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            {t('tpl_empty')}
          </Paper>
        )}
      </Stack>

      {/* 邮件模板（验证码 / 任务通知的发信主题与正文） */}
      <Divider sx={{ my: 3 }} />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <EmailOutlinedIcon color="primary" />
        <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('mt_section')}</Typography>
      </Stack>
      <Stack spacing={1.5}>
        {mailTemplates.map((tpl) => (
          <Paper key={tpl.key} variant="outlined" sx={{ p: 2 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Box sx={{ minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography sx={{ fontWeight: 600 }}>{t(MT_NAME[tpl.key])}</Typography>
                  {tpl.customized && (
                    <Chip size="small" label={t('mt_customized')} color="warning" variant="outlined" />
                  )}
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {t(MT_DESC[tpl.key])}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 520 }}>
                  {t('mt_subject_label')}：{tpl.subject}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                {tpl.customized && (
                  <Button size="small" onClick={() => resetOne(tpl.key)}>{t('mt_reset')}</Button>
                )}
                <Button size="small" variant="contained" onClick={() => setMailEdit({ key: tpl.key, subject: tpl.subject, body: tpl.body })}>
                  {t('mt_edit')}
                </Button>
              </Stack>
            </Stack>
          </Paper>
        ))}
      </Stack>

      {/* 行业模板编辑弹窗 */}
      <FormDialog
        open={!!indEdit} onClose={() => setIndEdit(null)} maxWidth="xs"
        title={indEdit?.id ? t('ind_edit') : t('ind_new')}
        busy={indSaving} error={indError}
        submitLabel={t('save')}
        onSubmit={saveInd}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={t('ind_mode')} size="small" fullWidth
            value={indEdit?.mode || ''} onChange={(e) => setIndEdit((s) => ({ ...s, mode: e.target.value }))}>
            {modes.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
          </TextField>
          <TextField label={t('ind_name')} size="small" fullWidth required
            value={indEdit?.name || ''} onChange={(e) => setIndEdit((s) => ({ ...s, name: e.target.value }))} />
          <TextField label={t('ind_desc')} size="small" fullWidth
            value={indEdit?.desc || ''} onChange={(e) => setIndEdit((s) => ({ ...s, desc: e.target.value }))} />
          <FormControlLabel
            control={<Switch checked={!!indEdit?.enabled}
              onChange={(e) => setIndEdit((s) => ({ ...s, enabled: e.target.checked ? 1 : 0 }))} />}
            label={t('ind_enabled')}
          />
        </Stack>
      </FormDialog>

      {/* 邮件模板编辑弹窗 */}
      <FormDialog
        open={!!mailEdit} onClose={() => setMailEdit(null)} maxWidth="sm"
        title={mailEdit ? `${t('mt_edit')}：${t(MT_NAME[mailEdit.key])}` : ''}
        busy={mailSaving} error={mailError}
        submitLabel={t('save')}
        onSubmit={saveMail}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('mt_subject')} size="small" fullWidth
            value={mailEdit?.subject || ''} onChange={(e) => setMailEdit((s) => ({ ...s, subject: e.target.value }))} />
          <TextField label={t('mt_body')} multiline minRows={9} maxRows={18} fullWidth
            value={mailEdit?.body || ''} onChange={(e) => setMailEdit((s) => ({ ...s, body: e.target.value }))}
            helperText={mailEdit ? t(`mt_ph_${mailEdit.key}`) : ''} />
        </Stack>
      </FormDialog>
    </Box>
  );
}
