/**
 * pickai.work V2.0 终端管理平台 · 应用外壳
 *
 * 登录态 → 左侧深色侧栏（品牌 + 菜单 + 底部 3 入口）→ 主区（页面标题 + 内容）。
 * 骨架走公共层 AppShell —— 侧栏宽度、菜单样式、主区留白与业务中台**完全一致**（用户 2026-10-14 要求）。
 * 两端差异只在数据：
 *   · 菜单 = 本端 5 项（instances / packages / accounts / brand / mail）
 *   · 底部 3 入口 = 语言切换 / 深浅色 / 账号（终端**没有**「打开用户端」，故与中台不同）
 *
 * 登录是硬前置：终端平台持有授权签发私钥，不提供匿名访问面。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ThemeProvider, CssBaseline, Box, ListItemIcon, Menu, MenuItem, Divider,
  TextField, CircularProgress, Stack,
} from '@mui/material';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import SystemUpdateAltOutlinedIcon from '@mui/icons-material/SystemUpdateAltOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import AutoAwesomeMotionOutlinedIcon from '@mui/icons-material/AutoAwesomeMotionOutlined';
import CardGiftcardOutlinedIcon from '@mui/icons-material/CardGiftcardOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import TranslateIcon from '@mui/icons-material/Translate';
import LogoutIcon from '@mui/icons-material/Logout';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ErrorBoundary from '@shared/components/ErrorBoundary';
import AppShell, { SidebarItem } from '@shared/components/AppShell';
import { useBrand } from '@shared/hooks/useBrand';
import { api, getStoredUser, clearAuth } from './api';
import { useT, getLang, setLang } from './i18n';
import { makeTheme, getInitialMode, storeMode } from './theme';
import LoginPage from './pages/LoginPage';
import InstancesPage from './pages/InstancesPage';
import ReleasesPage from './pages/ReleasesPage';
import BrandPage from './pages/BrandPage';
import MailPage from './pages/MailPage';
import AccountsPage from './pages/AccountsPage';
import PackagesPage from './pages/PackagesPage';
import SitePage from './pages/SitePage';
import ContentPage from './pages/ContentPage';
import FormShell from './components/FormShell';

const MENUS = [
  { key: 'instances', titleKey: 'menu_instances', icon: <DnsOutlinedIcon fontSize="small" /> },
  { key: 'releases', titleKey: 'menu_releases', icon: <SystemUpdateAltOutlinedIcon fontSize="small" /> },
  { key: 'packages', titleKey: 'menu_packages', icon: <CardGiftcardOutlinedIcon fontSize="small" /> },
  { key: 'content', titleKey: 'menu_content', icon: <AutoAwesomeMotionOutlinedIcon fontSize="small" /> },
  { key: 'accounts', titleKey: 'menu_accounts', icon: <ManageAccountsOutlinedIcon fontSize="small" /> },
  { key: 'brand', titleKey: 'menu_brand', icon: <PaletteOutlinedIcon fontSize="small" /> },
  { key: 'mail', titleKey: 'menu_mail', icon: <MailOutlineIcon fontSize="small" /> },
  { key: 'site', titleKey: 'menu_site', icon: <PublicOutlinedIcon fontSize="small" /> },
];

/**
 * 「设置 / 表单」类页面：主区保持 1280 居中（表单输入框过宽会难读）；
 * 其余（列表 / 表格类）传 maxWidth=false 撑满可用宽度，避免宽屏两侧留大片空白。
 */
const NARROW_PAGES = ['brand', 'mail'];

export default function App() {
  const t = useT();
  const [mode, setMode] = useState(getInitialMode());
  const theme = useMemo(() => makeTheme(mode), [mode]);

  // 终端平台**自身**品牌（prefix='terminal'）：负责拉取 + 浏览器标签标题与 favicon。
  // ⚠️ 走**公开只读**接口 /term/brand/public：终端品牌读取在服务端需鉴权，而登录页 / 浏览器标签在
  // **登录前**就要展示品牌（背景 / logo / 名称 / 版权），否则只能退化成内置默认样式、且登录后不刷新不生效。
  // 管理页（BrandPage）仍自行调用鉴权接口取全量 + keys + meta；「品牌信息」页保存后 setBrand 立即刷新侧栏 / 标签页。
  const { brand, setBrand } = useBrand({
    fetchBrand: async () => (await api.publicBrand()).brand || {},
    prefix: 'terminal',
    defaultTitle: t('app_title'),
  });

  const [user, setUser] = useState(() => getStoredUser());
  const [checking, setChecking] = useState(() => !!getStoredUser());
  const [page, setPage] = useState('instances');

  const [userMenuEl, setUserMenuEl] = useState(null);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ oldPassword: '', newPassword: '' });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState('');

  // 进入时校验本地 token 是否仍有效（改密 / 过期 / 服务端密钥轮换都会失效）
  useEffect(() => {
    if (!getStoredUser()) { setChecking(false); return; }
    api.me()
      .then((r) => setUser(r.user))
      .catch(() => { clearAuth(); setUser(null); })
      .finally(() => setChecking(false));
  }, []);

  const toggleMode = () => {
    const next = mode === 'dark' ? 'light' : 'dark';
    setMode(next);
    storeMode(next);
  };
  const toggleLang = () => setLang(getLang() === 'zh' ? 'en' : 'zh');
  const logout = () => { clearAuth(); setUser(null); setUserMenuEl(null); };

  const submitPwd = async () => {
    setPwdBusy(true);
    setPwdError('');
    try {
      await api.changePassword(pwd.oldPassword, pwd.newPassword);
      setPwdOpen(false);
      setPwd({ oldPassword: '', newPassword: '' });
    } catch (err) {
      setPwdError(err.message || String(err));
    } finally {
      setPwdBusy(false);
    }
  };

  let body;
  if (!user) {
    body = <LoginPage brand={brand} onSuccess={(u) => { setUser(u); setPage('instances'); }} />;
  } else if (checking) {
    body = (
      <Box sx={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress size={22} />
      </Box>
    );
  } else {
    body = (
      <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
        {/* 后台外壳（公共层）：与业务中台同款骨架 */}
        <AppShell
          drawerWidth={220}
          maxWidth={NARROW_PAGES.includes(page) ? 1280 : false}
          brand={{
            logo: brand?.terminal_logo,
            title: brand?.terminal_page_title || t('app_title'),
            subtitle: brand?.terminal_slogan || 'v2.0 · 母体',
            fallbackIcon: <ShieldOutlinedIcon sx={{ fontSize: 18 }} />,
          }}
          menus={MENUS.map((m) => ({ key: m.key, icon: m.icon, label: t(m.titleKey) }))}
          activeKey={page}
          onSelect={setPage}
          sidebarFooter={(
            <>
              <SidebarItem icon={<TranslateIcon />} label={t('lang_switch')} onClick={toggleLang} />
              <SidebarItem
                icon={mode === 'dark' ? <LightModeOutlinedIcon /> : <DarkModeOutlinedIcon />}
                label={mode === 'dark' ? t('theme_light_label') : t('theme_dark_label')}
                onClick={toggleMode}
              />
              <SidebarItem
                icon={<PersonOutlineIcon />}
                label={t('acct_title')}
                onClick={(e) => setUserMenuEl(e.currentTarget)}
              />
            </>
          )}
          title={t(MENUS.find((m) => m.key === page).titleKey)}
        >
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {page === 'instances' && <InstancesPage />}
            {page === 'releases' && <ReleasesPage />}
            {page === 'content' && <ContentPage />}
            {page === 'packages' && <PackagesPage />}
            {page === 'accounts' && <AccountsPage />}
            {page === 'brand' && <BrandPage onSaved={setBrand} />}
            {page === 'mail' && <MailPage />}
            {page === 'site' && <SitePage brand={brand} />}
          </Box>
        </AppShell>
      </Box>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ErrorBoundary>{body}</ErrorBoundary>

      {/* 账号菜单（侧栏底部「账号」入口展开：改密 + 退出登录） */}
      <Menu anchorEl={userMenuEl} open={!!userMenuEl} onClose={() => setUserMenuEl(null)}>
        <MenuItem disabled sx={{ fontSize: 13 }}>
          {user ? `${user.username}${user.nickname ? ` · ${user.nickname}` : ''}` : ''}
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => { setUserMenuEl(null); setPwd({ oldPassword: '', newPassword: '' }); setPwdError(''); setPwdOpen(true); }}>
          <ListItemIcon><ShieldOutlinedIcon fontSize="small" /></ListItemIcon>
          {t('acct_change_pwd')}
        </MenuItem>
        <MenuItem onClick={logout}>
          <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
          {t('btn_logout')}
        </MenuItem>
      </Menu>

      {/* 改密 */}
      <FormShell
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title={t('acct_change_pwd')}
        busy={pwdBusy}
        error={pwdError}
        onSubmit={submitPwd}
        submitLabel={t('btn_save')}
        maxWidth="xs"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label={t('acct_old_pwd')}
            type="password"
            autoComplete="new-password"
            value={pwd.oldPassword}
            onChange={(e) => setPwd({ ...pwd, oldPassword: e.target.value })}
            fullWidth
          />
          <TextField
            label={t('acct_new_pwd')}
            helperText={t('acct_new_pwd_hint')}
            type="password"
            autoComplete="new-password"
            value={pwd.newPassword}
            onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })}
            fullWidth
          />
        </Stack>
      </FormShell>
    </ThemeProvider>
  );
}
