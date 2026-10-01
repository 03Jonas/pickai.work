import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Stack, Card, CardContent, Chip, Alert, CircularProgress, Button, TextField, Divider,
} from '@mui/material';
import TuneIcon from '@mui/icons-material/Tune';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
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

      {/* 2026-10-02：原「行业模板」体系已废弃 —— 具体场景改由「工作流」承载（见 06 任务表） */}
      <Alert severity="info" icon={<InfoOutlinedIcon />} sx={{ mb: 2 }}>
        {t('ind_deprecated')}
      </Alert>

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
