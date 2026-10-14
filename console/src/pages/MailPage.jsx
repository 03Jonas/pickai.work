/**
 * JAI-work 业务中台 · 邮件服务
 * 配置注册验证码 / 任务通知的发信邮箱（SMTP）。支持服务商预设、授权码脱敏回显、未保存直接试发。
 * 配置存 mail_settings 表，保存即生效（无需重启服务）；环境变量 JAI_SMTP_* 作为兜底（中台未配完整时生效）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress,
  MenuItem, FormControlLabel, Switch, Chip, Radio,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import { api } from '../api';
import FormDialog from '../components/FormDialog';
import { useT } from '../i18n';
import { useConfirm } from '@shared/components/ConfirmDialog';

/** 表单初值（mail_* 键与服务端 MAIL_KEYS 白名单一一对应） */
const EMPTY = {
  mail_enabled: '1',
  mail_host: '', mail_port: '465', mail_secure: '1',
  mail_user: '', mail_pass: '', mail_from: '', mail_from_name: 'JAI-work',
  mail_site_url: '', mail_banner_url: '', mail_logo_mode: 'brand', mail_logo_url: '',
};

/** 品牌样式上传限制（邮件客户端对大图/罕见格式兼容差，收紧门槛） */
const BANNER_MAX = 300 * 1024;   // Banner ≤300KB
const LOGO_MAX = 200 * 1024;     // Logo ≤200KB
const pickImage = (file, maxKb, onOk, onErr) => {
  if (!file) return;
  if (!/image\/(png|jpe?g)/i.test(file.type)) { onErr('仅支持 PNG / JPG 格式'); return; }
  if (file.size > maxKb * 1024) { onErr(`图片不能超过 ${maxKb}KB，请压缩后再上传`); return; }
  const reader = new FileReader();
  reader.onload = () => onOk(String(reader.result || ''));
  reader.onerror = () => onErr('读取文件失败');
  reader.readAsDataURL(file);
};

/** 邮件模板（2026-10-02 由「模板库」页迁来）：验证码 / 任务完成 / 任务失败三封的发信主题与正文 */
const MT_NAME = { verify_code: 'mt_vc_name', task_done: 'mt_td_name', task_failed: 'mt_tf_name' };
const MT_DESC = { verify_code: 'mt_vc_desc', task_done: 'mt_td_desc', task_failed: 'mt_tf_desc' };

export default function MailPage() {
  const t = useT();
  const [form, setForm] = useState(null);
  const [presets, setPresets] = useState([]);
  const [preset, setPreset] = useState('custom');
  const [meta, setMeta] = useState({ source: null, configured: false, envHost: null });
  const [passSet, setPassSet] = useState(false);   // 库里已有授权码（页面不回显）
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sysMsg, setSysMsg] = useState('');
  // 测试发信
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState(null);    // { severity, text }
  // 邮件模板（发信主题与正文，多语言 zh/en；2026-10-02 由「模板库」页迁来，2026-10-11 支持双语）
  const [mailTemplates, setMailTemplates] = useState([]);
  const [mailLangs, setMailLangs] = useState(['zh', 'en']);
  const [langLabels, setLangLabels] = useState({ zh: '中文', en: 'English' });
  const [defaultLang, setDefaultLang] = useState('zh');   // 默认发送语言（存 mail_settings.mail_lang）
  const [langMsg, setLangMsg] = useState(null);           // { severity, text }
  const [mailEdit, setMailEdit] = useState(null);         // {key, lang, subject, body}
  const [mailError, setMailError] = useState('');
  const [mailSaving, setMailSaving] = useState(false);
  // 邮件品牌样式（Banner/Logo/站点地址；存 mail_settings，保存即对下一次发信生效）
  const [styleSaving, setStyleSaving] = useState(false);
  const [styleMsg, setStyleMsg] = useState(null);   // { severity, text }

  /** 上传样式图（复用品牌图片上传接口 → /api/uploads/xxx 公开 URL） */
  const uploadStyleImage = async (dataUrl, key) => {
    try {
      const r = await api.uploadBrandImage(dataUrl);
      if (!r.ok) { setStyleMsg({ severity: 'error', text: r.error || t('mail_style_upload_fail') }); return; }
      set(`mail_${key}`, r.url);
    } catch (e) {
      setStyleMsg({ severity: 'error', text: e.message });
    }
  };

  /** 保存品牌样式（同走 /admin/mail 白名单保存） */
  const saveBrandStyle = async () => {
    setStyleSaving(true);
    setStyleMsg(null);
    try {
      await api.saveMail(form);
      setStyleMsg({ severity: 'success', text: t('mail_style_saved') });
    } catch (e) {
      setStyleMsg({ severity: 'error', text: e.message });
    } finally {
      setStyleSaving(false);
    }
  };

  const applyTemplates = (d) => {
    setMailTemplates(d.templates || []);
    if (Array.isArray(d.langs) && d.langs.length) setMailLangs(d.langs);
    if (d.langLabels) setLangLabels(d.langLabels);
    if (d.defaultLang) setDefaultLang(d.defaultLang);
  };

  const loadMailTemplates = () => {
    api.listMailTemplates().then(applyTemplates).catch(() => {});
  };

  const langLabel = (lg) => langLabels[lg] || lg;

  /** 打开模板编辑：默认定位到「默认发送语言」版本 */
  const openMailEdit = (tpl, lang) => {
    const lg = lang || defaultLang || mailLangs[0] || 'zh';
    const v = (tpl.variants && tpl.variants[lg]) || {};
    setMailError('');
    setMailEdit({ key: tpl.key, lang: lg, subject: v.subject || '', body: v.body || '' });
  };

  /** 编辑弹窗内切换语言：载入该语言版本的当前内容 */
  const switchMailEditLang = (lg) => {
    setMailEdit((s) => {
      if (!s) return s;
      const tpl = mailTemplates.find((x) => x.key === s.key);
      const v = (tpl && tpl.variants && tpl.variants[lg]) || {};
      return { ...s, lang: lg, subject: v.subject || '', body: v.body || '' };
    });
  };

  const saveMailTemplate = async () => {
    if (!mailEdit) return;
    setMailSaving(true);
    setMailError('');
    try {
      const r = await api.saveMailTemplate(mailEdit.key, { lang: mailEdit.lang, subject: mailEdit.subject, body: mailEdit.body });
      if (!r.ok) { setMailError(r.error || t('mt_save_fail')); return; }
      applyTemplates(r);
      setMailEdit(null);
    } catch (err) {
      setMailError(err.message);
    } finally {
      setMailSaving(false);
    }
  };

  /** 默认发送语言：即时保存（仅写 mail_settings.mail_lang） */
  const saveDefaultLang = async (lg) => {
    setDefaultLang(lg);
    setLangMsg(null);
    try {
      await api.saveMail({ mail_lang: lg });
      setLangMsg({ severity: 'success', text: t('mt_lang_saved') });
    } catch (e) {
      setLangMsg({ severity: 'error', text: e.message });
    }
  };

  const [confirmDialog, confirm] = useConfirm();

  const resetMailTemplate = async (key) => {
    if (!(await confirm({ message: t('mt_reset_confirm'), danger: true }))) return;
    try {
      const r = await api.resetMailTemplate(key);
      applyTemplates(r);
    } catch (err) {
      setError(err.message);
    }
  };

  const load = async () => {
    setError('');
    try {
      const d = await api.mail();
      const s = d.settings || {};
      setForm({ ...EMPTY, ...s, mail_pass: '' });     // 授权码不复显：留空 = 不改
      setPresets(d.presets || []);
      setMeta({ source: d.source || null, configured: !!d.configured, envHost: d.envHost || null });
      setPassSet(!!s.mail_passSet);
    } catch (e) {
      setError(e.message);
      setForm({ ...EMPTY });
    }
  };

  useEffect(() => { load(); loadMailTemplates(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!form) {
    return <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={22} /></Box>;
  }

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // 选预设：自动填服务器地址 / 端口 / 加密方式（账号与授权码仍由管理员填）
  const pickPreset = (key) => {
    setPreset(key);
    const p = presets.find((x) => x.key === key);
    if (!p) return;
    setForm((f) => ({
      ...f,
      mail_host: p.host || '',
      mail_port: String(p.port || 465),
      mail_secure: p.secure || '1',
    }));
    setSysMsg(p.hint || '');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = { ...form };
      if (!String(payload.mail_pass || '').trim()) delete payload.mail_pass; // 留空 = 保留原授权码
      const d = await api.saveMail(payload);
      const s = d.settings || {};
      setForm({ ...EMPTY, ...s, mail_pass: '' });
      setMeta({ source: d.source || null, configured: !!d.configured, envHost: d.envHost || null });
      setPassSet(!!s.mail_passSet);
      setNotice(t('mail_saved'));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  // 测试发信：直接用页面上当前填的值试发（密码留空时用已保存的授权码），不必先保存
  const sendTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const payload = { ...form };
      if (!String(payload.mail_pass || '').trim()) delete payload.mail_pass;
      const r = await api.testMail(testTo.trim(), payload);
      setTestMsg({ severity: 'success', text: r.message || t('mail_test_ok') });
    } catch (e) {
      setTestMsg({ severity: 'error', text: e.message });
    } finally {
      setTesting(false);
    }
  };

  const statusAlert = (() => {
    if (meta.configured && meta.source === 'db') return { severity: 'success', text: t('mail_status_db') };
    if (meta.configured && meta.source === 'env') return { severity: 'info', text: t('mail_status_env', { host: meta.envHost || '-' }) };
    return { severity: 'warning', text: t('mail_status_off') };
  })();

  return (
    // 根节点内部滚动（与 StatsPage 同款）：主区 overflow:hidden 整页不滚，内容超屏必须由页面自己滚
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      <Alert severity={statusAlert.severity} sx={{ mb: 2 }}>{statusAlert.text}</Alert>
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <ErrorAlert error={error} onClose={() => setError('')} />}

      <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2 }}>
          <Box>
            <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_sec_smtp')}</Typography>
            <Typography variant="body2" color="text.secondary">{t('mail_sec_smtp_desc')}</Typography>
          </Box>
          <Button variant="contained" onClick={save} disabled={saving}>
            {saving ? <CircularProgress size={18} color="inherit" /> : t('mail_save')}
          </Button>
        </Stack>

        <TextField select size="small" fullWidth sx={{ mb: 2 }} label={t('mail_f_preset')} value={preset}
          onChange={(e) => pickPreset(e.target.value)}>
          {presets.map((p) => <MenuItem key={p.key} value={p.key}>{p.name}</MenuItem>)}
        </TextField>
        {sysMsg && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2, mt: -1 }}>
            {sysMsg}
          </Typography>
        )}

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField size="small" label={t('mail_f_host')} required value={form.mail_host}
            onChange={(e) => set('mail_host', e.target.value)}
            placeholder="smtp.qq.com" name="mail_host" autoComplete="off" sx={{ flex: 2 }} />
          <TextField size="small" label={t('mail_f_port')} required value={form.mail_port}
            onChange={(e) => set('mail_port', e.target.value.replace(/[^\d]/g, ''))}
            name="mail_port" autoComplete="off" sx={{ flex: 1 }} />
        </Stack>

        <TextField select size="small" fullWidth sx={{ mb: 2 }} label={t('mail_f_secure')} value={form.mail_secure}
          onChange={(e) => set('mail_secure', e.target.value)}>
          <MenuItem value="1">{t('mail_secure_ssl')}</MenuItem>
          <MenuItem value="0">{t('mail_secure_none')}</MenuItem>
        </TextField>

        <TextField size="small" fullWidth sx={{ mb: 2 }} label={t('mail_f_user')} required value={form.mail_user}
          onChange={(e) => set('mail_user', e.target.value)} placeholder="noreply@your-domain.com"
          name="mail_user" autoComplete="off" />

        <TextField size="small" fullWidth sx={{ mb: 0.5 }} type="password" label={t('mail_f_pass')} required={!passSet}
          value={form.mail_pass} onChange={(e) => set('mail_pass', e.target.value)}
          placeholder={passSet ? t('mail_f_pass_kept') : t('mail_f_pass_new')}
          name="mail_pass" autoComplete="new-password" />
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
          {t('mail_pass_hint')}
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 1 }}>
          <TextField size="small" label={t('mail_f_from')} value={form.mail_from}
            onChange={(e) => set('mail_from', e.target.value)} sx={{ flex: 1 }}
            name="mail_from" autoComplete="off" />
          <TextField size="small" label={t('mail_f_from_name')} value={form.mail_from_name}
            onChange={(e) => set('mail_from_name', e.target.value)} sx={{ flex: 1 }}
            name="mail_from_name" autoComplete="off" />
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {t('mail_from_hint')}
        </Typography>

        <FormControlLabel
          control={<Switch checked={form.mail_enabled !== '0'} onChange={(e) => set('mail_enabled', e.target.checked ? '1' : '0')} />}
          label={<Typography variant="body2">{t('mail_f_enabled')}</Typography>}
        />
      </Paper>

      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_sec_test')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_sec_test_desc')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start">
          <TextField size="small" label={t('mail_f_test_to')} value={testTo} sx={{ flex: 1 }}
            onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com"
            name="mail_test_to" autoComplete="off" />
          <Button variant="outlined" startIcon={testing ? <CircularProgress size={16} /> : <SendOutlinedIcon />}
            onClick={sendTest} disabled={testing || !testTo.trim()} sx={{ whiteSpace: 'nowrap', height: 40 }}>
            {t('mail_test_btn')}
          </Button>
        </Stack>
        {testMsg && <Alert severity={testMsg.severity} sx={{ mt: 2 }}>{testMsg.text}</Alert>}
      </Paper>

      {/* 邮件品牌样式（2026-10-02）：Banner + 底部 Logo + 站点地址，保存即对下一次发信生效 */}
      <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_style_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_style_desc')}</Typography>
        {styleMsg && <Alert severity={styleMsg.severity} sx={{ mb: 2 }} onClose={() => setStyleMsg(null)}>{styleMsg.text}</Alert>}

        <TextField size="small" fullWidth sx={{ mb: 2 }} label={t('mail_style_site')}
          placeholder="https://your-domain.com" value={form.mail_site_url || ''}
          onChange={(e) => set('mail_site_url', e.target.value)}
          helperText={t('mail_style_site_hint')} />

        {/* 顶部 Banner */}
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
                pickImage(e.target.files?.[0], 300, (d) => uploadStyleImage(d, 'banner_url'),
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

        {/* 底部 Logo */}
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
                    pickImage(e.target.files?.[0], 200, (d) => uploadStyleImage(d, 'logo_url'),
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

        <Button variant="contained" onClick={saveBrandStyle} disabled={styleSaving}>
          {styleSaving ? <CircularProgress size={18} color="inherit" /> : t('mail_style_save')}
        </Button>
      </Paper>

      {/* 邮件模板（多语言 zh/en）：验证码 / 任务通知的发信主题与正文，中英各一套。
          顶部「默认发送语言」决定收件人语言无法识别时用哪套；模板行按语言逐条列出主题 */}
      <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mt_section')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mt_section_desc')}</Typography>

        <Box sx={{ mb: 1 }}>
          <TextField select size="small" sx={{ minWidth: 220 }} label={t('mt_default_lang')}
            value={defaultLang} onChange={(e) => saveDefaultLang(e.target.value)}>
            {mailLangs.map((lg) => <MenuItem key={lg} value={lg}>{langLabel(lg)}</MenuItem>)}
          </TextField>
        </Box>
        {langMsg && <Alert severity={langMsg.severity} sx={{ mb: 2 }} onClose={() => setLangMsg(null)}>{langMsg.text}</Alert>}

        {mailTemplates.map((tpl, i) => (
          <Stack key={tpl.key} direction="row" alignItems="center" justifyContent="space-between" spacing={1}
            sx={{ py: 2, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontWeight: 600 }}>{t(MT_NAME[tpl.key])}</Typography>
                {tpl.customized && (
                  <Chip size="small" label={t('mt_customized')} color="warning" variant="outlined" />
                )}
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 0.5 }}>
                {t(MT_DESC[tpl.key])}
              </Typography>
              {mailLangs.map((lg) => (
                <Stack key={lg} direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 56, flexShrink: 0 }}>
                    {langLabel(lg)}
                  </Typography>
                  <Typography variant="caption" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 440 }}>
                    {tpl.variants?.[lg]?.subject || ''}
                  </Typography>
                  {tpl.variants?.[lg]?.customized && (
                    <Chip size="small" label={t('mt_customized')} color="warning" variant="outlined" sx={{ height: 18 }} />
                  )}
                </Stack>
              ))}
            </Box>
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
              {tpl.customized && (
                <Button size="small" onClick={() => resetMailTemplate(tpl.key)}>{t('mt_reset')}</Button>
              )}
              <Button size="small" variant="contained" onClick={() => openMailEdit(tpl)}>
                {t('mt_edit')}
              </Button>
            </Stack>
          </Stack>
        ))}
      </Paper>

      {/* 邮件模板编辑弹窗 */}
      <FormDialog
        open={!!mailEdit} onClose={() => setMailEdit(null)} maxWidth="sm"
        title={mailEdit ? `${t('mt_edit')}：${t(MT_NAME[mailEdit.key])}` : ''}
        busy={mailSaving} error={mailError}
        submitLabel={t('save')}
        onSubmit={saveMailTemplate}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          {/* 语言切换：中/英各一套模板，切换即载入该语言当前内容 */}
          <ToggleButtonGroup exclusive size="small" value={mailEdit?.lang}
            onChange={(_, v) => { if (v) switchMailEditLang(v); }}>
            {mailLangs.map((lg) => (
              <ToggleButton key={lg} value={lg} sx={{ px: 3, py: 0.4, fontSize: 13 }}>{langLabel(lg)}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField label={t('mt_subject')} size="small" fullWidth
            value={mailEdit?.subject || ''} onChange={(e) => setMailEdit((s) => ({ ...s, subject: e.target.value }))} />
          <TextField label={t('mt_body')} multiline minRows={9} maxRows={18} fullWidth
            value={mailEdit?.body || ''} onChange={(e) => setMailEdit((s) => ({ ...s, body: e.target.value }))}
            helperText={mailEdit ? t(`mt_ph_${mailEdit.key}`) : ''} />
        </Stack>
      </FormDialog>
      {confirmDialog}
    </Box>
  );
}
