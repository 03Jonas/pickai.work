/**
 * pickai.work 业务中台 · 品牌管理
 * 配置中台端 / 用户端的页面标题、浏览器标签页标题、系统 logo、登录页背景图；
 * 图片 base64 上传至 server/data/uploads（经 /api/uploads 公开访问），各端单独保存、即时生效。
 *
 * 表单区块（ImageField / BrandSection / LegalSection）已于 2026-10-14 上提公共层，
 * 见 shared/components/BrandForm.jsx —— 本页只声明「配置键名 keys + 默认值 defaults」。
 */
import React, { useState } from 'react';
import { Box, Alert, CircularProgress } from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import { BrandSection, LegalSection, DEF_COPYRIGHT, DEF_ICP } from '@shared/components/BrandForm';
import { PermFeature } from '../perm';
import { api } from '../api';
import { useT } from '../i18n';

export default function BrandPage({ onSaved }) {
  const t = useT();
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // M3-06：本实例是否已接入终端平台（是 → 提示「初始值来自终端，此后本地修改不再同步」）
  const [fromTerminal, setFromTerminal] = useState(false);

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

  React.useEffect(() => {
    load();
    // 失败静默：品牌页在独立部署时不该因拿不到 agent 状态而报错
    api.agentStatus().then((d) => setFromTerminal(!!(d && d.agent && d.agent.registeredAt))).catch(() => {});
  }, []);

  if (loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={26} /></Box>;
  }

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {error && <ErrorAlert error={error} />}
      {fromTerminal && <Alert severity="info" sx={{ mb: 2 }}>{t('brand_terminal_hint')}</Alert>}

      {/* ⚠️ 以下 3 个板块的显示 / 隐藏由**终端下发的套餐单功能**控制：
          brand: console（中台端）/ brand: app（用户端）/ brand: legal（协议与政策）。
          未挂套餐（独立部署）→ PermFeature 一律放行，界面与从前完全一致。
          注：三者共用同一个保存接口（POST /admin/brand），故权限只在**显示层**生效。 */}
      <PermFeature menu="brand" feature="console">
        <BrandSection
          title={t('brand_console_title')}
          desc={t('brand_console_desc')}
          settings={settings} onChange={setSettings}
          keys={{ title: 'console_page_title', browserTitle: 'console_browser_title', slogan: 'console_slogan', copyright: 'footer_copyright', icp: 'footer_icp', logo: 'console_logo', loginBg: 'console_login_bg' }}
          defaults={{ title: '业务中台', browserTitle: 'pickai.work 业务中台', slogan: 'pickai.work 业务中台', copyright: DEF_COPYRIGHT, icp: DEF_ICP, logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-01-tile.jpg' }}
          saveBrand={api.saveBrand}
          uploadImage={api.uploadBrandImage}
          onSaved={onSaved}
        />
      </PermFeature>
      <PermFeature menu="brand" feature="app">
        <BrandSection
          title={t('brand_app_title')}
          desc={t('brand_app_desc')}
          settings={settings} onChange={setSettings}
          keys={{ title: 'app_page_title', browserTitle: 'app_browser_title', slogan: 'app_slogan', logo: 'app_logo', loginBg: 'app_login_bg', defaultBg: 'app_default_bg', defaultBgOpacity: 'app_default_bg_opacity' }}
          defaults={{ title: 'pickai.work', browserTitle: 'pickai.work', slogan: t('brand_def_slogan_app'), logo: '/api/uploads/logo.png', loginBg: '/api/uploads/wallpaper-02-orange.jpg' }}
          saveBrand={api.saveBrand}
          uploadImage={api.uploadBrandImage}
          onSaved={onSaved}
        />
      </PermFeature>
      <PermFeature menu="brand" feature="legal">
        <LegalSection settings={settings} onChange={setSettings} onSaved={onSaved} saveBrand={api.saveBrand} />
      </PermFeature>
    </Box>
  );
}
