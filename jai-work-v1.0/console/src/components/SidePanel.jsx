/**
 * JAI-work 业务中台 · 右侧辅助面板
 * 内容：当前用户卡 + 快捷入口（实时数据：运行中任务/失败任务） + 最近活动（最新 5 条任务）
 * 数据来自 api.tasks / api.monitor（每 30s 刷新）
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Avatar, Stack, Chip, Divider, List, ListItem, ListItemAvatar,
  ListItemText, IconButton, CircularProgress, Tooltip, Menu, MenuItem, ListItemIcon,
} from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import { api } from '../api';

const QUICK_LINKS = [
  { key: 'tasks', label: '运行中任务', color: '#F97316', field: 'running' },
  { key: 'tasks', label: '失败任务', color: '#DC2626', field: 'failed' },
  { key: 'tasks', label: '待验收', color: '#14B8A6', field: 'waiting' },
  { key: 'users', label: '活跃用户', color: '#2563EB', field: 'active' },
];

function timeAgo(iso) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export default function SidePanel({ user, onNavigate, tasks, onLogout }) {
  const [monitor, setMonitor] = useState(null);
  const [anchor, setAnchor] = useState(null); // 账号菜单（原主区顶栏头像菜单合并于此）

  const refresh = useCallback(() => {
    api.monitor().then((d) => setMonitor(d.monitor)).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  const counts = {
    running: monitor?.runningTasks?.length ?? 0,
    failed: monitor?.failedRecent?.length ?? 0,
    waiting: tasks.filter((t) => t.status === 'READY_FOR_REVIEW').length,
    active: tasks.filter((t) => t.username).length,
  };

  const recent = tasks.slice(0, 5);

  return (
    <Box sx={{
      width: 280,
      flexShrink: 0,
      bgcolor: 'background.paper',
      borderLeft: '1px solid', borderColor: 'divider',
      height: '100vh',
      overflowY: 'auto',
      position: 'sticky',
      top: 0,
    }}>
      <Box sx={{ p: 2.5 }}>
        {/* 当前用户卡（点头像展开账号菜单：原主区头像的全部功能） */}
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
          <Tooltip title="账号菜单" placement="left">
            <IconButton
              onClick={(e) => setAnchor(e.currentTarget)}
              size="small"
              sx={{ p: 0, borderRadius: '50%', '&:hover': { opacity: 0.85 } }}
            >
              <Avatar sx={{ bgcolor: '#F97316', width: 42, height: 42, fontSize: 16, fontWeight: 700 }}>
                {(user?.nickname || user?.username || '管').slice(0, 1)}
              </Avatar>
            </IconButton>
          </Tooltip>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 14 }} noWrap>
              {user?.nickname || user?.username || '未登录'}
            </Typography>
            <Chip size="small" label={user?.role === 'admin' ? '平台管理员' : '用户'}
              color={user?.role === 'admin' ? 'primary' : 'default'} variant="filled"
              sx={{ height: 20, fontSize: 11 }} />
          </Box>
        </Stack>
        <Menu
          anchorEl={anchor}
          open={!!anchor}
          onClose={() => setAnchor(null)}
          transformOrigin={{ horizontal: 'right', vertical: 'top' }}
          anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
        >
          <MenuItem disabled sx={{ minWidth: 160 }}>
            {user?.nickname || user?.username}
          </MenuItem>
          <MenuItem onClick={() => { setAnchor(null); onLogout?.(); }}>
            <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
            退出登录
          </MenuItem>
        </Menu>
      </Box>

      <Divider />

      {/* 实时数据卡（快捷入口） */}
      <Box sx={{ p: 2 }}>
        <Typography variant="overline" sx={{ color: 'text.secondary', fontSize: 11, letterSpacing: 1 }}>
          实时数据
        </Typography>
        <Stack spacing={1} sx={{ mt: 1 }}>
          {QUICK_LINKS.map((q) => (
            <Box key={q.label}
              onClick={() => onNavigate(q.key)}
              sx={(t) => ({
                p: 1.2, borderRadius: 2, cursor: 'pointer',
                bgcolor: t.palette.mode === 'dark' ? '#26231E' : '#FAF7F1',
                border: '1px solid', borderColor: 'divider',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                '&:hover': {
                  bgcolor: t.palette.mode === 'dark' ? '#3A362E' : '#F4ECD9',
                  borderColor: '#F97316',
                },
                transition: 'all 0.15s',
              })}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 4, height: 16, borderRadius: 1, bgcolor: q.color }} />
                <Typography variant="body2" sx={{ fontSize: 13 }}>{q.label}</Typography>
              </Stack>
              <Typography sx={{ fontWeight: 700, color: q.color }}>{counts[q.field]}</Typography>
            </Box>
          ))}
        </Stack>
      </Box>

      <Divider />

      {/* 最近活动 */}
      <Box sx={{ p: 2 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="overline" sx={{ color: 'text.secondary', fontSize: 11, letterSpacing: 1 }}>
            最近活动
          </Typography>
          <Tooltip title="刷新">
            <IconButton size="small" onClick={refresh} sx={{ p: 0.3 }}>
              <Typography sx={{ fontSize: 16, color: 'text.secondary' }}>↻</Typography>
            </IconButton>
          </Tooltip>
        </Stack>
        {recent.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
            还没有任务
          </Typography>
        )}
        <List dense disablePadding>
          {recent.map((t) => {
            const colors = {
              DELIVERED: '#15803D', READY_FOR_REVIEW: '#14B8A6',
              BUILDING: '#2563EB', TESTING: '#6366F1', PACKAGING: '#D97706',
              FAILED: '#DC2626', STOPPED: '#6B7280',
            };
            const c = colors[t.status] || '#6B7280';
            return (
              <ListItem key={t.taskId} disableGutters sx={{ alignItems: 'flex-start', py: 0.5 }}>
                <ListItemAvatar sx={{ minWidth: 32, mt: 0.3 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c, mt: 1 }} />
                </ListItemAvatar>
                <ListItemText
                  primary={<Typography sx={{ fontSize: 13, fontWeight: 600 }} noWrap>{t.projectName}</Typography>}
                  secondary={
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.2 }}>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>
                        {t.nickname || '未登录'}
                      </Typography>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>·</Typography>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>
                        {timeAgo(t.createdAt)}
                      </Typography>
                    </Stack>
                  }
                />
              </ListItem>
            );
          })}
        </List>
      </Box>

      {/* 版本提示 */}
      <Box sx={{ p: 2, mt: 'auto', textAlign: 'center' }}>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 11 }}>
          JAI-work Console · v1.0
        </Typography>
      </Box>
    </Box>
  );
}