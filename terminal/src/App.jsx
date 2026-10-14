/**
 * JAI-work V2.0 终端管理平台 · 应用外壳
 * 登录态 → 深色侧栏（菜单）→ 顶栏（语言 / 主题 / 账号）→ 页面区
 *
 * 登录是硬前置：终端平台持有授权签发私钥，不提供匿名访问面。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ThemeProvider, CssBaseline, Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
  Typography, Stack, IconButton, Tooltip, Menu, MenuItem, Divider, TextField, CircularProgress,
} from '@mui/material';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import CardGiftcardOutlinedIcon from '@mui/icons-material/CardGiftcardOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import TranslateIcon from '@mui/icons-material/Translate';
import LogoutIcon from '@mui/icons-material/Logout';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ErrorBoundary from '@shared/components/ErrorBoundary';
import { useBrand } from '@shared/hooks/useBrand';
import { api, getStoredUser, clearAuth } from './api';
import { useT, getLang, setLang } from './i18n';
import { makeTheme, getInitialMode, storeMode } from './theme';
import LoginPage from './pages/LoginPage';
import InstancesPage from './pages/InstancesPage';
import BrandPage from './pages/BrandPage';
import MailPage from './pages/MailPage';
import AccountsPage from './pages/AccountsPage';
import PackagesPage from './pages/PackagesPage';
import FormShell from './components/FormShell';

const DRAWER_W = 236;

const MENUS = [
  { key: 'instances', titleKey: 'menu_instances', icon: <DnsOutlinedIcon fontSize="small" /> },
  { key: 'packages', titleKey: 'menu_packages', icon: <CardGiftcardOutlinedIcon fontSize="small" /> },
  { key: 'accounts', titleKey: 'menu_accounts', icon: <ManageAccountsOutlinedIcon fontSize="small" /> },
  { key: 'brand', titleKey: 'menu_brand', icon: <PaletteOutlinedIcon fontSize="small" /> },
  { key: 'mail', titleKey: 'menu_mail', icon: <MailOutlineIcon fontSize="small" /> },
];

export default function App() {
  const t = useT();
  const [mode, setMode] = useState(getInitialMode());
  const theme = useMemo(() => makeTheme(mode), [mode]);

  // 终端平台**自身**品牌（prefix='terminal'）：负责拉取 + 浏览器标签标题与 favicon；
  // 「品牌信息」页保存后 setBrand 会立刻刷新侧栏 / 登录页 / 标签页，无需刷新页面。
  const { brand, setBrand } = useBrand({
    fetchBrand: async () => (await api.brand()).brand || {},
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
        {/* 深色侧栏 */}
        <Drawer
          variant="permanent"
          sx={{
            width: DRAWER_W, flexShrink: 0,
            '& .MuiDrawer-paper': {
              width: DRAWER_W, boxSizing: 'border-box',
              bgcolor: 'sidebar.bg', color: 'sidebar.text', borderRight: 'none',
            },
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 2 }}>
            {brand?.terminal_logo ? (
              <Box component="img" src={brand.terminal_logo} alt="logo"
                sx={{ width: 30, height: 30, borderRadius: '9px', objectFit: 'contain', flexShrink: 0 }} />
            ) : (
              <Box sx={{
                width: 30, height: 30, borderRadius: '9px', bgcolor: 'primary.main',
                display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0,
              }}>
                <ShieldOutlinedIcon sx={{ fontSize: 18 }} />
              </Box>
            )}
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'sidebar.text' }} noWrap>
                {brand?.terminal_page_title || t('app_title')}
              </Typography>
              <Typography sx={{ fontSize: 11, color: 'sidebar.textMuted' }} noWrap>
                {brand?.terminal_slogan || 'v2.0 · 母体'}
              </Typography>
            </Box>
          </Stack>

          <List sx={{ px: 1, mt: 1 }}>
            {MENUS.map((m) => {
              const active = page === m.key;
              return (
                <ListItemButton
                  key={m.key}
                  onClick={() => setPage(m.key)}
                  sx={{
                    borderRadius: 2, mb: 0.5,
                    color: active ? 'sidebar.text' : 'sidebar.textMuted',
                    bgcolor: active ? 'sidebar.bgActive' : 'transparent',
                    '&:hover': { bgcolor: active ? 'sidebar.bgActive' : 'sidebar.bgHover', color: 'sidebar.text' },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 34, color: 'inherit' }}>{m.icon}</ListItemIcon>
                  <ListItemText primary={t(m.titleKey)} primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500 }} />
                </ListItemButton>
              );
            })}
          </List>

          <Box sx={{ flex: 1 }} />
        </Drawer>

        {/* 主区 */}
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <Box sx={{
            px: 3, py: 1.5, flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            borderBottom: 1, borderColor: 'divider',
          }}>
            <Typography variant="h6">{t(MENUS.find((m) => m.key === page).titleKey)}</Typography>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Tooltip title="中文 / English">
                <IconButton size="small" onClick={toggleLang}><TranslateIcon fontSize="small" /></IconButton>
              </Tooltip>
              <Tooltip title={mode === 'dark' ? '浅色' : '深色'}>
                <IconButton size="small" onClick={toggleMode}>
                  {mode === 'dark' ? <LightModeOutlinedIcon fontSize="small" /> : <DarkModeOutlinedIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
              <Tooltip title={t('acct_title')}>
                <IconButton size="small" onClick={(e) => setUserMenuEl(e.currentTarget)}>
                  <PersonOutlineIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
          </Box>

          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', p: 3 }}>
            {page === 'instances' && <InstancesPage />}
            {page === 'packages' && <PackagesPage />}
            {page === 'accounts' && <AccountsPage />}
            {page === 'brand' && <BrandPage onSaved={setBrand} />}
            {page === 'mail' && <MailPage />}
          </Box>
        </Box>
      </Box>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ErrorBoundary>{body}</ErrorBoundary>

      {/* 账号菜单 */}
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
