import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const ROOT = import.meta.dirname;
// 共享代码层在业务端仓库里（决策：v2.0 只装终端平台，业务代码留在 v1.0，不复制）
const V1 = path.resolve(ROOT, '../../jai-work-v1.0');

export default defineConfig({
  plugins: [react()],
  resolve: {
    // 复用 v1.0 的公共层（组件 / hooks / 主题 / i18n / api 工厂）——防 UI 漂移
    alias: { '@shared': path.resolve(V1, 'shared') },
    // shared/ 在两端目录之外，其 bare import（@mui/* 等）默认解析不到本端 node_modules；
    // dedupe 强制统一从本端根解析，同时保证 React 单实例
    dedupe: ['react', 'react-dom', '@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
  },
  server: {
    port: 5181,
    host: true,
    // 本机 chokidar 文件事件不可靠 → 轮询（与 v1.0 两端同款）
    watch: { usePolling: true, interval: 400 },
    // 终端前端 :5181 → 终端后端 :3200（与 nginx 同源部署同构）
    proxy: {
      '/api': { target: 'http://localhost:3200', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/@mui/') || id.includes('/@emotion/')) return 'mui';
          if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) return 'react';
          return 'vendor';
        },
      },
    },
  },
});
