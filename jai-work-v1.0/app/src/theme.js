/**
 * JAI-work · S1.1 前端 · MUI 主题工厂（正常/浅色 与 深夜/深色 双模式，品牌主色：活力橙）
 * 复用 Kylin 的 MUI 体系经验，保持简洁
 */
import { createTheme } from '@mui/material/styles';

// 模式持久化 key（localStorage；默认浅色）
export const MODE_KEY = 'jai_app_mode';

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
      // contrastText 固定白色：#FF6633/#22B8A6 亮度较高，MUI 自动对比会选黑字，实心按钮/Chip 统一白字
      primary: { main: '#FF6633', light: '#FF8A57', dark: '#E64D1F', contrastText: '#FFFFFF' },
      secondary: { main: '#22B8A6', light: '#4FD0C0', contrastText: '#FFFFFF' },
      background: { default: dark ? '#111418' : '#F5F7FB', paper: dark ? '#1A1E25' : '#FFFFFF' },
      text: { primary: dark ? '#F3F4F6' : '#1F2937', secondary: dark ? '#9CA3AF' : '#6B7280' },
      success: { main: dark ? '#4ADE80' : '#15803D' },  // 绿（成功态；浅色配套浅绿 #DCFCE7）
      error: { main: dark ? '#F87171' : '#DC2626' },
      warning: { main: dark ? '#FBBF24' : '#F59E0B' },
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: [
        '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"PingFang SC"',
        '"Microsoft YaHei"', '"Helvetica Neue"', 'Arial', 'sans-serif',
      ].join(','),
      h5: { fontWeight: 700 },
      h6: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      // 全局滚动条统一浅灰（浅色米调浅灰 / 深色暖灰，Firefox 用 scrollbar-color 兜底；与中台 theme.js 保持一致）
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
          root: { borderRadius: 10, padding: '8px 20px' },
          // 主操作按钮：品牌橙仅做装饰/描边，实心行动按钮统一用青绿 #33CCCC（更沉稳不抢眼）
          containedPrimary: {
            boxShadow: 'none',
            // 注意：styleOverrides 是原生 emotion css，不认 sx 的 bgcolor 简写，必须用 background
            background: dark ? '#4FD6D6' : '#33CCCC',
            color: '#fff',
            '&:hover': { boxShadow: 'none', background: dark ? '#66DEDE' : '#2BB3B3' },
            '&.Mui-disabled': {
              background: dark ? '#2A3038' : '#EEF1F5',
              color: dark ? '#5A626D' : '#9CA3AF',
            },
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: 16,
            boxShadow: dark
              ? 'none'
              : '0 1px 3px rgba(31,41,55,0.08), 0 8px 24px rgba(31,41,55,0.06)',
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { fontWeight: 500 },
        },
      },
      MuiStepper: {
        styleOverrides: {
          root: { backgroundColor: 'transparent' },
        },
      },
    },
  });
}

export default makeTheme('light');
