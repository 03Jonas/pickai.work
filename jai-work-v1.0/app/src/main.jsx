import React, { useState, useMemo } from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { makeTheme, getInitialMode, storeMode } from './theme';
import App from './App';
import ErrorBoundary from '@shared/components/ErrorBoundary';

// 开发期：theme.js 改动后整页重载。
// 原因：主题对象由 useMemo 按 [mode] 缓存，模块热替换不会重建它 → 只改主题时页面上看不到变化，
// 必须整页刷新才生效。这里显式接管，改完主题自动重载，避免"改了没反应"。
if (import.meta.hot) {
  import.meta.hot.accept('./theme', () => window.location.reload());
}

// 开发标记：从 dev server 探针取"服务启动时刻"。与重启时间对不上 = 浏览器拿了旧代码。
// （对应 vite.config.js 里的 jai-dev-stamp 中间件，仅开发期存在）
if (import.meta.env.DEV) {
  fetch('/__stamp', { cache: 'no-store' })
    .then((r) => r.json())
    .then((d) => {
      window.__JAI_STAMP__ = d.start;
      console.log(`[JAI] dev server 启动于 ${d.start}（页面上显示的时间与它不一致 = 拿到旧代码）`);
    })
    .catch(() => {});
}

// 主题模式状态提升到根：切换 → 重算主题 + 持久化（刷新/再次访问保持上次选择）
function Root() {
  const [mode, setMode] = useState(getInitialMode);
  const toggleMode = () => setMode((m) => {
    const next = m === 'light' ? 'dark' : 'light';
    storeMode(next);
    return next;
  });
  const theme = useMemo(() => makeTheme(mode), [mode]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {/* 顶层兜底：任何未捕获的渲染异常都出错误页（ERR-RENDER），不再白屏 */}
      <ErrorBoundary fullHeight>
        <App mode={mode} onToggleMode={toggleMode} />
      </ErrorBoundary>
    </ThemeProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
