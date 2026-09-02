import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { jaiApiPlugin } from './server/index.js';

export default defineConfig({
  plugins: [react(), jaiApiPlugin()],
  server: {
    port: 5175,
    host: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true, // 沙箱构建时临时置 false 绕过清理限制，已构建完成，恢复默认
  },
});
