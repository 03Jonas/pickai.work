/**
 * pickai.work 业务中台 · MUI 主题（正常/浅色 与 深夜/深色 双模式）
 * 深色侧栏 + 米色背景（浅色）/ 暖黑背景（深色）+ 青色操作主色 #06B6D4
 * createTheme 骨架、字体栈与滚动条样式在公共层 @shared/theme；本文件只声明本端调色板与组件覆盖。
 */
import { createAppTheme, createModeStore } from '@shared/theme';

// 模式持久化 key（localStorage；默认浅色）
export const MODE_KEY = 'jai_console_mode';
export const { getInitialMode, storeMode } = createModeStore(MODE_KEY);

// 调色板（中台：青主色 + 深色侧栏 + 米色/暖黑背景）
function palette(dark) {
  return {
    primary: { main: '#06B6D4', light: '#22D3EE', dark: '#0891B2', contrastText: '#FFFFFF' }, // 青（操作按钮主色，cyan-500；文字固定白色）
    secondary: { main: '#14B8A6', light: '#2DD4BF', dark: '#0F766E' }, // 青绿（次级）
    background: { default: dark ? '#171512' : '#FAF7F1', paper: dark ? '#211E1A' : '#FFFFFF' }, // 米色背景 / 暖黑背景
    text: { primary: dark ? '#F4F2EE' : '#1F2937', secondary: dark ? '#A8A29E' : '#6B7280' },
    success: { main: dark ? '#4ADE80' : '#15803D' }, // 绿（成功态；浅色配套浅绿 #DCFCE7）
    error: { main: dark ? '#F87171' : '#DC2626' },
    // 「失败」可视化专用色（工作台状态构成条、失败原因条）：
    // 错误提示/删除按钮等仍走 error，不共用此色。
    rose: { main: dark ? '#F2A2B0' : '#FF6633' },
    warning: { main: dark ? '#FBBF24' : '#D97706' },
    info: { main: dark ? '#60A5FA' : '#2563EB' },
    sidebar: {
      bg: '#1F2937', // 深色侧栏背景（两种模式保持一致，本身就是深色）
      bgHover: '#374151',
      bgActive: '#F97316', // 选中态橙色高亮
      text: '#F9FAFB',
      textMuted: '#9CA3AF',
      border: '#374151',
    },
  };
}

// 本端特有组件覆盖（滚动条等公共部分由 @shared/theme 提供）
function components(dark) {
  return {
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 9, padding: '6px 18px' },
        // 所有实心按钮（不分色）一律无投影/发光，杜绝模糊感
        contained: { boxShadow: 'none', '&:hover': { boxShadow: 'none' }, '&:focus-visible': { boxShadow: 'none' } },
        // 线框按钮上下各多 1px 边框（实心没有）→ padding 各减 1px 做补偿，
        // 否则线框会比实心高出 2px（2026-10-08 用户反馈：工具行里线框按钮比实心大一圈）
        outlined: { borderRadius: 9, padding: '5px 17px' },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: { borderRadius: 14, backgroundImage: 'none' },
        outlined: {
          border: `1px solid ${dark ? '#38332B' : '#F0E8DA'}`,
          boxShadow: dark ? 'none' : '0 1px 2px rgba(31,41,55,0.04)',
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 14, backgroundImage: 'none',
          border: `1px solid ${dark ? '#38332B' : '#F0E8DA'}`,
          boxShadow: dark ? 'none' : '0 1px 2px rgba(31,41,55,0.04)',
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          fontWeight: 700,
          backgroundColor: dark ? '#2A261F' : '#F8F2E5',
          color: dark ? '#A8A29E' : '#6B7280',
          borderBottom: `1px solid ${dark ? '#38332B' : '#F0E8DA'}`,
        },
        root: { borderBottom: `1px solid ${dark ? '#38332B' : '#F0E8DA'}` },
      },
    },
    MuiAppBar: {
      styleOverrides: { root: { boxShadow: 'none' } },
    },
    MuiDrawer: {
      styleOverrides: { paper: { backgroundImage: 'none' } },
    },
    MuiChip: {
      styleOverrides: {
        root: { fontWeight: 500, borderRadius: 8 },
        filledPrimary: { backgroundColor: '#06B6D4', color: '#FFFFFF' },
        filledSecondary: { backgroundColor: '#14B8A6', color: '#FFFFFF' },
        filled: { backgroundColor: dark ? '#3A362E' : '#F4ECD9', color: dark ? '#E7E5E4' : '#1F2937' },
      },
    },
    MuiDialog: {
      styleOverrides: { paper: { borderRadius: 14 } },
    },
    MuiTextField: {
      defaultProps: { size: 'small' },
    },
    // 输入框标题（label）统一更浅灰；聚焦时仍跟随主题主色
    MuiInputLabel: {
      styleOverrides: {
        root: { color: dark ? '#6B6560' : '#A8A29E', '&.Mui-focused': { color: 'primary.main' } },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: { backgroundColor: '#1F2937', fontSize: 12, padding: '6px 10px' },
      },
    },
  };
}

export function makeTheme(mode) {
  const dark = mode === 'dark';
  return createAppTheme({
    mode,
    palette: palette(dark),
    components: components(dark),
    // 中台标题字重比用户端更重
    typography: { h6: { fontWeight: 700 } },
  });
}

export default makeTheme('light');
