import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
  CssBaseline, Typography, Toolbar, Divider, CircularProgress, Alert,
} from '@mui/material';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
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
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import LibraryBooksOutlinedIcon from '@mui/icons-material/LibraryBooksOutlined';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import FeedbackOutlinedIcon from '@mui/icons-material/FeedbackOutlined';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { api, getStoredUser, clearAuth } from './api';
import { PermContext } from './perm';
import { buildMenus, visibleMenus } from './menus';
import { useEventStream } from '@shared/hooks/useEventStream';
import { useT, getLang, setLang } from './i18n';
import PushOverlay from '@shared/components/PushOverlay';
import { useBrand } from '@shared/hooks/useBrand';
import { usePushTransition, pushTransform } from '@shared/hooks/usePushTransition';
import SidePanel from './components/SidePanel';
import ForcePasswordDialog from './components/ForcePasswordDialog';
import LoginPage from './pages/LoginPage';
import TasksPage from './pages/TasksPage';
import UsersPage from './pages/UsersPage';
import StatsPage from './pages/StatsPage';
import ModelsPage from './pages/ModelsPage';
import WordsPage from './pages/WordsPage';
// 注（2026-10-02 移除）：TemplatesPage（模板库页）随脚手架机制一并移除
import WorkflowsPage from './pages/WorkflowsPage';
import SkillsPage from './pages/SkillsPage';
import AiTestPage from './pages/AiTestPage';
import AccountsPage from './pages/AccountsPage';
import KnowledgePage from './pages/KnowledgePage';
import BrandPage from './pages/BrandPage';
import MailPage from './pages/MailPage';
import InvitesPage from './pages/InvitesPage';
import TicketsPage from './pages/TicketsPage';
import AnnouncementsPage from './pages/AnnouncementsPage';
import ErrorBoundary from '@shared/components/ErrorBoundary';
import ErrorPage from '@shared/components/ErrorPage';

const DRAWER_W = 220;

// 可路由页面 key（与下方渲染分支一一对应）；未命中即 404 —— 保证"打不开"有反馈而非空白
const PAGES = ['stats', 'tasks', 'users', 'tickets', 'announcements', 'invites', 'models', 'words', 'workflows', 'aiTest', 'skills', 'knowledge', 'accounts', 'mail', 'brand'];

// 会话校验最长等待：超过即认为后端不可达，给错误码而不是一直空白
const AUTH_CHECK_TIMEOUT_MS = 8000;

// 各页面顶栏副标题定制（值为 i18n key；未配置的页面用 default_sub）
// users/knowledge/accounts 副标题带平台合计数（登录后拉取，见 subCounts）
const PAGE_SUBTITLES = {
  invites: 'sub_invites',
  models: 'sub_models',
  words: 'sub_words',
  workflows: 'sub_workflows',
  aiTest: 'sub_aiTest',
  skills: 'sub_skills',
  mail: 'sub_mail',
  users: 'sub_users',
  tickets: 'sub_tickets',
  announcements: 'sub_announcements',
  knowledge: 'sub_knowledge',
  accounts: 'sub_accounts',
  brand: 'sub_brand',
};

// 菜单图标映射（定义与分组见 menus.js，与 server CONSOLE_MENUS 白名单对齐）
const MENU_ICONS = {
  stats: <InsightsOutlinedIcon />,
  tasks: <AssignmentOutlinedIcon />,
  users: <PeopleOutlineIcon />,
  tickets: <FeedbackOutlinedIcon />,
  announcements: <CampaignOutlinedIcon />,
  invites: <ConfirmationNumberOutlinedIcon />,
  models: <SmartToyOutlinedIcon />,
  words: <GppGoodOutlinedIcon />,
  workflows: <AccountTreeOutlinedIcon />,
  aiTest: <ScienceOutlinedIcon />,
  skills: <MenuBookOutlinedIcon />,
  // B13：书架（资料集合）—— 与 Skill 的「手册」区分：Skill 是方法，知识库是素材
  knowledge: <LibraryBooksOutlinedIcon />,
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
  // 当前菜单页：默认工作台；**刷新后停留在上次的页**（登录动作仍显式回工作台）
  const [page, setPage] = useState(() => {
    try {
      const saved = localStorage.getItem('jai_console_page');
      return saved || 'stats';
    } catch { return 'stats'; }
  });
  const [user, setUser] = useState(getStoredUser());
  const [tasks, setTasks] = useState([]);
  const [menuSettings, setMenuSettings] = useState(null); // 菜单配置（显示名/顺序）
  const [enabledMenus, setEnabledMenus] = useState(null); // M3-04：终端下发的启用清单（null = 未接管 → 全量）
  const [menuSource, setMenuSource] = useState(null);     // M3-04：'terminal' = 菜单由终端管理（只读）
  const [perms, setPerms] = useState(null);               // V2.0 套餐：动作权限 + 三类配额（null = 未挂套餐 → 一律放行）
  const [lic, setLic] = useState(null);                   // M4-06：授权状态（横幅）
  const [licBannerClosed, setLicBannerClosed] = useState(false); // 临期横幅「本次会话不再提示」
  const [taskFilterReq, setTaskFilterReq] = useState(null); // 侧栏快捷卡 → 任务总览筛选（{key, ts}，ts 保证重复点击也生效）

  // 侧栏导航：任务快捷卡附带状态筛选，跳转后任务总览自动应用
  const handleNavigate = (p, filter) => {
    setPage(p);
    if (filter) setTaskFilterReq({ key: filter, ts: Date.now() });
  };

  // 品牌配置（公开接口，登录页也要用）：加载 + 标签页标题/favicon 生效，由公共层 hook 统一处理
  const { brand, setBrand } = useBrand({ fetchBrand: api.brand, prefix: 'console', defaultTitle: 'JAI·work 业务中台' });

  // 记住当前页（刷新后停留在同一页）
  useEffect(() => {
    try { localStorage.setItem('jai_console_page', page); } catch { /* 忽略存储异常 */ }
  }, [page]);

  // 菜单配置：侧栏名称与顺序；M3-04 起同时拿「终端下发的启用清单」（未接终端时为 null）
  useEffect(() => {
    api.menuSettings()
      .then((d) => {
        setMenuSettings(d.settings || {});
        setEnabledMenus(Array.isArray(d.enabled) ? d.enabled : null);
        setMenuSource(d.source || null);
      })
      .catch(() => {});
  }, []);

  // 套餐权限：终端下发的「菜单 → 动作」+ 三类配额（未挂套餐时 managed=false → 前端全部放行）
  useEffect(() => {
    api.agentStatus().then((d) => setPerms((d && d.perms) || null)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!getStoredUser()) { setChecking(false); return; }    let finished = false;
    // 超时兜底：后端不可达时不再无限等待（旧行为是 return null —— 整页空白、无从判断）
    const timer = setTimeout(() => {
      if (finished) return;
      setAuthTimeout(true);
      setChecking(false);
    }, AUTH_CHECK_TIMEOUT_MS);
    api.me()
      .then((d) => {
        setUser(d.user);
        setAuthed(true);
        // 账号语言偏好：与服务端不一致时以账号为准（2026-10-04）
        if (d.user && d.user.lang && d.user.lang !== getLang()) setLang(d.user.lang);
      })
      .catch(() => { clearAuth(); setUser(null); setAuthed(false); })
      .finally(() => { finished = true; clearTimeout(timer); setChecking(false); });
  }, []);

  // M4-06：授权状态（顶部横幅）。登录后立刻拉一次 + 60s 轮询 → **续期后横幅自动消失**。
  useEffect(() => {
    if (!authed) { setLic(null); return undefined; }
    let stop = false;
    const pull = () => api.licenseStatus()
      .then((d) => { if (!stop) setLic(d.license || null); })
      .catch(() => {});
    pull();
    const timer = setInterval(() => { if (!document.hidden) pull(); }, 60000);
    return () => { stop = true; clearInterval(timer); };
  }, [authed]);

  // 右侧面板用的最新任务（任务列表接口，顺便给 SidePanel 提供数据）
  // 任务列表：30s 轮询 + 供侧栏「刷新」按钮手动触发（SidePanel 只展示，刷新交回这里）
  const refreshTasks = useCallback(() => {
    if (!authed) return;
    api.listTasks().then((d) => setTasks(d.tasks || [])).catch(() => {});
  }, [authed]);
  useEffect(() => {
    if (!authed) return undefined;
    refreshTasks();
    const t = setInterval(refreshTasks, 30000);
    return () => clearInterval(t);
  }, [authed, refreshTasks]);

  // 页面副标题的合计数（用户账号 / 知识库条目 / 中台管理员账号）：登录后拉一次，失败留空走兜底文案
  const [subCounts, setSubCounts] = useState({});
  useEffect(() => {
    if (!authed) return;
    api.listUsers().then((d) => setSubCounts((s) => ({ ...s, users: (d.users || []).length }))).catch(() => {});
    api.listKnowledge().then((d) => setSubCounts((s) => ({
      ...s, kbDocs: (d.bases || []).reduce((n, b) => n + (b.docCount || 0), 0),
    }))).catch(() => {});
    api.listAccounts().then((d) => setSubCounts((s) => ({ ...s, accounts: (d.accounts || []).length }))).catch(() => {});
  }, [authed]);

  // 工单待处理数（左侧菜单「工单管理（N）」提醒）：SSE 实时 + 60s 兜底轮询；无权限/失败静默归零
  const [ticketPending, setTicketPending] = useState(0);
  const pullTicketPending = () => api.ticketPendingCount()
    .then((d) => setTicketPending(d.count || 0))
    .catch(() => setTicketPending(0));
  useEffect(() => {
    if (!authed) { setTicketPending(0); return undefined; }
    pullTicketPending();
    const timer = setInterval(() => { if (!document.hidden) pullTicketPending(); }, 60 * 1000);
    return () => clearInterval(timer);
  }, [authed]); // eslint-disable-line react-hooks/exhaustive-deps

  // SSE：工单事件实时到达时刷新数字提醒，并广播给工单页（页面自行监听刷新）
  useEventStream({
    getToken: api.getToken,
    enabled: authed,
    onEvent: (data) => {
      if (!data) return;
      if (data.type === 'ticket') {
        pullTicketPending();
        window.dispatchEvent(new CustomEvent('jai:ticket', { detail: data }));
      } else if (data.type === 'announcement') {
        window.dispatchEvent(new CustomEvent('jai:announcement', { detail: data }));
      }
    },
  });

  // 生效菜单 = 默认定义 + 菜单配置（名称/顺序），再按账号权限过滤，最后按终端启用清单收敛
  // 传 t：未自定义名称的项显示当前语言的默认名（i18n menu_<key>）
  const allMenus = buildMenus(menuSettings, t);
  const menus = visibleMenus(allMenus, user?.menuPermissions)
    .filter((m) => !enabledMenus || enabledMenus.includes(m.key));

  // 菜单权限守卫：当前页面不在可访问范围内 → 回到第一个有权限的页面
  useEffect(() => {
    if (!authed || menus.length === 0) return;
    if (!menus.some((m) => m.key === page)) setPage(menus[0].key);
  }, [authed, menus, page]); // eslint-disable-line react-hooks/exhaustive-deps

  // 登录上推动画（公共层 hook）：pre = 垫到视口下方 → run = 升入 → idle = 结束
  const { pushPhase, enterWithPush } = usePushTransition();

  // 整页上推进入：主界面从视口下方升入，登录页被同步推出视口顶部
  const handleLogin = (u) => enterWithPush(() => {
    setUser(u); setAuthed(true); setPage('stats');
    // 登录即应用该账号记住的语言
    if (u && u.lang && u.lang !== getLang()) setLang(u.lang);
  });
  // clearAuth 内置了工单状态筛选记忆的清理（退出登录 → 下次登录回到默认「未读」）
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
    <PermContext.Provider value={perms}>
    <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default',
      ...pushTransform(pushPhase),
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
          // 侧栏纵向三段式：品牌（固定）+ 菜单（独立滚动）+ 底部入口（固定）
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        },
      }}>
        {/* 品牌（标题/logo 来自品牌管理配置，未配置用默认） */}
        <Toolbar sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.2 }}>
          <Box component="img" src={brand?.console_logo || '/api/uploads/logo.png'} alt="logo"
            sx={{ width: 32, height: 32, borderRadius: '8px', objectFit: 'contain', bgcolor: 'background.paper' }} />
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

        {/* 菜单（按账号权限过滤）：独占剩余高度并**独立滚动**，品牌与底部入口固定不动 */}
        <List sx={{ pt: 1.5, px: 1, flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {menus.map((m) => {
            const active = page === m.key;
            return (
              <ListItemButton key={m.key} onClick={() => setPage(m.key)}
                sx={{
                  borderRadius: '8px', mb: 0.5, px: 1.5,
                  color: active ? 'sidebar.text' : 'sidebar.textMuted',
                  bgcolor: active ? 'sidebar.bgActive' : 'transparent',
                  '&:hover': { bgcolor: active ? 'sidebar.bgActive' : 'sidebar.bgHover', color: 'sidebar.text' },
                  '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
                }}>
                <ListItemIcon>{MENU_ICONS[m.key]}</ListItemIcon>
                {/* label 已由 buildMenus 统一解析（自定义名 > i18n 默认名 > 中文兜底）；工单管理有待处理时追加数字提醒 */}
                <ListItemText primary={m.key === 'tickets' && ticketPending > 0 ? `${m.label}（${ticketPending}）` : m.label}
                  primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500 }} />
              </ListItemButton>
            );
          })}
        </List>

        {/* 底部快捷入口 */}
        <Box sx={{ mt: 'auto', p: 2, borderTop: '1px solid', borderColor: 'sidebar.border' }}>
          <ListItemButton onClick={onToggleMode} sx={{
            borderRadius: '8px', px: 1.5, color: 'sidebar.textMuted',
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
          <ListItemButton sx={{
            borderRadius: '8px', px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }} onClick={() => window.open(APP_URL, '_blank')}>
            <ListItemIcon><RocketLaunchOutlinedIcon /></ListItemIcon>
            <ListItemText primary={t('console_entry')} primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
          <ListItemButton onClick={handleLogout} sx={{
            borderRadius: '8px', px: 1.5, color: 'sidebar.textMuted',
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
        {/* M4-06 授权横幅：临期（黄，可关）/ 宽限（橙，**不可关**）；
            锁定态不走这里 —— 那一步在登录页就被拦住了（服务仍在运行、数据不动） */}
        {lic && lic.state === 'expiring' && !licBannerClosed && (
          <Alert severity="warning" onClose={() => setLicBannerClosed(true)} sx={{ mb: 2, flexShrink: 0 }}>
            {t('lic_expiring', { date: lic.expiresAtText || '—', n: lic.daysLeft == null ? '' : lic.daysLeft })}
          </Alert>
        )}
        {lic && lic.state === 'grace' && (
          <Alert severity="warning" sx={{
            mb: 2, flexShrink: 0,
            bgcolor: '#FFF3E0', color: '#9A3412',
            '& .MuiAlert-icon': { color: '#EA580C' },
          }}>
            {t('lic_grace')}
          </Alert>
        )}

        {/* 顶栏（页面标题；账号入口统一收进右侧边栏头像，避免双头像重复） */}
        <Box sx={{ mb: 3, flexShrink: 0 }}>
          <Typography variant="h5" sx={{ fontWeight: 800, color: 'text.primary' }}>
            {menus.find((m) => m.key === page)?.label || 'JAI 业务中台'}
          </Typography>
          {/* 副标题：定制页带平台合计（users/knowledge/accounts），拉取失败时 i18n 兜底 */}
          <Typography variant="body2" color="text.secondary">
            {(() => {
              const key = PAGE_SUBTITLES[page];
              if (!key) return t('default_sub', { n: tasks.length });
              const params = {
                users: subCounts.users,
                knowledge: subCounts.kbDocs,
                accounts: subCounts.accounts,
              }[page];
              return params != null ? t(key, { n: params }) : t(key);
            })()}
          </Typography>
        </Box>

        {/* 页面级错误边界：key=page 让切换页面时自动重置错误态（某页崩了仍能切走） */}
        <ErrorBoundary key={page}>
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {page === 'stats' && <StatsPage />}
            {page === 'tasks' && <TasksPage initialFilterReq={taskFilterReq} />}
            {page === 'users' && <UsersPage />}
            {page === 'tickets' && <TicketsPage user={user}
              onPrefs={(patch) => setUser((u) => (u ? { ...u, prefs: { ...(u.prefs || {}), ...patch } } : u))} />}
            {page === 'announcements' && <AnnouncementsPage />}
            {page === 'invites' && <InvitesPage />}
            {page === 'models' && <ModelsPage />}
            {page === 'words' && <WordsPage />}
            {page === 'knowledge' && <KnowledgePage />}
            {page === 'workflows' && <WorkflowsPage />}
            {page === 'skills' && <SkillsPage />}
            {page === 'aiTest' && <AiTestPage />}
            {/* 菜单配置入口放在账号管理页（2026-10-02 由「模板库」页迁来：菜单属于账号/权限配置） */}
            {page === 'accounts' && (
              <AccountsPage
                user={user}
                menus={allMenus}
                menuSettings={menuSettings}
                menuSource={menuSource}
                onMenuSaved={(s) => setMenuSettings(s || {})}
              />
            )}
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
      <SidePanel user={user} onNavigate={handleNavigate} tasks={tasks} onLogout={handleLogout} onRefresh={refreshTasks} />

      {/* M3-05：终端下发的账号在首登时强制改密（不可关闭；改完标记清零） */}
      {authed && user && user.mustChangePassword && (
        <ForcePasswordDialog onDone={() => setUser((u) => (u ? { ...u, mustChangePassword: false } : u))} />
      )}

      {/* 登录页上推 overlay：动画期间覆盖主界面，随 pushPhase=run 被推出视口顶部后卸载 */}
      <PushOverlay phase={pushPhase}>
        <LoginPage onLogin={() => {}} brand={brand} mode={mode} onToggleMode={onToggleMode} />
      </PushOverlay>
    </Box>
    </PermContext.Provider>
  );
}