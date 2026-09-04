import React, { useState, useEffect } from 'react';
import {
  Box, AppBar, Toolbar, Typography, Drawer, List, ListItemButton,
  ListItemIcon, ListItemText, IconButton, CssBaseline, Avatar, Menu, MenuItem,
} from '@mui/material';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import GppGoodOutlinedIcon from '@mui/icons-material/GppGoodOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import { api, getStoredUser, clearAuth } from './api';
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
  const [page, setPage] = useState('tasks');
  const [user, setUser] = useState(getStoredUser());
  const [anchor, setAnchor] = useState(null);

  // 启动校验 token 是否仍有效
  useEffect(() => {
    if (!getStoredUser()) { setChecking(false); return; }
    api.me()
      .then((d) => { setUser(d.user); setAuthed(true); })
      .catch(() => { clearAuth(); setUser(null); setAuthed(false); })
      .finally(() => setChecking(false));
  }, []);

  const handleLogin = (u) => { setUser(u); setAuthed(true); setPage('tasks'); };
  const handleLogout = () => { clearAuth(); setUser(null); setAuthed(false); };

  if (checking) return null;
  if (!authed) return <LoginPage onLogin={handleLogin} />;

  return (
    <Box sx={{ display: 'flex' }}>
      <CssBaseline />
      {/* 顶栏 */}
      <AppBar position="fixed" sx={{ zIndex: (t) => t.zIndex.drawer + 1, bgcolor: '#2A3678' }}>
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow: 1, fontWeight: 700 }}>
            JAI 业务中台
          </Typography>
          <IconButton color="inherit" onClick={(e) => setAnchor(e.currentTarget)}>
            <Avatar sx={{ width: 30, height: 30, bgcolor: '#5B6CBF', fontSize: 14 }}>
              {(user?.nickname || user?.username || '管').slice(0, 1)}
            </Avatar>
          </IconButton>
          <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
            <MenuItem disabled sx={{ minWidth: 160 }}>
              {user?.nickname || user?.username}（{user?.role === 'admin' ? '管理员' : '用户'}）
            </MenuItem>
            <MenuItem onClick={handleLogout}>
              <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
              退出登录
            </MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      {/* 侧边导航 */}
      <Drawer variant="permanent" sx={{
        width: DRAWER_W,
        flexShrink: 0,
        '& .MuiDrawer-paper': { width: DRAWER_W, boxSizing: 'border-box', bgcolor: '#F8F9FD' },
      }}>
        <Toolbar />
        <List sx={{ pt: 2 }}>
          {MENUS.map((m) => (
            <ListItemButton key={m.key} selected={page === m.key} onClick={() => setPage(m.key)}>
              <ListItemIcon>{m.icon}</ListItemIcon>
              <ListItemText primary={m.label} />
            </ListItemButton>
          ))}
        </List>
      </Drawer>

      {/* 主区 */}
      <Box component="main" sx={{ flexGrow: 1, p: 3, mt: 8 }}>
        {page === 'stats' && <StatsPage />}
        {page === 'tasks' && <TasksPage />}
        {page === 'users' && <UsersPage />}
        {page === 'models' && <ModelsPage />}
        {page === 'words' && <WordsPage />}
        {page === 'templates' && <TemplatesPage />}
      </Box>
    </Box>
  );
}
