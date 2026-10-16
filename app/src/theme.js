/**
 * pickai.work 用户端 · MUI 主题（正常/浅色 与 深夜/深色 双模式，品牌主色：活力橙）
 * createTheme 骨架、字体栈与滚动条样式在公共层 @shared/theme；本文件只声明本端调色板与组件覆盖。
 */
import { createAppTheme, createModeStore } from '@shared/theme';

// 模式持久化 key（localStorage；默认浅色）
export const MODE_KEY = 'jai_app_mode';
export const { getInitialMode, storeMode } = createModeStore(MODE_KEY);

// 调色板（用户端：活力橙主色 + 青绿次色）
function palette(dark) {
  return {
    // contrastText 固定白色：#FF6633/#22B8A6 亮度较高，MUI 自动对比会选黑字，实心按钮/Chip 统一白字
    primary: { main: '#FF6633', light: '#FF8A57', dark: '#E64D1F', contrastText: '#FFFFFF' },
    secondary: { main: '#22B8A6', light: '#4FD0C0', contrastText: '#FFFFFF' },
    background: { default: dark ? '#111418' : '#F5F7FB', paper: dark ? '#1A1E25' : '#FFFFFF' },
    text: { primary: dark ? '#F3F4F6' : '#1F2937', secondary: dark ? '#9CA3AF' : '#6B7280' },
    // 成功态 = 主题青（与「确认开工/验收交付」同色系；浅色深色统一 #33CCCC，白字）
    success: { main: '#33CCCC', light: '#7FE0E0', dark: '#2BB5B5', contrastText: '#FFFFFF' },
    error: { main: dark ? '#F87171' : '#DC2626' },
    warning: { main: dark ? '#FBBF24' : '#F59E0B' },
  };
}

// 本端特有组件覆盖（滚动条等公共部分由 @shared/theme 提供）
function components(dark) {
  return {
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 10, padding: '8px 20px' },
        // 实心主按钮（确定 / 提交 / 保存类）统一用**品牌橙 #FF6633**（2026-10-09 用户定稿：
        // 确定类 = 橙色实心；取消 / 关闭类走 text 变体，文字色同样是 primary 橙 —— 两者同色系，靠「实心 / 文字」区分主次）
        containedPrimary: {
          boxShadow: 'none',
          // 注意：styleOverrides 是原生 emotion css，不认 sx 的 bgcolor 简写，必须用 background
          background: '#FF6633',
          color: '#fff',
          '&:hover': { boxShadow: 'none', background: '#E64D1F' },
          '&.Mui-disabled': {
            background: dark ? '#2A3038' : '#EEF1F5',
            color: dark ? '#5A626D' : '#9CA3AF',
          },
        },
        // 线框按钮统一**白底**：页面常铺自定义背景图（如验收交付页），透明底会「透出」背景显得没坐实
        // （2026-10-08 用户要求：再做一单等线框按钮都加白底）。深色模式用 paper 色，避免刺眼。
        outlined: {
          backgroundColor: dark ? '#1A1E25' : '#FFFFFF',
          '&:hover': { backgroundColor: dark ? '#232830' : '#F7F9FC' },
          '&.Mui-disabled': { backgroundColor: dark ? '#22262D' : '#F3F5F8' },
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
    MuiChip: { styleOverrides: { root: { fontWeight: 500 } } },
    MuiStepper: { styleOverrides: { root: { backgroundColor: 'transparent' } } },
  };
}

export function makeTheme(mode) {
  const dark = mode === 'dark';
  return createAppTheme({ mode, palette: palette(dark), components: components(dark) });
}

export default makeTheme('light');
