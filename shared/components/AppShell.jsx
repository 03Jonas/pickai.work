/**
 * pickai.work · 公共层 · 后台应用外壳（业务中台 / 终端平台共用）
 *
 * 结构：左侧深色永久 Drawer（品牌区 + 菜单列表 + 底部入口区）+ 右侧主区
 *      （顶部横幅区 + 页面大标题/副标题 + 右上角动作区 + 页面内容）。
 *
 * 各端只负责"自己的数据与业务节点"，骨架与样式收在本件 —— 侧栏宽度、菜单项选中/hover
 * 样式两端完全一致，避免 UI 漂移。主区宽度由 `maxWidth` 控制：默认 1280 居中（设置/表单类页面），
 * 传 `false` 则撑满可用宽度（列表/表格类页面，避免宽屏两侧留下大片空白）。
 *
 * 用法（放在各端自己的 flex 容器里，本件返回 Fragment）：
 *   <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
 *     <AppShell brand={{...}} menus={...} activeKey={page} onSelect={setPage}
 *       sidebarFooter={<><SidebarItem .../></>} title={...} subtitle={...}>
 *       {页面内容}
 *     </AppShell>
 *     {各端特有浮层 / 右侧面板}
 *   </Box>
 *
 * 注意：本件**不含** CssBaseline（各端 ThemeProvider 层自己管，避免登录页丢 baseline）。
 *
 * @param {number} drawerWidth   侧栏宽度（默认 220，两端统一）
 * @param {number|false} maxWidth 主内容区最大宽度：默认 1280（居中）；传 false = 撑满可用宽度（列表类页面）
 * @param {object} brand         { logo, title, subtitle, fallbackIcon? }；logo 为空时显示 fallbackIcon 方块
 * @param {array}  menus         [{ key, icon, label }]（label 由调用方解析好，如需角标自行拼进 label）
 * @param {string} activeKey     当前菜单 key
 * @param {func}   onSelect      (key) => void
 * @param {node}   sidebarFooter 侧栏底部入口区（不传则不渲染）
 * @param {node}   banners       主区顶部横幅区（不传则不渲染）
 * @param {string} title         页面大标题
 * @param {string} subtitle      页面副标题（不传则不渲染）
 * @param {node}   headerActions 主区右上角动作区（不传则不渲染）
 * @param {node}   children      页面内容
 */
import React from 'react';
import {
  Box, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
  Toolbar, Divider, Typography,
} from '@mui/material';

/** 侧栏底部入口项（两端统一样式：图标 + 小字，hover 提亮） */
export function SidebarItem({ icon, label, onClick }) {
  return (
    <ListItemButton onClick={onClick} sx={{
      borderRadius: '8px', px: 1.5, color: 'sidebar.textMuted',
      '&:hover': { bgcolor: 'sidebar.bgHover', color: 'sidebar.text' },
      '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
    }}>
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText primary={label} primaryTypographyProps={{ fontSize: 13 }} />
    </ListItemButton>
  );
}

export default function AppShell({
  drawerWidth = 220,
  maxWidth = 1280,
  brand = {},
  menus = [],
  activeKey,
  onSelect,
  sidebarFooter,
  banners,
  title,
  subtitle,
  headerActions,
  children,
}) {
  return (
    <>
      {/* 左侧深色导航栏 */}
      <Drawer variant="permanent" sx={{
        width: drawerWidth,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: drawerWidth, boxSizing: 'border-box',
          bgcolor: 'sidebar.bg', color: 'sidebar.text',
          borderRight: 'none',
          // 侧栏纵向三段式：品牌（固定）+ 菜单（独立滚动）+ 底部入口（固定）
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        },
      }}>
        {/* 品牌区 */}
        <Toolbar sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 1.2 }}>
          {brand.logo ? (
            <Box component="img" src={brand.logo} alt="logo"
              sx={{ width: 32, height: 32, borderRadius: '8px', objectFit: 'contain', bgcolor: 'background.paper', flexShrink: 0 }} />
          ) : (
            <Box sx={{
              width: 32, height: 32, borderRadius: '8px', bgcolor: 'primary.main',
              display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0,
            }}>
              {brand.fallbackIcon}
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 800, fontSize: 16, color: 'sidebar.text', lineHeight: 1.1 }} noWrap>
              {brand.title}
            </Typography>
            <Typography sx={{ fontSize: 11, color: 'sidebar.textMuted', lineHeight: 1.2 }} noWrap>
              {brand.subtitle}
            </Typography>
          </Box>
        </Toolbar>
        <Divider sx={{ borderColor: 'sidebar.border' }} />

        {/* 菜单（独占剩余高度并独立滚动） */}
        <List sx={{ pt: 1.5, px: 1, flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {menus.map((m) => {
            const active = activeKey === m.key;
            return (
              <ListItemButton
                key={m.key}
                onClick={() => onSelect(m.key)}
                sx={{
                  borderRadius: '8px', mb: 0.5, px: 1.5,
                  color: active ? 'sidebar.text' : 'sidebar.textMuted',
                  bgcolor: active ? 'sidebar.bgActive' : 'transparent',
                  '&:hover': { bgcolor: active ? 'sidebar.bgActive' : 'sidebar.bgHover', color: 'sidebar.text' },
                  '& .MuiListItemIcon-root': { color: 'inherit', minWidth: 36 },
                }}
              >
                <ListItemIcon>{m.icon}</ListItemIcon>
                <ListItemText primary={m.label} primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500 }} />
              </ListItemButton>
            );
          })}
        </List>

        {/* 底部入口区 */}
        {sidebarFooter && (
          <Box sx={{ mt: 'auto', p: 2, borderTop: '1px solid', borderColor: 'sidebar.border' }}>
            {sidebarFooter}
          </Box>
        )}
      </Drawer>

      {/* 主区（米色背景；整页不滚，滚动收敛在各列表区域内部） */}
      <Box component="main" sx={{
        flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
        width: '100%', p: { xs: 2.5, md: 3.5 },
        // maxWidth=false → 不设上限也不居中，撑满可用宽度（列表类页面）
        ...(maxWidth === false ? {} : { maxWidth, mx: 'auto' }),
      }}>
        {banners}
        <Box sx={{ mb: 3, flexShrink: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h5" sx={{ fontWeight: 800, color: 'text.primary' }}>
              {title}
            </Typography>
            {subtitle && (
              <Typography variant="body2" color="text.secondary">{subtitle}</Typography>
            )}
          </Box>
          {headerActions}
        </Box>
        {children}
      </Box>
    </>
  );
}
