/**
 * JAI-work 业务中台 · MUI 主题（浅色，管理端用沉稳蓝紫，与用户端区分）
 */
import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#3A4A9F', light: '#5B6CBF', dark: '#2A3678' },
    secondary: { main: '#0F766E', light: '#14B8A6' },
    background: { default: '#F4F5FA', paper: '#FFFFFF' },
    text: { primary: '#1F2937', secondary: '#6B7280' },
    success: { main: '#16A34A' },
    error: { main: '#DC2626' },
    warning: { main: '#D97706' },
  },
  shape: { borderRadius: 10 },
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
        root: { borderRadius: 8, padding: '6px 16px' },
        containedPrimary: { boxShadow: 'none', '&:hover': { boxShadow: 'none' } },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: { borderRadius: 12, boxShadow: '0 1px 2px rgba(31,41,55,0.05), 0 4px 16px rgba(31,41,55,0.05)' },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: { fontWeight: 700, backgroundColor: '#F8F9FD' },
      },
    },
  },
});

export default theme;
