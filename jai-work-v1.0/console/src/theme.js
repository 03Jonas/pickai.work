/**
 * JAI-work 业务中台 · MUI 主题（参考 Workplace 设计：橙色主调 + 米色背景 + 深色侧栏）
 */
import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#F97316', light: '#FB923C', dark: '#EA580C' },       // 橙（品牌主色）
    secondary: { main: '#14B8A6', light: '#2DD4BF', dark: '#0F766E' },     // 青绿（次级）
    background: { default: '#FAF7F1', paper: '#FFFFFF' },                 // 米色背景
    text: { primary: '#1F2937', secondary: '#6B7280' },
    success: { main: '#16A34A' },
    error: { main: '#DC2626' },
    warning: { main: '#D97706' },
    info: { main: '#2563EB' },
    sidebar: {
      bg: '#1F2937',          // 深色侧栏背景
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
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 10, padding: '6px 18px' },
        containedPrimary: { boxShadow: 'none', '&:hover': { boxShadow: '0 2px 6px rgba(249,115,22,0.32)' } },
        outlined: { borderRadius: 10 },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: { borderRadius: 14, backgroundImage: 'none' },
        outlined: { border: '1px solid #F0E8DA', boxShadow: '0 1px 2px rgba(31,41,55,0.04)' },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: { borderRadius: 14, backgroundImage: 'none', border: '1px solid #F0E8DA', boxShadow: '0 1px 2px rgba(31,41,55,0.04)' },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: { fontWeight: 700, backgroundColor: '#F8F2E5', color: '#6B7280', borderBottom: '1px solid #F0E8DA' },
        root: { borderBottom: '1px solid #F0E8DA' },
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
        filledPrimary: { backgroundColor: '#F97316', color: '#FFFFFF' },
        filledSecondary: { backgroundColor: '#14B8A6', color: '#FFFFFF' },
        filled: { backgroundColor: '#F4ECD9', color: '#1F2937' },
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
    MuiTooltip: {
      styleOverrides: {
        tooltip: { backgroundColor: '#1F2937', fontSize: 12, padding: '6px 10px' },
      },
    },
  },
});

export default theme;