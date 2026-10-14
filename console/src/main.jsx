import React, { useState, useMemo } from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { makeTheme, getInitialMode, storeMode } from './theme';
import App from './App';
import ErrorBoundary from '@shared/components/ErrorBoundary';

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
