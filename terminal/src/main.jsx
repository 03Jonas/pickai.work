/**
 * pickai.work V2.0 终端管理平台 · 前端入口
 * 主题/i18n 的 Provider 都在 App 内部（要支持运行时切换），这里只负责挂载。
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import './i18n'; // 注册 i18n 单例（shared/ 组件依赖它取词）
import App from './App';

createRoot(document.getElementById('root')).render(<App />);
