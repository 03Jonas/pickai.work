/**
 * pickai.work V2.0 终端管理平台 · MUI 主题
 *
 * 与 v1.0 业务中台**同款视觉**（青主色 + 深色侧栏 + 米色背景）——终端平台是管理端，
 * 与中台保持一致可降低「我在哪个端」的认知成本；差异只体现在侧栏品牌与菜单内容。
 * createTheme 骨架、字体栈与滚动条样式在公共层 @shared/theme；本文件只声明本端调色板与组件覆盖。
 */
import { createAppTheme, createModeStore } from '@shared/theme';

export const MODE_KEY = 'jai_term_mode';
export const { getInitialMode, storeMode } = createModeStore(MODE_KEY);

function palette(dark) {
  return {
    // 主色（用户 2026-10-14 指定）：#33CCCC —— 所有主色按钮（contained / outlined / text）、
    // Chip color="primary"、选中态与主色图标均跟随此值
    primary: { main: '#33CCCC', light: '#5CD6D6', dark: '#29A3A3', contrastText: '#FFFFFF' },
    secondary: { main: '#14B8A6', light: '#2DD4BF', dark: '#0F766E' },
    background: { default: dark ? '#171512' : '#FAF7F1', paper: dark ? '#211E1A' : '#FFFFFF' },
    text: { primary: dark ? '#F4F2EE' : '#1F2937', secondary: dark ? '#A8A29E' : '#6B7280' },
    success: { main: dark ? '#4ADE80' : '#15803D' },
    error: { main: dark ? '#F87171' : '#DC2626' },
    rose: { main: dark ? '#F2A2B0' : '#FF6633' },
    warning: { main: dark ? '#FBBF24' : '#D97706' },
    info: { main: dark ? '#60A5FA' : '#2563EB' },
    sidebar: {
      bg: '#1F2937',
      bgHover: '#374151',
      bgActive: '#F97316',
      text: '#F9FAFB',
      textMuted: '#9CA3AF',
      border: '#374151',
    },
  };
}

function components(dark) {
  return {
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 9, padding: '6px 18px' },
        contained: { boxShadow: 'none', '&:hover': { boxShadow: 'none' }, '&:focus-visible': { boxShadow: 'none' } },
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
    MuiAppBar: { styleOverrides: { root: { boxShadow: 'none' } } },
    MuiDrawer: { styleOverrides: { paper: { backgroundImage: 'none' } } },
    MuiChip: {
      styleOverrides: {
        // 与 v1.0 业务中台同款（圆角 8 / 字重 500 / 三种 filled 变体），差异仅在 primary 色值
        root: { fontWeight: 500, borderRadius: 8 },
        filledPrimary: { backgroundColor: '#33CCCC', color: '#FFFFFF' },
        filledSecondary: { backgroundColor: '#14B8A6', color: '#FFFFFF' },
        filled: { backgroundColor: dark ? '#3A362E' : '#F4ECD9', color: dark ? '#E7E5E4' : '#1F2937' },
      },
    },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 14 } } },
    MuiTextField: { defaultProps: { size: 'small' } },
    MuiInputLabel: {
      styleOverrides: { root: { color: dark ? '#6B6560' : '#A8A29E', '&.Mui-focused': { color: 'primary.main' } } },
    },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: '#1F2937', fontSize: 12, padding: '6px 10px' } } },
  };
}

export function makeTheme(mode) {
  const dark = mode === 'dark';
  return createAppTheme({
    mode,
    palette: palette(dark),
    components: components(dark),
    typography: { h6: { fontWeight: 700 } },
  });
}

export default makeTheme('light');
