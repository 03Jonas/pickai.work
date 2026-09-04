import React, { useState, useEffect } from 'react';
import {
  Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText, IconButton,
  CssBaseline, Avatar, Menu, MenuItem, Typography, Toolbar, Divider,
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
import { api, getStoredUser, clearAuth } from './api';
import SidePanel from './components/SidePanel';
import LoginPage from './pages/LoginPage';
import TasksPage from './pages/TasksPage';
import UsersPage from './pages/UsersPage';
import StatsPage from './pages/StatsPage';
import ModelsPage from './pages/ModelsPage';
import WordsPage from './pages/WordsPage';
import TemplatesPage from './pages/TemplatesPage';

const DRAWER_W = 220;

const MENUS = [
  { key: 'stats', label: '用量统计', icon: <InsightsOutlinedIcon /> },
  { key: 'tasks', label: '任务总览', icon: <AssignmentOutlinedIcon /> },
  { key: 'users', label: '用户管理', icon: <PeopleOutlineIcon /> },
  { key: 'models', label: '模型管理', icon: <SmartToyOutlinedIcon /> },
  { key: 'words', label: '敏感词库', icon: <GppGoodOutlinedIcon /> },
  { key: 'templates', label: '模板库', icon: <FolderOpenOutlinedIcon /> },
];

export default function App() {
  const [authed, setAuthed] = useState(!!getStoredUser());
  const [checking, setChecking] = useState(true);
  const [page, setPage] = useState('stats');
  const [user, setUser] = useState(getStoredUser());
  const [anchor, setAnchor] = useState(null);
  const [tasks, setTasks] = useState([]);

  useEffect(() => {
    if (!getStoredUser()) { setChecking(false); return; }
    api.me()
      .then((d) => { setUser(d.user); setAuthed(true); })
      .catch(() => { clearAuth(); setUser(null); setAuthed(false); })
      .finally(() => setChecking(false));
  }, []);

  // 右侧面板用的最新任务（任务列表接口，顺便给 SidePanel 提供数据）
  useEffect(() => {
    if (!authed) return;
    const load = () => api.listTasks().then((d) => setTasks(d.tasks || [])).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [authed]);

  const handleLogin = (u) => { setUser(u); setAuthed(true); setPage('stats'); };
  const handleLogout = () => { clearAuth(); setUser(null); setAuthed(false); };

  if (checking) return null;
  if (!authed) return <LoginPage onLogin={handleLogin} />;

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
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
        {/* 品牌 */}
        <Toolbar sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.2 }}>
          <Box sx={{
            width: 32, height: 32, borderRadius: 2,
            background: 'linear-gradient(135deg, #F97316 0%, #EA580C 100%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontWeight: 800, color: '#FFFFFF', fontSize: 16,
          }}>J</Box>
          <Box>
            <Typography sx={{ fontWeight: 800, fontSize: 16, color: 'sidebar.text', lineHeight: 1.1 }}>JAI-work</Typography>
            <Typography sx={{ fontSize: 11, color: 'sidebar.textMuted', lineHeight: 1.2 }}>业务中台</Typography>
          </Box>
        </Toolbar>
        <Divider sx={{ borderColor: 'sidebar.border' }} />

        {/* 菜单 */}
        <List sx={{ pt: 1.5, px: 1 }}>
          {MENUS.map((m) => {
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
                <ListItemIcon>{m.icon}</ListItemIcon>
                <ListItemText primary={m.label}
                  primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500 }} />
              </ListItemButton>
            );
          })}
        </List>

        {/* 底部快捷入口 */}
        <Box sx={{ mt: 'auto', p: 2, borderTop: '1px solid', borderColor: 'sidebar.border' }}>
          <ListItemButton sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }} onClick={() => window.open('http://localhost:5175/', '_blank')}>
            <ListItemIcon><RocketLaunchOutlinedIcon /></ListItemIcon>
            <ListItemText primary="用户端" primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
          <ListItemButton onClick={handleLogout} sx={{
            borderRadius: 2, px: 1.5, color: 'sidebar.textMuted',
            '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
            '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
          }}>
            <ListItemIcon><LogoutIcon /></ListItemIcon>
            <ListItemText primary="退出登录" primaryTypographyProps={{ fontSize: 13 }} />
          </ListItemButton>
        </Box>
      </Drawer>

      {/* 主区（米色背景） */}
      <Box component="main" sx={{ flexGrow: 1, p: { xs: 2.5, md: 3.5 }, maxWidth: 1280, mx: 'auto', width: '100%' }}>
        {/* 顶栏（页面标题 + 用户头像） */}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
              <Box>
                <Typography variant="h5" sx={{ fontWeight: 800, color: 'text.primary' }}>
                  {MENUS.find((m) => m.key === page)?.label || 'JAI 业务中台'}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  平台运营管理 · 共管 {tasks.length} 个任务
                </Typography>
              </Box>
              <IconButton onClick={(e) => setAnchor(e.currentTarget)} sx={{ p: 0.5 }}>
                <Avatar sx={{ width: 38, height: 38, bgcolor: 'primary.main', fontSize: 15, fontWeight: 700 }}>
                  {(user?.nickname || user?.username || '管').slice(0, 1)}
                </Avatar>
              </IconButton>
              <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}
                transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}>
                <MenuItem disabled sx={{ minWidth: 160 }}>
                  {user?.nickname || user?.username}
                </MenuItem>
                <MenuItem onClick={handleLogout}>
                  <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
                  退出登录
                </MenuItem>
              </Menu>
            </Box>

        {page === 'stats' && <StatsPage />}
        {page === 'tasks' && <TasksPage />}
        {page === 'users' && <UsersPage />}
        {page === 'models' && <ModelsPage />}
        {page === 'words' && <WordsPage />}
        {page === 'templates' && <TemplatesPage />}
      </Box>

      {/* 右侧辅助面板 */}
      <SidePanel user={user} onNavigate={setPage} tasks={tasks} />
    </Box>
  );
}