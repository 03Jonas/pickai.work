import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  // 公共层：与用户端共享的组件 / hooks / 工厂（见 shared/README.md）
  resolve: {
    alias: { '@shared': path.resolve(import.meta.dirname, '../shared') },
    // shared/ 位于两端目录之外，其 bare import（@mui/* 等）默认解析不到本端 node_modules；
    // dedupe 强制这些依赖统一从本端根解析，同时保证 React 单实例
    dedupe: ['react', 'react-dom', '@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
  },
  server: {
    port: 5180,
    host: true,
    // 同 app：本机 chokidar 文件事件不可靠 → 改轮询，避免"改了代码刷新看不到"
    watch: { usePolling: true, interval: 400 },
    // 中台纯前端：/api 转发给独立共享服务（server/，端口 3101）
    proxy: {
      '/api': {
        target: 'http://localhost:3101',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
