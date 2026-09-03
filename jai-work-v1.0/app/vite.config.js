import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    host: true,
    // 用户端纯前端：/api 转发给独立共享服务（server/，端口 3101）
    proxy: {
      '/api': {
        target: 'http://localhost:3101',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true, // 沙箱构建时临时置 false 绕过清理限制，已构建完成，恢复默认
  },
});
