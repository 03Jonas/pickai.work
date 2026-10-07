import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// 生产部署基础路径：默认 /（本地开发）；部署到子路径（如 /jaios）时由 deploy.sh 注入 VITE_BASE
const BASE = process.env.VITE_BASE || '/';

export default defineConfig({
  plugins: [react()],
  base: BASE,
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
    // 首屏瘦身：把「体积大且极少变」的依赖拆成独立 chunk —— 主包只留业务代码，
    // 浏览器可长期缓存 vendor（改业务代码后无需重下 MUI/React，首屏字节数与并行下载都改善）。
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
