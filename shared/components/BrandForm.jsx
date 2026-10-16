/**
 * pickai.work · 公共层 · 品牌配置区块（业务中台 / 终端平台共用）
 *
 * 上提背景（2026-10-14）：中台与终端的 `BrandPage` 各自复制了一份
 * `ImageField` / `bgOpacity` / `BrandSection` / `LegalSection`（逐字重复），
 * 差异仅「配置键名（console_* / terminal_*）」与「默认值」—— 故收进公共层，各端只传差异。
 *
 * ⚠️ **不直接依赖端内 api**：`saveBrand` 与 `uploadImage` 由调用方注入
 *    （两端方法同名但签名/路径不同：中台 `/admin/brand`、终端 `/term/brand`）。
 *
 * 用法（各端 BrandPage）：
 *   <BrandSection title={...} desc={...} settings={settings} onChange={setSettings}
 *     keys={{ title: 'terminal_page_title', ... }} defaults={{ ... }}
 *     saveBrand={api.saveBrand} uploadImage={api.uploadBrandImage} onSaved={onSaved} />
 */
import React, { useRef, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress, Slider,
} from '@mui/material';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ErrorAlert from './ErrorAlert';
import { useT } from '../i18n';

/** 登录页底部版权/备案号默认值（与各端 LoginPage 的兜底文案保持一致） */
export const DEF_COPYRIGHT = '© 2026-现在 pickai.work.com 版权所有';
export const DEF_ICP = '粤ICP备20260930123456号';

/**
 * 图片上传字段：label + 预览 + 上传 + 清除；value 为图片 URL（可空）；
 * usingDefault=true 时清除按钮显示为「恢复默认」。
 * @param {func} uploadImage (dataUrl) => Promise<{url}>（注入端内 api）
 * @param {string} accept    可接受的文件类型（默认含 svg）
 */
export function ImageField({
  label, value, onChange, usingDefault = false, uploadImage,
  accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml',
}) {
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
      const r = await uploadImage(dataUrl);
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
        <Box sx={(th) => ({
          width: 120, height: 64, borderRadius: '8px',
          bgcolor: th.palette.mode === 'dark' ? '#26231E' : '#F4F1EA',
          border: '1px dashed', borderColor: th.palette.mode === 'dark' ? '#4A443A' : '#D8D2C4',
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
      {error && <ErrorAlert error={error} sx={{ mt: 1 }} />}
      <input ref={fileRef} type="file" accept={accept} hidden onChange={pick} />
    </Box>
  );
}

/**
 * 背景透明度取值（%）：已保存且合法 → 钳到 0-100；否则默认 50。
 * 与用户端 App.jsx 的解析规则保持一致（存字符串，各端各自钳位兜底）。
 */
function bgOpacity(settings, key) {
  const raw = settings[key];
  if (raw == null || raw === '') return 50;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/**
 * 单端品牌配置区块：独立保存（只提交本端 keys 内的配置，不影响另一端未保存的修改）。
 *
 * @param {object} keys      { title, browserTitle, slogan?, copyright?, icp?, logo, loginBg, defaultBg?, defaultBgOpacity? }
 *                           值为**服务端长 key**（如 terminal_page_title）
 * @param {object} defaults  短名 → 默认展示值（title / browserTitle / slogan / copyright / icp / logo / loginBg）
 * @param {func}   saveBrand (subset) => Promise<{ settings? | brand? }>（注入端内 api）
 * @param {func}   uploadImage (dataUrl) => Promise<{url}>
 */
export function BrandSection({
  title, desc, settings, onChange, keys, defaults = {}, onSaved, saveBrand, uploadImage,
}) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 展示值 = 已保存配置 || 内置默认（页面直接呈现当前生效的标题/Slogan/Logo/背景）
  // 注意：settings 用服务端长 key（terminal_page_title），defaults 用短名（title），索引分别处理
  const val = (k, d) => settings[k] || d || '';

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      // 所见即所得：文本类字段未设置时把页面展示的默认值一并入库；
      // 图片/滑杆字段保持原样（null 入库由前端兜底，保留「清除/恢复默认」语义）
      const imgKeys = [keys.logo, keys.loginBg, keys.defaultBg, keys.defaultBgOpacity];
      const subset = {};
      Object.entries(keys).forEach(([short, k]) => {
        if (!imgKeys.includes(k) && settings[k] == null && defaults[short]) {
          subset[k] = defaults[short];
        } else {
          subset[k] = settings[k] ?? null;
        }
      });
      const r = await saveBrand(subset);
      setNotice(t('brand_saved'));
      // 两端返回字段名不同（中台 settings / 终端 brand），这里兼容取用
      if (onSaved) onSaved((r && (r.settings || r.brand)) || null);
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
      {error && <ErrorAlert error={error} onClose={() => setError('')} />}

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
      {keys.copyright && (
        <TextField label={t('brand_f_copyright')} size="small" fullWidth sx={{ mb: 2 }}
          value={val(keys.copyright, defaults.copyright)}
          onChange={(e) => onChange({ ...settings, [keys.copyright]: e.target.value })} />
      )}
      {keys.icp && (
        <TextField label={t('brand_f_icp')} size="small" fullWidth sx={{ mb: 2 }}
          value={val(keys.icp, defaults.icp)}
          onChange={(e) => onChange({ ...settings, [keys.icp]: e.target.value })} />
      )}
      <ImageField label={t('brand_f_logo')} value={val(keys.logo, defaults.logo)} usingDefault={!settings[keys.logo]}
        uploadImage={uploadImage}
        onChange={(v) => onChange({ ...settings, [keys.logo]: v })} />
      <ImageField label={t('brand_f_login_bg')} value={val(keys.loginBg, defaults.loginBg)} usingDefault={!settings[keys.loginBg]}
        uploadImage={uploadImage}
        onChange={(v) => onChange({ ...settings, [keys.loginBg]: v })} />
      {keys.defaultBg && (
        <ImageField label={t('brand_f_default_bg')} value={settings[keys.defaultBg] || ''}
          uploadImage={uploadImage}
          onChange={(v) => onChange({ ...settings, [keys.defaultBg]: v })} />
      )}
      {keys.defaultBgOpacity && (
        <Box sx={{ mt: 0.5, pr: 1 }}>
          <Stack direction="row" alignItems="center" spacing={2}>
            <Typography variant="body2" sx={{ fontWeight: 600, flexShrink: 0 }}>{t('brand_f_bg_opacity')}</Typography>
            <Slider size="small" min={0} max={100} step={5} sx={{ mx: 1 }}
              value={bgOpacity(settings, keys.defaultBgOpacity)}
              onChange={(e, v) => onChange({ ...settings, [keys.defaultBgOpacity]: String(v) })} />
            <Typography variant="body2" color="text.secondary" sx={{ width: 44, textAlign: 'right', flexShrink: 0 }}>
              {bgOpacity(settings, keys.defaultBgOpacity)}%
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary">{t('brand_f_bg_opacity_hint')}</Typography>
        </Box>
      )}
    </Paper>
  );
}

/** 协议与政策区块：用户端注册勾选的《用户协议》《个人信息保护政策》正文（多行文本，全局一份） */
export function LegalSection({ settings, onChange, onSaved, saveBrand }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await saveBrand({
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
      {error && <ErrorAlert error={error} onClose={() => setError('')} />}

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
