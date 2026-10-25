/**
 * pickai.work V2.0 终端管理平台 · 品牌信息
 * 配置「终端平台自身 / 中台 / 用户端」三套品牌（标题、浏览器标签、logo、登录背景），
 * 并把当前品牌固化为「默认配置」（新建实例的初始品牌来源）。
 *
 * 表单区块（ImageField / BrandSection / LegalSection）已于 2026-10-14 上提公共层，
 * 见 shared/components/BrandForm.jsx —— 本页只声明「配置键名 keys + 默认值 defaults」。
 */
import React, { useState } from 'react';
import {
  Box, Paper, Typography, Button, Alert, Stack,
} from '@mui/material';
import { fmtDateTime } from '@shared/utils/format';
import PageLoading from '@shared/components/PageLoading';
import ErrorAlert from '@shared/components/ErrorAlert';
import BookmarkAddedOutlinedIcon from '@mui/icons-material/BookmarkAddedOutlined';
import { useConfirm } from '@shared/components/ConfirmDialog';
import { BrandSection, LegalSection, DEF_COPYRIGHT, DEF_ICP } from '@shared/components/BrandForm';
import { api } from '../api';
import { useT } from '../i18n';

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
    return <PageLoading size={26} py={6} />;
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
              ? t('brand_default_frozen_state', { date: fmtDateTime(meta.frozenAt) || '—', n: meta.frozenCount || 0 })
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
        defaults={{ title: 'pickai.work 终端管理平台', browserTitle: 'pickai.work 终端管理平台', slogan: t('brand_def_slogan_term'), copyright: DEF_COPYRIGHT, icp: DEF_ICP, logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
        saveBrand={api.saveBrand}
        uploadImage={api.uploadBrandImage}
        onSaved={handleSaved}
      />
      <BrandSection
        title={t('brand_console_title')}
        desc={t('brand_console_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'console_page_title', browserTitle: 'console_browser_title', slogan: 'console_slogan', copyright: 'footer_copyright', icp: 'footer_icp', logo: 'console_logo', loginBg: 'console_login_bg' }}
        defaults={{ title: '业务中台', browserTitle: 'pickai.work 业务中台', slogan: 'pickai.work 业务中台', copyright: DEF_COPYRIGHT, icp: DEF_ICP, logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
        saveBrand={api.saveBrand}
        uploadImage={api.uploadBrandImage}
        onSaved={handleSaved}
      />
      <BrandSection
        title={t('brand_app_title')}
        desc={t('brand_app_desc')}
        settings={settings} onChange={setSettings}
        keys={{ title: 'app_page_title', browserTitle: 'app_browser_title', slogan: 'app_slogan', logo: 'app_logo', loginBg: 'app_login_bg', defaultBg: 'app_default_bg', defaultBgOpacity: 'app_default_bg_opacity' }}
        defaults={{ title: 'pickai.work', browserTitle: 'pickai.work', slogan: t('brand_def_slogan_app'), logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-02-orange.jpg' }}
        saveBrand={api.saveBrand}
        uploadImage={api.uploadBrandImage}
        onSaved={handleSaved}
      />
      <LegalSection settings={settings} onChange={setSettings} onSaved={handleSaved} saveBrand={api.saveBrand} />

      {/* ⚠️ useConfirm 的弹窗必须渲染进 JSX，否则确认永远挂起 */}
      {confirmDialog}
    </Box>
  );
}
