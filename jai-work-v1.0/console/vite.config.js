import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
