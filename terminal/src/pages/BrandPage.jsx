/**
 * 终端管理平台 · 默认品牌（母品牌）
 *
 * **UI 与字段与 v1.0 中台「品牌管理」完全一致**：两个端各一区块（中台端 / 用户端）+「协议与政策」区块，
 * 每区**独立保存**（只提交本区字段，不影响另一区未保存的修改）；图片走「上传 → 预览 → 清除 / 恢复默认」，
 * 未上传时呈现内置默认图（`/api/uploads/xxx` → term-server/assets 回退）。
 *
 * 语义差异（终端特有，仅此一条）：这里的值是**母品牌**——新建实例时作为初始值写入该实例；
 * 此后各实例自行管理，此处修改**不再同步**（设计说明 §4 策略 A「只做默认」）。
 */
import React, { useRef, useState } from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress, Slider,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BookmarkAddedOutlinedIcon from '@mui/icons-material/BookmarkAddedOutlined';
import { useConfirm } from '@shared/components/ConfirmDialog';
import { api } from '../api';
import { useT } from '../i18n';

/** 登录页底部版权/备案号默认值（与两端 LoginPage 的兜底文案保持一致） */
export const DEF_COPYRIGHT = '© 2026-现在 JAI-work.com 版权所有';
export const DEF_ICP = '粤ICP备20260930123456号';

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
            <Button
              size="small" variant="outlined"
              startIcon={uploading ? <CircularProgress size={14} /> : <CloudUploadOutlinedIcon />}
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
            >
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
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={pick} />
    </Box>
  );
}

/**
 * 背景透明度取值（%）：已保存且合法 → 钳到 0-100；否则默认 50。
 * 与用户端 App.jsx 的解析规则保持一致（存字符串，双端各自钳位兜底）。
 */
function bgOpacity(settings, key) {
  const raw = settings[key];
  if (raw == null || raw === '') return 50;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** 单端品牌配置区块：独立保存（只提交本端 keys 内的配置，不影响另一端未保存的修改） */
function BrandSection({ title, desc, settings, onChange, keys, defaults = {}, onSaved }) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 展示值 = 已保存配置 || 内置默认（页面直接呈现当前生效的标题/Slogan/Logo/背景）
  const val = (k, d) => settings[k] || d || '';

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      // 所见即所得：文本类字段未设置时把页面展示的默认值一并入库；
      // 图片/滑杆字段保持原样（保留「清除 / 恢复默认」语义）
      const imgKeys = [keys.logo, keys.loginBg, keys.defaultBg, keys.defaultBgOpacity];
      const subset = {};
      Object.entries(keys).forEach(([short, k]) => {
        if (!imgKeys.includes(k) && settings[k] == null && defaults[short]) {
          subset[k] = defaults[short];
        } else {
          subset[k] = settings[k] ?? null;
        }
      });
      const r = await api.saveBrand(subset);
      setNotice(t('brand_saved'));
      if (onSaved) onSaved(r.brand || null);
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

      <TextField label={t('brand_f_page_title')} fullWidth sx={{ mb: 2 }}
        value={val(keys.title, defaults.title)}
        onChange={(e) => onChange({ ...settings, [keys.title]: e.target.value })} />
      <TextField label={t('brand_f_browser_title')} fullWidth sx={{ mb: 2 }}
        value={val(keys.browserTitle, defaults.browserTitle)}
        onChange={(e) => onChange({ ...settings, [keys.browserTitle]: e.target.value })} />
      {keys.slogan && (
        <TextField label={t('brand_f_slogan')} fullWidth sx={{ mb: 2 }}
          value={val(keys.slogan, defaults.slogan)}
          onChange={(e) => onChange({ ...settings, [keys.slogan]: e.target.value })} />
      )}
      {keys.copyright && (
        <TextField label={t('brand_f_copyright')} fullWidth sx={{ mb: 2 }}
          value={val(keys.copyright, defaults.copyright)}
          onChange={(e) => onChange({ ...settings, [keys.copyright]: e.target.value })} />
      )}
      {keys.icp && (
        <TextField label={t('brand_f_icp')} fullWidth sx={{ mb: 2 }}
          value={val(keys.icp, defaults.icp)}
          onChange={(e) => onChange({ ...settings, [keys.icp]: e.target.value })} />
      )}
      <ImageField label={t('brand_f_logo')} value={val(keys.logo, defaults.logo)} usingDefault={!settings[keys.logo]}
        onChange={(v) => onChange({ ...settings, [keys.logo]: v })} />
      <ImageField label={t('brand_f_login_bg')} value={val(keys.loginBg, defaults.loginBg)} usingDefault={!settings[keys.loginBg]}
        onChange={(v) => onChange({ ...settings, [keys.loginBg]: v })} />
      {keys.defaultBg && (
        <ImageField label={t('brand_f_default_bg')} value={settings[keys.defaultBg] || ''}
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
      {error && <ErrorAlert error={error} onClose={() => setError('')} />}

      <TextField label={t('brand_f_ua')} fullWidth multiline minRows={5} maxRows={14} sx={{ mb: 2 }}
        placeholder={t('brand_legal_ph')}
        value={settings.user_agreement || ''}
        onChange={(e) => onChange({ ...settings, user_agreement: e.target.value })} />
      <TextField label={t('brand_f_pp')} fullWidth multiline minRows={5} maxRows={14}
        placeholder={t('brand_legal_ph')}
        value={settings.privacy_policy || ''}
        onChange={(e) => onChange({ ...settings, privacy_policy: e.target.value })} />
    </Paper>
  );
}

export default function BrandPage({ onSaved }) {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();
  const [settings, setSettings] = useState({});
  const [meta, setMeta] = useState(null);          // { frozen, frozenAt }：默认配置来源
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [freezing, setFreezing] = useState(false);

  const load = async () => {
    const d = await api.brand();
    setSettings(d.brand || {});
    setMeta(d.meta || null);
    return d;
  };

  React.useEffect(() => {
    load().catch((err) => setError(err.message)).finally(() => setLoading(false));
  }, []);

  // 保存成功后把服务端回传的**全量品牌**交给外壳（App）——侧栏品牌区、浏览器标题、登录页即刻生效。
  // ⚠️ 这里**不回写本地 settings**：本页三个区块共用一份草稿，回写会覆盖另一区块尚未保存的编辑。
  const handleSaved = (next) => { if (next) onSaved?.(next); };

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 4000); };

  /** 设为默认：把当前生效的整套品牌全量固化为默认配置 */
  const freeze = async () => {
    const yes = await confirm({ title: t('brand_default_freeze'), message: t('brand_default_freeze_msg'), danger: false });
    if (!yes) return;
    setFreezing(true); setError('');
    try {
      const r = await api.freezeBrandDefault();
      setMeta({ frozen: true, frozenAt: r.savedAt });
      flash(t('brand_default_frozen_ok', { n: r.count }));
    } catch (err) { setError(err.message || String(err)); } finally { setFreezing(false); }
  };

  /** 清除固化 → 回到代码里的出厂默认 */
  const clearFrozen = async () => {
    const yes = await confirm({ title: t('brand_default_clear'), message: t('brand_default_clear_msg'), danger: true });
    if (!yes) return;
    setFreezing(true); setError('');
    try {
      await api.clearBrandDefault();
      const d = await load();
      onSaved?.(d.brand || {});   // 出厂默认可能与该套不同 → 立即反映到外壳
      flash(t('brand_default_cleared'));
    } catch (err) { setError(err.message || String(err)); } finally { setFreezing(false); }
  };

  if (loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {error && <ErrorAlert error={error} onClose={() => setError('')} />}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}
      <Alert severity="info" sx={{ mb: 2 }}>{t('brand_hint')}</Alert>

      {/* 默认配置（母品牌）：新建实例的初始品牌来自这里 */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 240 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{t('brand_default_title')}</Typography>
          <Typography variant="caption" color="text.secondary">
            {meta && meta.frozen
              ? t('brand_default_frozen_state', { date: meta.frozenAt ? new Date(meta.frozenAt).toLocaleString() : '—', n: meta.frozenCount || 0 })
              : t('brand_default_factory_state')}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          <Button variant="contained" size="small" startIcon={<BookmarkAddedOutlinedIcon />}
            disabled={freezing} onClick={freeze}>
            {t('brand_default_freeze')}
          </Button>
          {meta && meta.frozen && (
            <Button size="small" color="warning" disabled={freezing} onClick={clearFrozen}>
              {t('brand_default_clear')}
            </Button>
          )}
        </Stack>
      </Paper>

      {/* 终端平台自身（置顶：这是本平台的门面；与业务实例无关，不下发） */}
      <BrandSection
        title={t('brand_terminal_title')}
        desc={t('brand_terminal_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'terminal_page_title', browserTitle: 'terminal_browser_title', slogan: 'terminal_slogan', copyright: 'terminal_copyright', icp: 'terminal_icp', logo: 'terminal_logo', loginBg: 'terminal_login_bg' }}
        defaults={{ title: 'JAI·work 终端管理平台', browserTitle: 'JAI·work 终端管理平台', slogan: t('brand_def_slogan_term'), copyright: DEF_COPYRIGHT, icp: DEF_ICP, logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
        onSaved={handleSaved}
      />
      <BrandSection
        title={t('brand_console_title')}
        desc={t('brand_console_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'console_page_title', browserTitle: 'console_browser_title', slogan: 'console_slogan', copyright: 'footer_copyright', icp: 'footer_icp', logo: 'console_logo', loginBg: 'console_login_bg' }}
        defaults={{ title: '业务中台', browserTitle: 'JAI·work 业务中台', slogan: 'JAI·work 业务中台', copyright: DEF_COPYRIGHT, icp: DEF_ICP, logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
        onSaved={handleSaved}
      />
      <BrandSection
        title={t('brand_app_title')}
        desc={t('brand_app_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'app_page_title', browserTitle: 'app_browser_title', slogan: 'app_slogan', logo: 'app_logo', loginBg: 'app_login_bg', defaultBg: 'app_default_bg', defaultBgOpacity: 'app_default_bg_opacity' }}
        defaults={{ title: 'JAI · work', browserTitle: 'JAI · work', slogan: t('brand_def_slogan_app'), logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-02-orange.jpg' }}
        onSaved={handleSaved}
      />
      <LegalSection settings={settings} onChange={setSettings} onSaved={handleSaved} />

      {/* ⚠️ useConfirm 的弹窗必须渲染进 JSX，否则确认永远挂起 */}
      {confirmDialog}
    </Box>
  );
}
