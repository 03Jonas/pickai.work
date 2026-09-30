/**
 * JAI-work · 公共层 · MUI 主题工厂 + 明暗模式持久化
 *
 * 两端 theme.js 原先各写一遍：createTheme 骨架、字体栈、滚动条 styleOverrides 逐字节相同，
 * 真正有差异的只有「调色板」与「各端特有的 components 覆盖」—— 故收进公共层，两端只传差异。
 *
 * 用法（各端 src/theme.js）：
 *   import { createAppTheme, createModeStore } from '@shared/theme';
 *   export const { getInitialMode, storeMode } = createModeStore('jai_app_mode');
 *   export function makeTheme(mode) { return createAppTheme({ mode, palette: PALETTE, components: COMPONENTS }); }
 */
import { createTheme } from '@mui/material/styles';

// 两端共用的字体栈
const FONT_FAMILY = [
  '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"PingFang SC"',
  '"Microsoft YaHei"', '"Helvetica Neue"', 'Arial', 'sans-serif',
].join(',');

/**
 * 明暗模式持久化（两端只差 storageKey）。
 * @param {string} storageKey 如 'jai_app_mode' / 'jai_console_mode'
 */
export function createModeStore(storageKey) {
  const getInitialMode = () => {
    try { return localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
  };
  const storeMode = (mode) => {
    try { localStorage.setItem(storageKey, mode === 'dark' ? 'dark' : 'light'); } catch { /* 忽略 */ }
  };
  return { getInitialMode, storeMode };
}

/**
 * 建主题。
 * @param {'light'|'dark'} mode
 * @param {object} palette    各端调色板（含 primary/secondary/background/text/... 及自定义扩展色）
 * @param {object} components 各端特有的 MUI 组件覆盖（会与公共的 MuiCssBaseline 合并）
 * @param {object} shape      圆角等形状（默认 borderRadius 12）
 * @param {object} typography 排版覆盖（默认 h5=700 / h6=600，console 传 { h6: { fontWeight: 700 } }）
 */
export function createAppTheme({ mode, palette, components = {}, shape = { borderRadius: 12 }, typography = {} }) {
  const dark = mode === 'dark';
  return createTheme({
    palette: { mode, ...palette },
    shape,
    typography: {
      fontFamily: FONT_FAMILY,
      h5: { fontWeight: 700 },
      h6: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
      ...typography,
    },
    components: {
      // 全局滚动条统一浅灰（浅色米调浅灰 / 深色暖灰，Firefox 用 scrollbar-color 兜底）
      // —— 两端逐字节相同，故收进公共层
      MuiCssBaseline: {
        styleOverrides: {
          '*': { scrollbarWidth: 'thin', scrollbarColor: `${dark ? '#4A443A' : '#D8D2C4'} transparent` },
          '::-webkit-scrollbar': { width: 8, height: 8 },
          '::-webkit-scrollbar-track': { background: 'transparent' },
          '::-webkit-scrollbar-thumb': { background: dark ? '#4A443A' : '#D8D2C4', borderRadius: 8 },
          '::-webkit-scrollbar-thumb:hover': { background: dark ? '#5C5546' : '#BFB8A8' },
        },
      },
      ...components,
    },
  });
}
