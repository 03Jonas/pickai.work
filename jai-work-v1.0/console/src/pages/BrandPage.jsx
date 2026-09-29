/**
 * JAI-work 业务中台 · 品牌管理
 * 配置中台端 / 用户端的页面标题、浏览器标签页标题、系统 logo、登录页背景图；
 * 图片 base64 上传至 server/data/uploads（经 /api/uploads 公开访问），各端单独保存、即时生效。
 */
import React, { useRef, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress,
} from '@mui/material';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../api';
import { useT } from '../i18n';

/** 图片上传字段：label + 预览 + 上传 + 清除；value 为图片 URL（可空）；usingDefault=true 时清除按钮显示为「恢复默认」 */
function ImageField({ label, value, onChange, usingDefault = false }) {
  const t = useT();
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > 2 * 1024 * 1024) {
      setError(t('brand_err_2mb'));
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(t('brand_err_read')));
        reader.readAsDataURL(file);
      });
      const r = await api.uploadBrandImage(dataUrl);
      onChange(r.url);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{label}</Typography>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={(t) => ({
          width: 120, height: 64, borderRadius: 1.5,
          bgcolor: t.palette.mode === 'dark' ? '#26231E' : '#F4F1EA',
          border: '1px dashed', borderColor: t.palette.mode === 'dark' ? '#4A443A' : '#D8D2C4',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden', flexShrink: 0,
        })}>
          {value
            ? <Box component="img" src={value} alt={label} sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            : <Typography variant="caption" color="text.secondary">{t('brand_unset')}</Typography>}
        </Box>
        <Stack spacing={0.5}>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="outlined" startIcon={uploading ? <CircularProgress size={14} /> : <CloudUploadOutlinedIcon />}
              onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? t('brand_uploading') : t('brand_upload')}
            </Button>
            {value && (
              <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} onClick={() => onChange(null)}>
                {usingDefault ? t('brand_reset_default') : t('brand_clear')}
              </Button>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary">{t('brand_img_hint')}</Typography>
        </Stack>
      </Stack>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden onChange={pick} />
    </Box>
  );
}

/** 单端品牌配置区块：独立保存（只提交本端的 5 个 key，不影响另一端未保存的修改） */
function BrandSection({ title, desc, settings, onChange, keys, defaults = {}, onSaved }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 展示值 = 已保存配置 || 内置默认（页面直接呈现当前生效的标题/Slogan/Logo/背景）
  // 注意：settings 用服务端长 key（console_page_title），defaults 用短名（title），索引分别处理
  const val = (k, d) => settings[k] || d || '';

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const subset = {};
      Object.values(keys).forEach((k) => { subset[k] = settings[k] ?? null; });
      const r = await api.saveBrand(subset);
      setNotice(t('brand_saved'));
      if (onSaved) onSaved(r.settings || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{title}</Typography>
          <Typography variant="body2" color="text.secondary">{desc}</Typography>
        </Box>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? <CircularProgress size={18} color="inherit" /> : t('brand_save')}
        </Button>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <TextField label={t('brand_f_page_title')} size="small" fullWidth sx={{ mb: 2 }}
        value={val(keys.title, defaults.title)}
        onChange={(e) => onChange({ ...settings, [keys.title]: e.target.value })} />
      <TextField label={t('brand_f_browser_title')} size="small" fullWidth sx={{ mb: 2 }}
        value={val(keys.browserTitle, defaults.browserTitle)}
        onChange={(e) => onChange({ ...settings, [keys.browserTitle]: e.target.value })} />
      {keys.slogan && (
        <TextField label={t('brand_f_slogan')} size="small" fullWidth sx={{ mb: 2 }}
          value={val(keys.slogan, defaults.slogan)}
          onChange={(e) => onChange({ ...settings, [keys.slogan]: e.target.value })} />
      )}
      <ImageField label={t('brand_f_logo')} value={val(keys.logo, defaults.logo)} usingDefault={!settings[keys.logo]}
        onChange={(v) => onChange({ ...settings, [keys.logo]: v })} />
      <ImageField label={t('brand_f_login_bg')} value={val(keys.loginBg, defaults.loginBg)} usingDefault={!settings[keys.loginBg]}
        onChange={(v) => onChange({ ...settings, [keys.loginBg]: v })} />
    </Paper>
  );
}

/** 协议与政策区块：用户端注册勾选的《用户协议》《个人信息保护政策》正文（多行文本，全局一份） */
function LegalSection({ settings, onChange, onSaved }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.saveBrand({
        user_agreement: settings.user_agreement ?? null,
        privacy_policy: settings.privacy_policy ?? null,
      });
      setNotice(t('brand_saved'));
      onSaved?.(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('brand_legal_title')}</Typography>
          <Typography variant="body2" color="text.secondary">{t('brand_legal_desc')}</Typography>
        </Box>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? <CircularProgress size={18} color="inherit" /> : t('brand_save')}
        </Button>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <TextField label={t('brand_f_ua')} size="small" fullWidth multiline minRows={5} maxRows={14} sx={{ mb: 2 }}
        placeholder={t('brand_legal_ph')}
        value={settings.user_agreement || ''}
        onChange={(e) => onChange({ ...settings, user_agreement: e.target.value })} />
      <TextField label={t('brand_f_pp')} size="small" fullWidth multiline minRows={5} maxRows={14}
        placeholder={t('brand_legal_ph')}
        value={settings.privacy_policy || ''}
        onChange={(e) => onChange({ ...settings, privacy_policy: e.target.value })} />
    </Paper>
  );
}

export default function BrandPage({ onSaved }) {
  const t = useT();
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const d = await api.brand();
      setSettings(d.settings || {});
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => { load(); }, []);

  if (loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;
  }

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <BrandSection
        title={t('brand_console_title')}
        desc={t('brand_console_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'console_page_title', browserTitle: 'console_browser_title', slogan: 'console_slogan', logo: 'console_logo', loginBg: 'console_login_bg' }}
        defaults={{ title: 'JAI·work 业务中台', browserTitle: 'JAI·work 业务中台', slogan: t('brand_def_slogan_console'), logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
        onSaved={onSaved}
      />
      <BrandSection
        title={t('brand_app_title')}
        desc={t('brand_app_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'app_page_title', browserTitle: 'app_browser_title', slogan: 'app_slogan', logo: 'app_logo', loginBg: 'app_login_bg' }}
        defaults={{ title: 'JAI · work', browserTitle: 'JAI · work', slogan: t('brand_def_slogan_app'), logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-02-orange.jpg' }}
        onSaved={onSaved}
      />
      <LegalSection settings={settings} onChange={setSettings} onSaved={onSaved} />
    </Box>
  );
}
