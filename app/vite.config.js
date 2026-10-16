import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { resolveBase, findBaseMismatches } from './scripts/build-base.mjs';

/**
 * 构建产物基路径自检插件。
 *
 * 用户端在实例内恒挂 /u/ 子路径（与中台 /admin/ 同主机名，见对外地址方案设计说明）；
 * 若构建时基路径不对（产物引用 /assets/* 而非 /u/assets/*），部署后整站白屏 ——
 * 而本地产物「看起来是正常的 HTML」，不报错、不告警，极易漏检。故在 build 收尾
 * 自动断言，不匹配直接让 build 失败，把问题拦在本地。
 */
const checkBuildBase = () => ({
  name: 'jai-work-check-build-base',
  apply: 'build',
  closeBundle() {
    const base = resolveBase('build');
    const offenders = findBaseMismatches(path.resolve(import.meta.dirname, 'dist'), base);
    if (offenders.length) {
      this.error(
        `构建产物基路径不匹配（期望 ${base}）：\n` +
          offenders.map((ref) => `  · ${ref}`).join('\n') +
          `\n  用户端必须部署在 ${base}；请确认未被 VITE_BASE 覆盖。`,
      );
    }
  },
});

export default defineConfig(({ command }) => {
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
      checkBuildBase(),
    ],
    // 基路径：构建期默认 /u/（用户端在实例内的位置），开发服务走 /；显式 VITE_BASE 可覆盖 ——
    // 判定逻辑见 scripts/build-base.mjs（与构建自检共用同一来源，防止两处漂移）
    base: resolveBase(command),
    // 公共层：与业务中台共享的组件 / hooks / 工厂（见 shared/README.md）
    resolve: {
      alias: { '@shared': path.resolve(import.meta.dirname, '../shared') },
      // shared/ 位于两端目录之外，其 bare import（@mui/* 等）默认解析不到本端 node_modules；
      // dedupe 强制这些依赖统一从本端根解析，同时保证 React 单实例
      dedupe: ['react', 'react-dom', '@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
    },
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
  };
});
