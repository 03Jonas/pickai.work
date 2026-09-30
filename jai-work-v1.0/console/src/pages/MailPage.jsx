/**
 * JAI-work 业务中台 · 邮件服务
 * 配置注册验证码 / 任务通知的发信邮箱（SMTP）。支持服务商预设、授权码脱敏回显、未保存直接试发。
 * 配置存 mail_settings 表，保存即生效（无需重启服务）；环境变量 JAI_SMTP_* 作为兜底（中台未配完整时生效）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress,
  MenuItem, FormControlLabel, Switch,
} from '@mui/material';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import { api } from '../api';
import { useT } from '../i18n';

/** 表单初值（mail_* 键与服务端 MAIL_KEYS 白名单一一对应） */
const EMPTY = {
  mail_enabled: '1',
  mail_host: '', mail_port: '465', mail_secure: '1',
  mail_user: '', mail_pass: '', mail_from: '', mail_from_name: 'JAI-work',
};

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

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    <Box>
      <Alert severity={statusAlert.severity} sx={{ mb: 2 }}>{statusAlert.text}</Alert>
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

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
    </Box>
  );
}
