var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// jai-work-v2.0/terminal/src/theme.js
var theme_exports = {};
__export(theme_exports, {
  MODE_KEY: () => MODE_KEY,
  default: () => theme_default,
  getInitialMode: () => getInitialMode,
  makeTheme: () => makeTheme,
  storeMode: () => storeMode
});
module.exports = __toCommonJS(theme_exports);

// jai-work-v1.0/shared/theme/index.js
var import_styles = require("@mui/material/styles");
var FONT_FAMILY = [
  "-apple-system",
  "BlinkMacSystemFont",
  '"Segoe UI"',
  '"PingFang SC"',
  '"Microsoft YaHei"',
  '"Helvetica Neue"',
  "Arial",
  "sans-serif"
].join(",");
var MONO_FAMILY = [
  "Consolas",
  '"Cascadia Mono"',
  "ui-monospace",
  '"SF Mono"',
  "Menlo",
  '"Liberation Mono"',
  '"DejaVu Sans Mono"',
  "monospace"
].join(",");
function createModeStore(storageKey) {
  const getInitialMode2 = () => {
    try {
      return localStorage.getItem(storageKey) === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  };
  const storeMode2 = (mode) => {
    try {
      localStorage.setItem(storageKey, mode === "dark" ? "dark" : "light");
    } catch {
    }
  };
  return { getInitialMode: getInitialMode2, storeMode: storeMode2 };
}
function createAppTheme({ mode, palette: palette2, components: components2 = {}, shape = { borderRadius: 12 }, typography = {} }) {
  const dark = mode === "dark";
  return (0, import_styles.createTheme)({
    palette: { mode, ...palette2 },
    shape,
    typography: {
      fontFamily: FONT_FAMILY,
      h5: { fontWeight: 700 },
      h6: { fontWeight: 600 },
      button: { textTransform: "none", fontWeight: 600 },
      ...typography
    },
    components: {
      // 全局滚动条统一浅灰（浅色米调浅灰 / 深色暖灰，Firefox 用 scrollbar-color 兜底）
      // —— 两端逐字节相同，故收进公共层
      MuiCssBaseline: {
        styleOverrides: {
          "*": { scrollbarWidth: "thin", scrollbarColor: `${dark ? "#4A443A" : "#D8D2C4"} transparent` },
          "::-webkit-scrollbar": { width: 8, height: 8 },
          "::-webkit-scrollbar-track": { background: "transparent" },
          "::-webkit-scrollbar-thumb": { background: dark ? "#4A443A" : "#D8D2C4", borderRadius: 8 },
          "::-webkit-scrollbar-thumb:hover": { background: dark ? "#5C5546" : "#BFB8A8" }
        }
      },
      ...components2
    }
  });
}

// jai-work-v2.0/terminal/src/theme.js
var MODE_KEY = "jai_term_mode";
var { getInitialMode, storeMode } = createModeStore(MODE_KEY);
function palette(dark) {
  return {
    // 主色（用户 2026-10-14 指定）：#33CCCC —— 所有主色按钮（contained / outlined / text）、
    // Chip color="primary"、选中态与主色图标均跟随此值
    primary: { main: "#33CCCC", light: "#5CD6D6", dark: "#29A3A3", contrastText: "#FFFFFF" },
    secondary: { main: "#14B8A6", light: "#2DD4BF", dark: "#0F766E" },
    background: { default: dark ? "#171512" : "#FAF7F1", paper: dark ? "#211E1A" : "#FFFFFF" },
    text: { primary: dark ? "#F4F2EE" : "#1F2937", secondary: dark ? "#A8A29E" : "#6B7280" },
    success: { main: dark ? "#4ADE80" : "#15803D" },
    error: { main: dark ? "#F87171" : "#DC2626" },
    rose: { main: dark ? "#F2A2B0" : "#FF6633" },
    warning: { main: dark ? "#FBBF24" : "#D97706" },
    info: { main: dark ? "#60A5FA" : "#2563EB" },
    sidebar: {
      bg: "#1F2937",
      bgHover: "#374151",
      bgActive: "#F97316",
      text: "#F9FAFB",
      textMuted: "#9CA3AF",
      border: "#374151"
    }
  };
}
function components(dark) {
  return {
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 9, padding: "6px 18px" },
        contained: { boxShadow: "none", "&:hover": { boxShadow: "none" }, "&:focus-visible": { boxShadow: "none" } },
        outlined: { borderRadius: 9, padding: "5px 17px" }
      }
    },
    MuiPaper: {
      styleOverrides: {
        root: { borderRadius: 14, backgroundImage: "none" },
        outlined: {
          border: `1px solid ${dark ? "#38332B" : "#F0E8DA"}`,
          boxShadow: dark ? "none" : "0 1px 2px rgba(31,41,55,0.04)"
        }
      }
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 14,
          backgroundImage: "none",
          border: `1px solid ${dark ? "#38332B" : "#F0E8DA"}`,
          boxShadow: dark ? "none" : "0 1px 2px rgba(31,41,55,0.04)"
        }
      }
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          fontWeight: 700,
          backgroundColor: dark ? "#2A261F" : "#F8F2E5",
          color: dark ? "#A8A29E" : "#6B7280",
          borderBottom: `1px solid ${dark ? "#38332B" : "#F0E8DA"}`
        },
        root: { borderBottom: `1px solid ${dark ? "#38332B" : "#F0E8DA"}` }
      }
    },
    MuiAppBar: { styleOverrides: { root: { boxShadow: "none" } } },
    MuiDrawer: { styleOverrides: { paper: { backgroundImage: "none" } } },
    MuiChip: {
      styleOverrides: {
        // 与 v1.0 业务中台同款（圆角 8 / 字重 500 / 三种 filled 变体），差异仅在 primary 色值
        root: { fontWeight: 500, borderRadius: 8 },
        filledPrimary: { backgroundColor: "#33CCCC", color: "#FFFFFF" },
        filledSecondary: { backgroundColor: "#14B8A6", color: "#FFFFFF" },
        filled: { backgroundColor: dark ? "#3A362E" : "#F4ECD9", color: dark ? "#E7E5E4" : "#1F2937" }
      }
    },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 14 } } },
    MuiTextField: { defaultProps: { size: "small" } },
    MuiInputLabel: {
      styleOverrides: { root: { color: dark ? "#6B6560" : "#A8A29E", "&.Mui-focused": { color: "primary.main" } } }
    },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: "#1F2937", fontSize: 12, padding: "6px 10px" } } }
  };
}
function makeTheme(mode) {
  const dark = mode === "dark";
  return createAppTheme({
    mode,
    palette: palette(dark),
    components: components(dark),
    typography: { h6: { fontWeight: 700 } }
  });
}
var theme_default = makeTheme("light");
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  MODE_KEY,
  getInitialMode,
  makeTheme,
  storeMode
});
