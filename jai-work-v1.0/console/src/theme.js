/**
 * JAI-work 业务中台 · MUI 主题工厂（正常/浅色 与 深夜/深色 双模式）
 * 深色侧栏 + 米色背景（浅色）/ 暖黑背景（深色）+ 青色操作主色 #06B6D4
 */
import { createTheme } from '@mui/material/styles';

// 模式持久化 key（localStorage；默认浅色）
export const MODE_KEY = 'jai_console_mode';

export function getInitialMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'dark' ? 'dark' : 'light';
  } catch { return 'light'; }
}

export function storeMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode === 'dark' ? 'dark' : 'light'); } catch { /* 忽略 */ }
}

export function makeTheme(mode) {
  const dark = mode === 'dark';
  return createTheme({
    palette: {
      mode,
      primary: { main: '#06B6D4', light: '#22D3EE', dark: '#0891B2', contrastText: '#FFFFFF' }, // 青（操作按钮主色，cyan-500；文字固定白色）
      secondary: { main: '#14B8A6', light: '#2DD4BF', dark: '#0F766E' },     // 青绿（次级）
      background: { default: dark ? '#171512' : '#FAF7F1', paper: dark ? '#211E1A' : '#FFFFFF' }, // 米色背景 / 暖黑背景
      text: { primary: dark ? '#F4F2EE' : '#1F2937', secondary: dark ? '#A8A29E' : '#6B7280' },
      success: { main: dark ? '#4ADE80' : '#15803D' },  // 绿（成功态；浅色配套浅绿 #DCFCE7）
      error: { main: dark ? '#F87171' : '#DC2626' },
      // 柔和玫瑰红：仅用于数据可视化的「失败」占比（如工作台状态构成条、失败原因条），
      // 高饱和正红在大面积色块上刺眼；错误提示/删除按钮等仍走 error。
      rose: { main: dark ? '#F2A2B0' : '#E8798F' },
      warning: { main: dark ? '#FBBF24' : '#D97706' },
      info: { main: dark ? '#60A5FA' : '#2563EB' },
      sidebar: {
        bg: '#1F2937',          // 深色侧栏背景（两种模式保持一致，本身就是深色）
        bgHover: '#374151',
        bgActive: '#F97316',    // 选中态橙色高亮
        text: '#F9FAFB',
        textMuted: '#9CA3AF',
        border: '#374151',
      },
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: [
        '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"PingFang SC"',
        '"Microsoft YaHei"', '"Helvetica Neue"', 'Arial', 'sans-serif',
      ].join(','),
      h5: { fontWeight: 700 },
      h6: { fontWeight: 700 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      // 全局滚动条统一浅灰（浅色米调浅灰 / 深色暖灰，Firefox 用 scrollbar-color 兜底）
      MuiCssBaseline: {
        styleOverrides: {
          '*': { scrollbarWidth: 'thin', scrollbarColor: `${dark ? '#4A443A' : '#D8D2C4'} transparent` },
          '::-webkit-scrollbar': { width: 8, height: 8 },
          '::-webkit-scrollbar-track': { background: 'transparent' },
          '::-webkit-scrollbar-thumb': { background: dark ? '#4A443A' : '#D8D2C4', borderRadius: 8 },
          '::-webkit-scrollbar-thumb:hover': { background: dark ? '#5C5546' : '#BFB8A8' },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: { borderRadius: 9, padding: '6px 18px' },
          // 所有实心按钮（不分色）一律无投影/发光，杜绝模糊感
          contained: { boxShadow: 'none', '&:hover': { boxShadow: 'none' }, '&:focus-visible': { boxShadow: 'none' } },
          outlined: { borderRadius: 9 },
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
        styleOverrides: {
          root: { boxShadow: 'none' },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: { backgroundImage: 'none' },
        },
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
        styleOverrides: {
          paper: { borderRadius: 14 },
        },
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
    },
  });
}

export default makeTheme('light');
