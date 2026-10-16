/**
 * pickai.work 业务中台 · 右侧辅助面板
 * 内容：当前用户卡 + 快捷入口（实时数据：运行中任务/失败任务） + 最近活动（最新 5 条任务）
 * 数据来自 props 的 tasks（由 App 统一 30s 轮询下发）
 */
import React, { useState } from 'react';
import {
  Box, Typography, Avatar, Stack, Chip, Divider, List, ListItem, ListItemAvatar,
  ListItemText, IconButton, CircularProgress, Tooltip, Menu, MenuItem, ListItemIcon,
} from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import LangMenu from '@shared/components/LangMenu';

const QUICK_LINKS = [
  // labelKey：i18n key；taskFilter：点击跳转任务总览时自动应用的状态筛选（与 TasksPage STATUS_FILTERS key 对齐）
  { key: 'tasks', labelKey: 'side_quick_running', color: '#F97316', field: 'running', taskFilter: 'RUNNING' },
  { key: 'tasks', labelKey: 'side_quick_failed', color: '#DC2626', field: 'failed', taskFilter: 'FAILED' },
  { key: 'tasks', labelKey: 'side_quick_waiting', color: '#14B8A6', field: 'waiting', taskFilter: 'READY_FOR_REVIEW' },
  // 注（2026-10-10 用户要求）：原「活跃用户」项已去掉 —— 它统计的是 status='active' 的账号数（≠活跃度），
  // 名字误导且与运营动作无关；后端 totals.activeUsers 保留备用。
];

export default function SidePanel({ user, packageName, onNavigate, tasks, onLogout, onRefresh }) {
  const t = useT();
  const [anchor, setAnchor] = useState(null); // 账号菜单（原主区顶栏头像菜单合并于此）
  const [langAnchor, setLangAnchor] = useState(null); // 语言切换菜单（2026-10-04 由左侧菜单底部迁来）
  // 注（2026-10-10）：此处原有 api.monitor() 的 30s 轮询，只为给「失败任务」计数；
  // 现统计已改为直接按 tasks 算（口径与列表一致，不受 failedRecent 的 slice(0,10) 与忽略过滤影响）
  // → 该轮询失去消费者，已移除（tasks 由 App 统一 30s 轮询下发）。

  const timeAgo = (iso) => {
    if (!iso) return '';
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return t('side_just_now');
    if (m < 60) return t('side_min_ago', { n: m });
    const h = Math.floor(m / 60);
    if (h < 24) return t('side_hour_ago', { n: h });
    return t('side_day_ago', { n: Math.floor(h / 24) });
  };

  // 侧栏统计口径：**按任务列表实际统计**（含已忽略的）——
  // 忽略只用于消掉顶部「最近失败」提醒，不该让这里的数字和列表里看到的条数对不上
  // （2026-10-10 用户反馈：列表里 1 条失败、这里显示 0）。
  // 顶部提醒另用 monitor.failedRecent（那里才排除 ignored），两处口径不同是有意的。
  const counts = {
    running: tasks.filter((t) => ['BUILDING', 'TESTING', 'PACKAGING'].includes(t.status)).length,
    failed: tasks.filter((t) => t.status === 'FAILED').length,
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
          <Tooltip title={t('side_account_menu')} placement="left">
            <IconButton
              onClick={(e) => setAnchor(e.currentTarget)}
              size="small"
              sx={{ p: 0, borderRadius: '50%', '&:hover': { opacity: 0.85 } }}
            >
              <Avatar
                sx={{ bgcolor: '#F97316', width: 42, height: 42, fontSize: 16, fontWeight: 700 }}
                src={user?.avatarUrl || undefined}
                imgProps={{ referrerpolicy: 'no-referrer' }}
              >
                {(user?.nickname || user?.username || '管').slice(0, 1)}
              </Avatar>
            </IconButton>
          </Tooltip>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 14 }} noWrap>
              {user?.nickname || user?.username || t('never_logged')}
            </Typography>
            {/* 账号名下标签：显示**当前实例的套餐名称**（终端下发）；未挂套餐/未下发 → 回落角色名 */}
            <Tooltip title={packageName || ''} placement="left" disableInteractive>
              <Chip
                size="small"
                label={packageName || (user?.role === 'admin' ? t('side_role_admin') : t('side_role_user'))}
                color="primary"
                variant="filled"
                sx={{
                  height: 20, fontSize: 11, mt: 0.25, maxWidth: '100%',
                  '& .MuiChip-label': { px: 1, maxWidth: 128, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                }}
              />
            </Tooltip>
          </Box>
          {/* 语言切换：纯图标（悬停显示语言名），点击展开语言清单 */}
          <Tooltip title={t('side_lang_menu')} placement="left">
            <IconButton size="small" onClick={(e) => setLangAnchor(e.currentTarget)} sx={{ color: 'text.secondary', flexShrink: 0 }}>
              <LanguageOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
        <LangMenu
          anchorEl={langAnchor} open={!!langAnchor} onClose={() => setLangAnchor(null)}
          onChanged={(code) => { api.saveLang(code).catch(() => { /* 保存失败不影响本地切换 */ }); }}
        />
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
            {t('logout')}
          </MenuItem>
        </Menu>
      </Box>

      <Divider />

      {/* 实时数据卡（快捷入口） */}
      <Box sx={{ p: 2 }}>
        <Typography variant="overline" sx={{ color: 'text.secondary', fontSize: 11, letterSpacing: 1 }}>
          {t('side_quick')}
        </Typography>
        <Stack spacing={1} sx={{ mt: 1 }}>
          {QUICK_LINKS.map((q) => (
            <Box key={q.labelKey}
              onClick={() => onNavigate(q.key, q.taskFilter)}
              sx={(t) => ({
                p: 1.2, borderRadius: '14px', cursor: 'pointer',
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
                <Box sx={{ width: 4, height: 16, borderRadius: '999px', bgcolor: q.color }} />
                <Typography variant="body2" sx={{ fontSize: 13 }}>{t(q.labelKey)}</Typography>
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
            {t('side_recent')}
          </Typography>
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={() => onRefresh && onRefresh()} sx={{ p: 0.3 }}>
              <Typography sx={{ fontSize: 16, color: 'text.secondary' }}>↻</Typography>
            </IconButton>
          </Tooltip>
        </Stack>
        {recent.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
            {t('side_no_tasks')}
          </Typography>
        )}
        {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
        <List dense disablePadding>
          {recent.map((row) => {
            const colors = {
              DELIVERED: '#15803D', READY_FOR_REVIEW: '#14B8A6',
              BUILDING: '#2563EB', TESTING: '#6366F1', PACKAGING: '#D97706',
              FAILED: '#DC2626', STOPPED: '#6B7280',
            };
            const c = colors[row.status] || '#6B7280';
            return (
              <ListItem key={row.taskId} disableGutters sx={{ alignItems: 'flex-start', py: 0.5 }}>
                <ListItemAvatar sx={{ minWidth: 32, mt: 0.3 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c, mt: 1 }} />
                </ListItemAvatar>
                <ListItemText
                  primary={<Typography sx={{ fontSize: 13, fontWeight: 600 }} noWrap>{row.projectName}</Typography>}
                  secondary={
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.2 }}>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>
                        {/* 统一取**账号名**（用户端账号已无昵称；nickname 只属于中台账号） */}
                        {row.username || row.nickname || t('never_logged')}
                      </Typography>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>·</Typography>
                      <Typography variant="caption" sx={{ fontSize: 11, color: 'text.secondary' }}>
                        {timeAgo(row.createdAt)}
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
          pickai.work Console · v1.0
        </Typography>
      </Box>
    </Box>
  );
}