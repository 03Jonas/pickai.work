import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { resolveBase, findBaseMismatches } from './scripts/build-base.mjs';

/**
 * 构建产物基路径自检插件。
 *
 * 中台线上恒挂 /admin/ 子路径；若构建时基路径不对（产物引用 /assets/* 而非
 * /admin/assets/*），上传后整站白屏 —— 而本地产物「看起来是正常的 HTML」，
 * 不报错、不告警，极易漏检。故在 build 收尾自动断言，不匹配直接让 build 失败，
 * 把问题拦在本地，而不是留到线上才发现。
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
          `\n  中台必须部署在 ${base}；请确认未被 VITE_BASE 覆盖。`,
      );
    }
  },
});

export default defineConfig(({ command }) => ({
  plugins: [react(), checkBuildBase()],
  // 基路径：构建期默认 /admin/（中台在实例内的位置），开发服务走 /；显式 VITE_BASE 可覆盖 ——
  // 判定逻辑见 scripts/build-base.mjs（与构建自检共用同一来源，防止两处漂移）
  base: resolveBase(command),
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
}));
