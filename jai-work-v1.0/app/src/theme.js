/**
 * JAI-work · S1.1 前端 · MUI 主题（浅色，品牌主色：青蓝）
 * 复用 Kylin 的 MUI 体系经验，保持简洁
 */
import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#4F6BED', light: '#7B90F2', dark: '#3A52C4' },
    secondary: { main: '#22B8A6', light: '#4FD0C0' },
    background: { default: '#F5F7FB', paper: '#FFFFFF' },
    text: { primary: '#1F2937', secondary: '#6B7280' },
    success: { main: '#15803D' },  // 绿（成功态；配套浅绿 #DCFCE7）
    error: { main: '#DC2626' },
    warning: { main: '#F59E0B' },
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
        root: { borderRadius: 16, boxShadow: '0 1px 3px rgba(31,41,55,0.08), 0 8px 24px rgba(31,41,55,0.06)' },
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

export default theme;
