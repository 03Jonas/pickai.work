/**
 * JAI-work 业务中台 · 品牌管理
 * 配置中台端 / 用户端的页面标题、浏览器标签页标题、系统 logo、登录页背景图；
 * 图片 base64 上传至 server/data/uploads（经 /api/uploads 公开访问），保存后两端同步生效。
 */
import React, { useRef, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress, Divider,
} from '@mui/material';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../api';

/** 图片上传字段：label + 预览 + 上传 + 清除；value 为图片 URL（可空） */
function ImageField({ label, value, onChange }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > 2 * 1024 * 1024) {
      setError('图片不能超过 2MB，请压缩后再上传');
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('读取图片失败'));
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
        <Box sx={{
          width: 120, height: 64, borderRadius: 1.5, bgcolor: '#F4F1EA',
          border: '1px dashed #D8D2C4', display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden', flexShrink: 0,
        }}>
          {value
            ? <Box component="img" src={value} alt={label} sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            : <Typography variant="caption" color="text.secondary">未设置</Typography>}
        </Box>
        <Stack spacing={0.5}>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="outlined" startIcon={uploading ? <CircularProgress size={14} /> : <CloudUploadOutlinedIcon />}
              onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? '上传中' : '上传图片'}
            </Button>
            {value && (
              <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} onClick={() => onChange(null)}>
                清除
              </Button>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary">png / jpg / gif / webp / svg，≤ 2MB</Typography>
        </Stack>
      </Stack>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden onChange={pick} />
    </Box>
  );
}

/** 单端品牌配置区块 */
function BrandSection({ title, desc, settings, onChange, keys }) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{desc}</Typography>
      <TextField label="页面标题（界面中显示的品牌名）" size="small" fullWidth sx={{ mb: 2 }}
        value={settings[keys.title] || ''}
        onChange={(e) => onChange({ ...settings, [keys.title]: e.target.value })} />
      <TextField label="浏览器标签页标题" size="small" fullWidth sx={{ mb: 2 }}
        value={settings[keys.browserTitle] || ''}
        onChange={(e) => onChange({ ...settings, [keys.browserTitle]: e.target.value })} />
      <ImageField label="系统 Logo" value={settings[keys.logo]}
        onChange={(v) => onChange({ ...settings, [keys.logo]: v })} />
      <ImageField label="登录页背景图" value={settings[keys.loginBg]}
        onChange={(v) => onChange({ ...settings, [keys.loginBg]: v })} />
    </Paper>
  );
}

export default function BrandPage({ onSaved }) {
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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

  // 首次加载（不依赖 useEffect 依赖项，仅挂载时）
  React.useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const r = await api.saveBrand(settings);
      setSettings(r.settings || settings);
      setNotice('已保存，两端界面即刻按新配置生效');
      if (onSaved) onSaved(r.settings || settings);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;
  }

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      <Stack direction="row" alignItems="center" justifyContent="flex-end" sx={{ mb: 2 }}>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? <CircularProgress size={18} color="inherit" /> : '保存全部配置'}
        </Button>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <BrandSection
        title="中台端（业务管理后台）"
        desc="作用于中台登录页、侧栏品牌区与浏览器标签页"
        settings={settings} onChange={setSettings}
        keys={{ title: 'console_page_title', browserTitle: 'console_browser_title', logo: 'console_logo', loginBg: 'console_login_bg' }}
      />
      <Divider sx={{ display: 'none' }} />
      <BrandSection
        title="用户端（做应用入口）"
        desc="作用于用户端顶栏品牌区、登录弹窗与浏览器标签页"
        settings={settings} onChange={setSettings}
        keys={{ title: 'app_page_title', browserTitle: 'app_browser_title', logo: 'app_logo', loginBg: 'app_login_bg' }}
      />
    </Box>
  );
}
