import React, { useState, useEffect } from 'react';
import {
  Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
  CssBaseline, Typography, Toolbar, Divider, Menu, Stack, CircularProgress,
} from '@mui/material';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import GppGoodOutlinedIcon from '@mui/icons-material/GppGoodOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import ConfirmationNumberOutlinedIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { api, getStoredUser, clearAuth } from './api';
import { buildMenus, visibleMenus } from './menus';
import { LANGS, useT, getLang, setLang } from './i18n';
import SidePanel from './components/SidePanel';
import FlagIcon from './components/FlagIcon';
import LoginPage from './pages/LoginPage';
import TasksPage from './pages/TasksPage';
import UsersPage from './pages/UsersPage';
import StatsPage from './pages/StatsPage';
import ModelsPage from './pages/ModelsPage';
import WordsPage from './pages/WordsPage';
import TemplatesPage from './pages/TemplatesPage';
import WorkflowsPage from './pages/WorkflowsPage';
import SkillsPage from './pages/SkillsPage';
import AccountsPage from './pages/AccountsPage';
import BrandPage from './pages/BrandPage';
import MailPage from './pages/MailPage';
import InvitesPage from './pages/InvitesPage';
import ErrorBoundary from './components/ErrorBoundary';
import ErrorPage from './components/ErrorPage';

const DRAWER_W = 220;

// 可路由页面 key（与下方渲染分支一一对应）；未命中即 404 —— 保证"打不开"有反馈而非空白
const PAGES = ['stats', 'tasks', 'users', 'invites', 'models', 'words', 'workflows', 'skills', 'accounts', 'mail', 'brand', 'templates'];

// 会话校验最长等待：超过即认为后端不可达，给错误码而不是一直空白
const AUTH_CHECK_TIMEOUT_MS = 8000;

// 各页面顶栏副标题定制（值为 i18n key；未配置的页面用 default_sub）
const PAGE_SUBTITLES = {
  invites: 'sub_invites',
  models: 'sub_models',
  words: 'sub_words',
  templates: 'sub_templates',
  workflows: 'sub_workflows',
  skills: 'sub_skills',
  mail: 'sub_mail',
};

// 菜单图标映射（定义与分组见 menus.js，与 server CONSOLE_MENUS 白名单对齐）
const MENU_ICONS = {
  stats: <InsightsOutlinedIcon />,
  tasks: <AssignmentOutlinedIcon />,
  users: <PeopleOutlineIcon />,
  invites: <ConfirmationNumberOutlinedIcon />,
  models: <SmartToyOutlinedIcon />,
  words: <GppGoodOutlinedIcon />,
  templates: <FolderOpenOutlinedIcon />,
  workflows: <AccountTreeOutlinedIcon />,
  skills: <MenuBookOutlinedIcon />,
  accounts: <ManageAccountsOutlinedIcon />,
  brand: <PaletteOutlinedIcon />,
  mail: <MarkEmailReadOutlinedIcon />,
};

// 用户端入口地址（部署不写死）：构建时可用 VITE_APP_URL 覆盖；
// 默认按「同主机 5180↔5175 相邻端口」推导，适配本地与同机端口部署
const APP_URL = import.meta.env.VITE_APP_URL
  || `${window.location.origin.replace(/:5180$/, ':5175')}/`;

export default function App({ mode = 'light', onToggleMode }) {
  const t = useT();
  const [authed, setAuthed] = useState(!!getStoredUser());
  const [checking, setChecking] = useState(true);
  const [authTimeout, setAuthTimeout] = useState(false); // 会话校验超时（后端不可达）
  const [page, setPage] = useState('stats');
  const [user, setUser] = useState(getStoredUser());
  const [tasks, setTasks] = useState([]);
  const [brand, setBrand] = useState(null); // 品牌配置（公开接口，登录页也要用）
  const [menuSettings, setMenuSettings] = useState(null); // 菜单配置（显示名/顺序）
  const [langAnchor, setLangAnchor] = useState(null); // 语言切换菜单
  const [taskFilterReq, setTaskFilterReq] = useState(null); // 侧栏快捷卡 → 任务总览筛选（{key, ts}，ts 保证重复点击也生效）

  // 侧栏导航：任务快捷卡附带状态筛选，跳转后任务总览自动应用
  const handleNavigate = (p, filter) => {
    setPage(p);
    if (filter) setTaskFilterReq({ key: filter, ts: Date.now() });
  };

  // 品牌配置：登录前后都加载（标题/标签页/登录页背景）；菜单配置：侧栏名称与顺序
  useEffect(() => {
    api.brand().then((d) => setBrand(d.settings || {})).catch(() => {});
    api.menuSettings().then((d) => setMenuSettings(d.settings || {})).catch(() => {});
  }, []);

  // 品牌生效：浏览器标签页标题 + 图标（favicon 跟随品牌 logo，未配置用内置默认）
  useEffect(() => {
    document.title = (brand && brand.console_browser_title) || 'JAI·work 业务中台';
    const logo = (brand && brand.console_logo) || '/api/uploads/logo.png';
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== logo) link.setAttribute('href', logo);
  }, [brand]);

  useEffect(() => {
    if (!getStoredUser()) { setChecking(false); return; }
    let finished = false;
    // 超时兜底：后端不可达时不再无限等待（旧行为是 return null —— 整页空白、无从判断）
    const timer = setTimeout(() => {
      if (finished) return;
      setAuthTimeout(true);
      setChecking(false);
    }, AUTH_CHECK_TIMEOUT_MS);
    api.me()
      .then((d) => { setUser(d.user); setAuthed(true); })
      .catch(() => { clearAuth(); setUser(null); setAuthed(false); })
      .finally(() => { finished = true; clearTimeout(timer); setChecking(false); });
  }, []);

  // 右侧面板用的最新任务（任务列表接口，顺便给 SidePanel 提供数据）
  useEffect(() => {
    if (!authed) return;
    const load = () => api.listTasks().then((d) => setTasks(d.tasks || [])).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [authed]);

  // 生效菜单 = 默认定义 + 菜单配置（名称/顺序），再按账号权限过滤
  // 传 t：未自定义名称的项显示当前语言的默认名（i18n menu_<key>）
  const allMenus = buildMenus(menuSettings, t);
  const menus = visibleMenus(allMenus, user?.menuPermissions);

  // 菜单权限守卫：当前页面不在可访问范围内 → 回到第一个有权限的页面
  useEffect(() => {
    if (!authed || menus.length === 0) return;
    if (!menus.some((m) => m.key === page)) setPage(menus[0].key);
  }, [authed, menus, page]); // eslint-disable-line react-hooks/exhaustive-deps

  // 登录上推动画：pre = 主界面垫到视口下方 + 登录页覆盖其上；run = 两页一起上移；结束回 idle（登录页卸载）
  const [pushPhase, setPushPhase] = useState('idle');

  // 整页上推进入：主界面从视口下方升入，登录页被同步推出视口顶部
  const handleLogin = (u) => {
    setPushPhase('pre');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setPushPhase('run');
      setTimeout(() => { setPushPhase('idle'); setUser(u); setAuthed(true); setPage('stats'); }, 880);
    }));
  };
  const handleLogout = () => { clearAuth(); setUser(null); setAuthed(false); };

  // 会话校验中：给加载态（而不是 null —— 空白页让用户以为"打不开"）
  if (checking) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        <CircularProgress size={28} />
        <Typography variant="body2" color="text.secondary">{t('auth_checking')}</Typography>
      </Box>
    );
  }
  // 校验超时（后端不可达）→ 明确报错，不白屏
  if (authTimeout && !authed) {
    return (
      <ErrorPage
        status="504"
        code="ERR-AUTH-TIMEOUT"
        fullHeight
        title={t('err_auth_title')}
        desc={t('err_auth_desc')}
        onHome={() => { clearAuth(); window.location.reload(); }}
        homeLabel={t('logout')}
      />
    );
  }
  // 上推动画期间（pre/run）主界面已渲染、登录页以 overlay 形式覆盖，故仅 idle 时走登录页分支
  if (!authed && pushPhase === 'idle') return <LoginPage onLogin={handleLogin} brand={brand} mode={mode} onToggleMode={onToggleMode} />;

  return (
    <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default',
      // 登录上推动画：pre 垫到视口下方（无过渡），run 升入就位；结束回 none 无动画
      transform: pushPhase === 'pre' ? 'translateY(100%)' : 'none',
      transition: pushPhase === 'run' ? 'transform 0.85s cubic-bezier(0.65, 0, 0.25, 1)' : 'none',
    }}>
      <CssBaseline />

      {/* 左侧深色导航栏 */}
      <Drawer variant="permanent" sx={{
        width: DRAWER_W,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: DRAWER_W, boxSizing: 'border-box',
          bgcolor: 'sidebar.bg', color: 'sidebar.text',
          borderRight: 'none',
        },
      }}>
        {/* 品牌（标题/logo 来自品牌管理配置，未配置用默认） */}
        <Toolbar sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.2 }}>
          <Box component="img" src={brand?.console_logo || '/api/uploads/logo.png'} alt="logo"
            sx={{ width: 32, height: 32, borderRadius: 2, objectFit: 'contain', bgcolor: 'background.paper' }} />
          <Box>
            <Typography sx={{ fontWeight: 800, fontSize: 16, color: 'sidebar.text', lineHeight: 1.1 }}>
              {brand?.console_page_title || '业务中台'}
            </Typography>
            <Typography sx={{ fontSize: 11, color: 'sidebar.textMuted', lineHeight: 1.2 }}>
              {brand?.console_slogan || t('sidebar_sub')}
            </Typography>
          </Box>
        </Toolbar>
        <Divider sx={{ borderColor: 'sidebar.border' }} />

        {/* 菜单（按账号权限过滤） */}
        <List sx={{ pt: 1.5, px: 1 }}>
          {menus.map((m) => {
            const active = page === m.key;
            return (
              <ListItemButton key={m.key} onClick={() => setPage(m.key)}
                sx={{
                  borderRadius: 2, mb: 0.5, px: 1.5,
                  color: active ? 'sidebar.text' : 'sidebar.textMuted',
                  bgcolor: active ? 'sidebar.bgActive' : 'transparent',
                  '&:hover': { bgcolor: active ? 'sidebar.bgActive' : 'sidebar.bgHover', color: 'sidebar.text' },
                  '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
                }}>
                <ListItemIcon>{MENU_ICONS[m.key]}</ListItemIcon>
                {/* label 已由 buildMenus 统一解析（自定义名 > i18n 默认名 > 中文兜底） */}
                <ListItemText primary={m.label}
                  primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500 }} />
              </ListItemButton>
            );
          })}
        </List>

        {/* 底部快捷入口 */}
        <Box sx={{ mt: 'auto', p: 2, borderTop: '1px solid', borderColor: 'sidebar.border' }}>
          <ListItemButton onClick={onToggleMode} sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }}>
            <ListItemIcon>
              {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
            </ListItemIcon>
            <ListItemText
              primary={mode === 'light' ? t('theme_dark_label') : t('theme_light_label')}
              primaryTypographyProps={{ fontSize: 13 }}
            />
          </ListItemButton>
          <ListItemButton onClick={(e) => setLangAnchor(e.currentTarget)} sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }}>
            <ListItemIcon><LanguageOutlinedIcon /></ListItemIcon>
            <ListItemText primary={LANGS.find((l) => l.code === getLang())?.label || '中文'}
              primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
          <Menu anchorEl={langAnchor} open={!!langAnchor} onClose={() => setLangAnchor(null)}
            anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
            transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
            {LANGS.map((l) => (
              <ListItemButton key={l.code} onClick={() => { setLang(l.code); setLangAnchor(null); }}>
                <ListItemIcon>{getLang() === l.code ? <CheckIcon fontSize="small" /> : <Box sx={{ width: 20 }} />}</ListItemIcon>
                <ListItemText primary={(
                  <Stack direction="row" spacing={1} alignItems="center">
                    <FlagIcon code={l.code} />
                    <span>{l.label}</span>
                  </Stack>
                )} />
              </ListItemButton>
            ))}
          </Menu>
          <ListItemButton sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }} onClick={() => window.open(APP_URL, '_blank')}>
            <ListItemIcon><RocketLaunchOutlinedIcon /></ListItemIcon>
            <ListItemText primary={t('console_entry')} primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
          <ListItemButton onClick={handleLogout} sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }}>
            <ListItemIcon><LogoutIcon /></ListItemIcon>
            <ListItemText primary={t('logout')} primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
        </Box>
      </Drawer>

      {/* 主区（米色背景；整页不滚，滚动收敛在各列表区域内部） */}
      <Box component="main" sx={{
        flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
        p: { xs: 2.5, md: 3.5 }, maxWidth: 1280, mx: 'auto', width: '100%',
      }}>
        {/* 顶栏（页面标题；账号入口统一收进右侧边栏头像，避免双头像重复） */}
        <Box sx={{ mb: 3, flexShrink: 0 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, color: 'text.primary' }}>
            {menus.find((m) => m.key === page)?.label || 'JAI 业务中台'}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 760 }}>
            {PAGE_SUBTITLES[page] ? t(PAGE_SUBTITLES[page]) : t('default_sub', { n: tasks.length })}
          </Typography>
        </Box>

        {/* 页面级错误边界：key=page 让切换页面时自动重置错误态（某页崩了仍能切走） */}
        <ErrorBoundary key={page}>
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {page === 'stats' && <StatsPage />}
            {page === 'tasks' && <TasksPage initialFilterReq={taskFilterReq} />}
            {page === 'users' && <UsersPage />}
            {page === 'invites' && <InvitesPage />}
            {page === 'models' && <ModelsPage />}
            {page === 'words' && <WordsPage />}
            {page === 'templates' && <TemplatesPage menuSettings={menuSettings} onMenuSaved={(s) => setMenuSettings(s || {})} />}
            {page === 'workflows' && <WorkflowsPage />}
            {page === 'skills' && <SkillsPage />}
            {page === 'accounts' && <AccountsPage user={user} menus={allMenus} />}
            {page === 'brand' && <BrandPage onSaved={(s) => setBrand(s)} />}
            {page === 'mail' && <MailPage />}
            {/* 未知页面：给 404 而不是空白（侧栏权限变动/URL 直书等场景） */}
            {!PAGES.includes(page) && (
              <ErrorPage
                status="404"
                code="ERR-ROUTE"
                title={t('err_404_title')}
                desc={t('err_404_desc')}
                onReload={false}
                onHome={() => setPage(menus[0]?.key || 'stats')}
              />
            )}
          </Box>
        </ErrorBoundary>
      </Box>

      {/* 右侧辅助面板（账号菜单整合在头像处） */}
      <SidePanel user={user} onNavigate={handleNavigate} tasks={tasks} onLogout={handleLogout} />

      {/* 登录页上推 overlay：动画期间覆盖主界面，随 pushPhase=run 被推出视口顶部后卸载 */}
      {pushPhase !== 'idle' && (
        <Box sx={{
          position: 'fixed', inset: 0, zIndex: 1300, overflow: 'hidden',
          transform: pushPhase === 'run' ? 'translateY(-100%)' : 'none',
          transition: pushPhase === 'run' ? 'transform 0.85s cubic-bezier(0.65, 0, 0.25, 1)' : 'none',
        }}>
          <LoginPage onLogin={() => {}} brand={brand} mode={mode} onToggleMode={onToggleMode} />
        </Box>
      )}
    </Box>
  );
}