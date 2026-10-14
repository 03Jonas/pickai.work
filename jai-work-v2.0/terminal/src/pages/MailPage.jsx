/**
 * 终端管理平台 · 邮件服务（V2.0 M4-07）
 *
 * 终端**自己的** SMTP 配置（与各实例的邮件设置互不影响）——用于发授权到期通知。
 * UI 与 v1.0 中台「邮件服务」逐段对齐（用户 2026-10-14 要求）：
 *   ① SMTP 配置  ② 测试发信  ③ **邮件品牌样式**（Banner + Logo + 站点地址）  ④ 到期通知模板（zh/en 两套）
 * ⚠️ 授权码不回传前端：已设置时输入框留空表示「不修改」。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, TextField, MenuItem, Button, Alert, Stack,
  CircularProgress, Chip, Radio, FormControlLabel, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import { useConfirm } from '@shared/components/ConfirmDialog';
import FormShell from '../components/FormShell';
import { api } from '../api';
import { useT } from '../i18n';

const EMPTY = {
  mail_enabled: '1', mail_host: '', mail_port: '465', mail_user: '', mail_pass: '',
  mail_from: '', mail_from_name: 'JAI·work', mail_secure: '1',
  mail_site_url: '', mail_banner_url: '', mail_logo_mode: 'brand', mail_logo_url: '',
  mail_lang: 'zh',
};

const PRESETS = [
  { key: 'qq', name: 'QQ 邮箱', host: 'smtp.qq.com', port: 465 },
  { key: 'qqex', name: '腾讯企业邮', host: 'smtp.exmail.qq.com', port: 465 },
  { key: '163', name: '163 邮箱', host: 'smtp.163.com', port: 465 },
  { key: 'aliyun', name: '阿里云邮件推送', host: 'smtpdm.aliyun.com', port: 465 },
  { key: 'gmail', name: 'Gmail', host: 'smtp.gmail.com', port: 465 },
];

/** 4 个通知模板：名称/描述走 i18n（与中台 MT_NAME/MT_DESC 同款做法） */
const MT_NAME = {
  license_expiring: 'mt_lic_expiring_name',
  license_grace: 'mt_lic_grace_name',
  license_locked: 'mt_lic_locked_name',
  license_renewed: 'mt_lic_renewed_name',
};
const MT_DESC = {
  license_expiring: 'mt_lic_expiring_desc',
  license_grace: 'mt_lic_grace_desc',
  license_locked: 'mt_lic_locked_desc',
  license_renewed: 'mt_lic_renewed_desc',
};

const LANGS = ['zh', 'en'];

/** 品牌样式上传限制（邮件客户端对大图/罕见格式兼容差，门槛与中台一致） */
const BANNER_MAX = 300;
const LOGO_MAX = 200;
const pickImage = (file, maxKb, onOk, onErr) => {
  if (!file) return;
  if (!/image\/(png|jpe?g)/i.test(file.type)) { onErr('仅支持 PNG / JPG 格式'); return; }
  if (file.size > maxKb * 1024) { onErr(`图片不能超过 ${maxKb}KB，请压缩后再上传`); return; }
  const reader = new FileReader();
  reader.onload = () => onOk(String(reader.result || ''));
  reader.onerror = () => onErr('读取文件失败');
  reader.readAsDataURL(file);
};

export default function MailPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();

  const [form, setForm] = useState(EMPTY);
  const [passSet, setPassSet] = useState(false);
  const [tpls, setTpls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [styleSaving, setStyleSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [styleMsg, setStyleMsg] = useState(null);

  // 测试发信
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState(null);

  // 模板编辑
  const [edit, setEdit] = useState(null);       // { key, lang, subject, body }
  const [tplSaving, setTplSaving] = useState(false);
  const [tplErr, setTplErr] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [m, tp] = await Promise.all([api.mail(), api.mailTemplates()]);
      setForm({ ...EMPTY, ...(m.config || {}), mail_pass: '' });
      setPassSet(!!(m.config && m.config.mail_pass_set));
      setTpls(tp.templates || []);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3000); };
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));
  const langLabel = (l) => (l === 'zh' ? '中文' : 'English');

  /** SMTP 配置保存 */
  const saveSmtp = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.saveMail(form);
      setForm({ ...EMPTY, ...(r.config || {}), mail_pass: '' });
      setPassSet(!!(r.config && r.config.mail_pass_set));
      flash(t('mail_saved'));
    } catch (err) { setError(err.message || String(err)); } finally { setBusy(false); }
  };

  /** 邮件品牌样式保存（单独一段，与中台一致） */
  const saveStyle = async () => {
    setStyleSaving(true); setStyleMsg(null); setError('');
    try {
      const r = await api.saveMail({
        mail_site_url: form.mail_site_url,
        mail_banner_url: form.mail_banner_url,
        mail_logo_mode: form.mail_logo_mode,
        mail_logo_url: form.mail_logo_url,
      });
      setForm((s) => ({ ...s, ...(r.config || {}), mail_pass: '' }));
      setStyleMsg({ severity: 'success', text: t('mail_style_saved') });
    } catch (err) {
      setStyleMsg({ severity: 'error', text: err.message || String(err) });
    } finally { setStyleSaving(false); }
  };

  /** 品牌图上传（复用终端品牌图上传接口 → 返回可公开访问的 URL） */
  const uploadStyleImage = async (dataUrl, field) => {
    try {
      const r = await api.uploadBrandImage(dataUrl);
      if (!r || !r.url) throw new Error(t('mail_style_upload_fail'));
      set(field, r.url);
      setStyleMsg({ severity: 'success', text: t('mail_style_uploaded') });
    } catch (err) {
      setStyleMsg({ severity: 'error', text: err.message || String(err) });
    }
  };

  const sendTest = async () => {
    setTesting(true); setTestMsg(null);
    try {
      const r = await api.testMail(testTo, form);
      setTestMsg({ severity: 'success', text: r.message || t('mail_test_ok') });
    } catch (err) {
      setTestMsg({ severity: 'error', text: err.message || String(err) });
    } finally { setTesting(false); }
  };

  /** 打开模板编辑：载入该 key + 当前默认语言的内容 */
  const openEdit = (tpl) => {
    const lg = LANGS.includes(form.mail_lang) ? form.mail_lang : 'zh';
    const v = (tpl.variants || {})[lg] || {};
    setTplErr('');
    setEdit({ key: tpl.key, lang: lg, subject: v.subject || '', body: v.body || '' });
  };
  /** 弹窗内切换语言：载入该语言当前内容 */
  const switchEditLang = (lg) => {
    if (!edit) return;
    const tpl = tpls.find((x) => x.key === edit.key);
    const v = (tpl && tpl.variants && tpl.variants[lg]) || {};
    setEdit((s) => ({ ...s, lang: lg, subject: v.subject || '', body: v.body || '' }));
  };

  const saveTpl = async () => {
    if (!edit) return;
    setTplSaving(true); setTplErr('');
    try {
      const r = await api.saveMailTemplate(edit);
      setTpls(r.templates || []);
      setEdit(null);
      flash(t('mail_tpl_saved'));
    } catch (err) { setTplErr(err.message || String(err)); } finally { setTplSaving(false); }
  };

  const resetTpl = async (key) => {
    const yes = await confirm({ title: t('mt_reset'), message: t('mt_reset_msg'), danger: true });
    if (!yes) return;
    try {
      const r = await api.resetMailTemplate(key);
      setTpls(r.templates || []);
      flash(t('mail_tpl_reset_ok'));
    } catch (err) { setError(err.message || String(err)); }
  };

  if (loading) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}

      {/* ① SMTP 配置 */}
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_cfg_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_cfg_hint')}</Typography>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
          <TextField select size="small" label={t('mail_enabled')} value={form.mail_enabled}
            onChange={(e) => set('mail_enabled', e.target.value)}>
            <MenuItem value="1">{t('mail_on')}</MenuItem>
            <MenuItem value="0">{t('mail_off')}</MenuItem>
          </TextField>
          <TextField select size="small" label={t('mail_preset')} value=""
            onChange={(e) => {
              const p = PRESETS.find((x) => x.key === e.target.value);
              if (p) setForm((s) => ({ ...s, mail_host: p.host, mail_port: String(p.port) }));
            }}>
            <MenuItem value="">{t('mail_preset_pick')}</MenuItem>
            {PRESETS.map((p) => <MenuItem key={p.key} value={p.key}>{p.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('mail_secure')} value={form.mail_secure}
            onChange={(e) => set('mail_secure', e.target.value)}>
            <MenuItem value="1">{t('mail_secure_on')}</MenuItem>
            <MenuItem value="0">{t('mail_secure_off')}</MenuItem>
          </TextField>
          <TextField size="small" label={t('mail_host')} value={form.mail_host}
            placeholder="smtp.qq.com" onChange={(e) => set('mail_host', e.target.value)} />
          <TextField size="small" type="number" label={t('mail_port')} value={form.mail_port}
            onChange={(e) => set('mail_port', e.target.value)} />
          <TextField size="small" label={t('mail_user')} value={form.mail_user}
            onChange={(e) => set('mail_user', e.target.value)} />
          <TextField size="small" type="password" label={t('mail_pass')} value={form.mail_pass}
            autoComplete="new-password" name="mail_pass"
            placeholder={passSet ? t('mail_pass_ph_set') : t('mail_pass_ph')}
            onChange={(e) => set('mail_pass', e.target.value)} />
          <TextField size="small" label={t('mail_from')} value={form.mail_from}
            onChange={(e) => set('mail_from', e.target.value)} />
          <TextField size="small" label={t('mail_from_name')} value={form.mail_from_name}
            onChange={(e) => set('mail_from_name', e.target.value)} />
        </Box>

        <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 2.5 }}>
          <Button variant="contained" disabled={busy} onClick={saveSmtp}>{t('btn_save')}</Button>
          <Typography variant="caption" color="text.secondary">{t('mail_cfg_save_hint')}</Typography>
        </Stack>
      </Paper>

      {/* ② 测试发信 */}
      <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_test_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_test_desc')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start">
          <TextField size="small" label={t('mail_test_to')} value={testTo} sx={{ flex: 1 }}
            onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com"
            name="mail_test_to" autoComplete="off" />
          <Button variant="outlined" startIcon={testing ? <CircularProgress size={16} /> : <SendOutlinedIcon />}
            onClick={sendTest} disabled={testing || !testTo.trim()} sx={{ whiteSpace: 'nowrap', height: 40 }}>
            {t('mail_test')}
          </Button>
        </Stack>
        {testMsg && <Alert severity={testMsg.severity} sx={{ mt: 2 }}>{testMsg.text}</Alert>}
      </Paper>

      {/* ③ 邮件品牌样式（与中台同款：站点地址 + 顶部 Banner + 底部 Logo） */}
      <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_style_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_style_desc')}</Typography>
        {styleMsg && <Alert severity={styleMsg.severity} sx={{ mb: 2 }} onClose={() => setStyleMsg(null)}>{styleMsg.text}</Alert>}

        <TextField size="small" fullWidth sx={{ mb: 2 }} label={t('mail_style_site')}
          placeholder="https://term.your-domain.com" value={form.mail_site_url || ''}
          onChange={(e) => set('mail_site_url', e.target.value)}
          helperText={t('mail_style_site_hint')} />

        <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('mail_style_banner')}</Typography>
        {form.mail_banner_url ? (
          <Box component="img" src={form.mail_banner_url} alt="banner"
            sx={{ display: 'block', width: '100%', maxWidth: 400, mb: 1, borderRadius: '8px', border: '1px solid', borderColor: 'divider' }} />
        ) : (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {t('mail_style_banner_none')}
          </Typography>
        )}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />}>
            {form.mail_banner_url ? t('mail_style_replace') : t('mail_style_upload')}
            <input type="file" accept=".png,.jpg,.jpeg" hidden
              onChange={(e) => {
                pickImage(e.target.files?.[0], BANNER_MAX, (d) => uploadStyleImage(d, 'mail_banner_url'),
                  (m) => setStyleMsg({ severity: 'error', text: m }));
                e.target.value = '';
              }} />
          </Button>
          {form.mail_banner_url && (
            <Button size="small" color="error" onClick={() => set('mail_banner_url', '')}>{t('mail_style_remove')}</Button>
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          {t('mail_style_banner_hint')}
        </Typography>

        <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('mail_style_logo')}</Typography>
        <FormControlLabel control={<Radio size="small" checked={form.mail_logo_mode !== 'custom'}
          onChange={() => set('mail_logo_mode', 'brand')} />}
          label={<Typography variant="body2">{t('mail_style_logo_brand')}</Typography>} />
        <FormControlLabel control={<Radio size="small" checked={form.mail_logo_mode === 'custom'}
          onChange={() => set('mail_logo_mode', 'custom')} />}
          label={<Typography variant="body2">{t('mail_style_logo_custom')}</Typography>} />
        {form.mail_logo_mode === 'custom' && (
          <Box sx={{ mt: 1 }}>
            {form.mail_logo_url && (
              <Box component="img" src={form.mail_logo_url} alt="logo"
                sx={{ display: 'block', height: 44, mb: 1, borderRadius: '8px', border: '1px solid', borderColor: 'divider', p: 0.5 }} />
            )}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
              <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />}>
                {form.mail_logo_url ? t('mail_style_replace') : t('mail_style_upload')}
                <input type="file" accept=".png,.jpg,.jpeg" hidden
                  onChange={(e) => {
                    pickImage(e.target.files?.[0], LOGO_MAX, (d) => uploadStyleImage(d, 'mail_logo_url'),
                      (m) => setStyleMsg({ severity: 'error', text: m }));
                    e.target.value = '';
                  }} />
              </Button>
              {form.mail_logo_url && (
                <Button size="small" color="error" onClick={() => set('mail_logo_url', '')}>{t('mail_style_remove')}</Button>
              )}
            </Stack>
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          {t('mail_style_logo_hint')}
        </Typography>

        <Button variant="contained" onClick={saveStyle} disabled={styleSaving}>
          {styleSaving ? <CircularProgress size={18} color="inherit" /> : t('mail_style_save')}
        </Button>
      </Paper>

      {/* ④ 到期通知模板（zh/en 两套；按 key 每行一组，编辑弹窗内切语言） */}
      <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mt_section')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mt_section_desc')}</Typography>

        <Box sx={{ mb: 1 }}>
          <TextField select size="small" sx={{ minWidth: 220 }} label={t('mt_default_lang')}
            value={form.mail_lang}
            onChange={(e) => { set('mail_lang', e.target.value); api.saveMail({ mail_lang: e.target.value }).catch(() => {}); }}>
            {LANGS.map((lg) => <MenuItem key={lg} value={lg}>{langLabel(lg)}</MenuItem>)}
          </TextField>
        </Box>

        {tpls.map((tpl, i) => (
          <Stack key={tpl.key} direction="row" alignItems="center" justifyContent="space-between" spacing={1}
            sx={{ py: 2, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontWeight: 600 }}>{t(MT_NAME[tpl.key])}</Typography>
                {tpl.customized && <Chip size="small" label={t('mt_customized')} color="warning" variant="outlined" />}
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 0.5 }}>
                {t(MT_DESC[tpl.key])}
              </Typography>
              {LANGS.map((lg) => (
                <Stack key={lg} direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 56, flexShrink: 0 }}>
                    {langLabel(lg)}
                  </Typography>
                  <Typography variant="caption" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 440 }}>
                    {(tpl.variants && tpl.variants[lg] && tpl.variants[lg].subject) || ''}
                  </Typography>
                  {tpl.variants && tpl.variants[lg] && tpl.variants[lg].customized && (
                    <Chip size="small" label={t('mt_customized')} color="warning" variant="outlined" sx={{ height: 18 }} />
                  )}
                </Stack>
              ))}
            </Box>
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
              {tpl.customized && (
                <Button size="small" onClick={() => resetTpl(tpl.key)}>{t('mt_reset')}</Button>
              )}
              <Button size="small" variant="contained" onClick={() => openEdit(tpl)}>{t('mt_edit')}</Button>
            </Stack>
          </Stack>
        ))}
      </Paper>

      {/* 模板编辑弹窗（与中台一致：语言切换 + 主题 + 正文 + 占位符提示） */}
      <FormShell
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit ? `${t('mt_edit')}：${t(MT_NAME[edit.key])}` : ''}
        busy={tplSaving}
        error={tplErr}
        onSubmit={saveTpl}
        submitLabel={t('btn_save')}
        maxWidth="sm"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ToggleButtonGroup exclusive size="small" value={edit ? edit.lang : 'zh'}
            onChange={(_, v) => { if (v) switchEditLang(v); }}>
            {LANGS.map((lg) => (
              <ToggleButton key={lg} value={lg} sx={{ px: 3, py: 0.4, fontSize: 13 }}>{langLabel(lg)}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField label={t('mt_subject')} size="small" fullWidth
            value={(edit && edit.subject) || ''}
            onChange={(e) => setEdit((s) => ({ ...s, subject: e.target.value }))} />
          <TextField label={t('mt_body')} multiline minRows={9} maxRows={18} fullWidth
            value={(edit && edit.body) || ''}
            onChange={(e) => setEdit((s) => ({ ...s, body: e.target.value }))}
            helperText={t('mt_ph_hint')} />
        </Stack>
      </FormShell>

      {confirmDialog}
    </Box>
  );
}
