import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(() => {
  // 开发探针：dev server 启动时刻（本地时间）。页面显示它，与服务重启时间对不上 = 拿到了旧代码。
  const _d = new Date();
  const _p = (n) => String(n).padStart(2, '0');
  const DEV_START = `${_d.getFullYear()}-${_p(_d.getMonth() + 1)}-${_p(_d.getDate())} ${_p(_d.getHours())}:${_p(_d.getMinutes())}:${_p(_d.getSeconds())}`;
  return {
    plugins: [
      react(),
      {
        name: 'jai-dev-stamp',
        configureServer(server) {
          server.middlewares.use('/__stamp', (_req, res) => {
            res.setHeader('content-type', 'application/json; charset=utf-8');
            res.setHeader('cache-control', 'no-store');
            res.end(JSON.stringify({ start: DEV_START }));
          });
        },
      },
    ],
    server: {
      port: 5175,
      host: true,
      // 本机文件监听（chokidar fs 事件）不可靠：改完文件常常不触发失效，dev server 会一直吐旧模块，
      // 表现为"改了代码、浏览器刷新也看不到"。改用轮询，慢一点但确定生效。
      watch: { usePolling: true, interval: 400 },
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
  };
});
