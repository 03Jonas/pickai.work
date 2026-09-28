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
      primary: { main: '#FF6633', light: '#FF8A57', dark: '#E64D1F' },
      secondary: { main: '#22B8A6', light: '#4FD0C0' },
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
      MuiButton: {
        styleOverrides: {
          root: { borderRadius: 10, padding: '8px 20px' },
          containedPrimary: { boxShadow: 'none', '&:hover': { boxShadow: 'none' } },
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
