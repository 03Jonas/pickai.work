import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const ROOT = import.meta.dirname;
// 公共层在仓库根：官网只复用 shared/site/（区块 schema + 渲染器），**不引 MUI**
// —— SiteRenderer 输出的是纯 HTML + scoped CSS，所以官网产物极小。
const SHARED = path.resolve(ROOT, '..', 'shared');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@shared': SHARED },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5182,
    host: true,
    watch: { usePolling: true, interval: 400 },
    // 本机开发：官网 :5182 → 终端后端 :3200（与线上 nginx 反代同构）
    // `VITE_API_TARGET` 可覆盖 —— 便于把官网指向另一个终端（如临时实例做联调），默认行为不变
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3200',
        changeOrigin: true,
      },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
