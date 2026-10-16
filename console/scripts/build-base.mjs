/**
 * 中台基路径（base）唯一判定源
 * —— vite.config.js 与构建产物自检脚本共同引用，避免「默认值」与「校验值」
 *    各写一份导致判定漂移。
 *
 * 【背景 / 为什么要有这个文件】
 *   中台在实例内恒挂 /admin/ 子路径（用户端占 /u/，见对外地址方案设计说明）。
 *   2026-10-11 部署时，本地裸跑 `npm run build`（未传 VITE_BASE）→ 产物引用
 *   /assets/*（缺前缀）→ 上传后中台整站白屏。
 *   隐患点在于：错误的 index.html 本身「看起来正常」，不报错、不告警，只在
 *   线上表现为资源 404 —— 极易漏检。故把 /admin/ 固化为「构建期默认值」，
 *   不再依赖人工记得传参，并在构建收尾自动断言。
 *
 * 【2026-10-15 变更】基路径由 `/jaios/` 改为 `/admin/`（第三版对外地址方案：
 *   实例内 `/` 入口页、`/u` 用户端、`/admin/` 中台；⛔ 弃用 `/jaios/`）。
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/** 生产构建默认基路径（= 中台在实例内的部署位置） */
export const BUILD_BASE = '/admin/';

/** 开发服务基路径（本地 vite dev 走根路径） */
export const DEV_BASE = '/';

/**
 * 解析本次生效的基路径。
 * 优先级：显式 VITE_BASE 覆盖 > 构建期默认 /admin/ > 开发 /
 *
 * @param {'build'|'serve'} command vite 命令（defineConfig 回调参数）
 * @returns {string} 形如 '/admin/' 或 '/'
 */
export function resolveBase(command) {
  const raw = process.env.VITE_BASE;
  if (raw) {
    // 防御：Windows Git Bash(MSYS) 会把 `/admin/` 这类以 / 开头的值「路径转换」成
    // D:/.../PortableGit/admin/ —— 一旦写进产物就是引用本机绝对路径，比缺前缀更糟。
    // 故只接受形如 / 开头的合法绝对路径；污染值直接忽略并回落到默认值。
    if (raw.startsWith('/') && !raw.includes(':')) return raw;
    console.warn(`[jai-work] 忽略非法 VITE_BASE="${raw}"（应为 / 开头的绝对路径）→ 回落默认值`);
  }
  return command === 'build' ? BUILD_BASE : DEV_BASE;
}

/**
 * 校验 dist/index.html 里的本地绝对资源引用是否与期望基路径一致。
 *
 * @param {string} distDir 产物目录（绝对路径）
 * @param {string} base 期望基路径，如 '/admin/'
 * @returns {string[]} 违规引用列表；空数组 = 通过
 */
export function findBaseMismatches(distDir, base) {
  const indexPath = path.join(distDir, 'index.html');
  if (!existsSync(indexPath)) return [`未找到产物入口：${indexPath}`];

  const html = readFileSync(indexPath, 'utf8');
  // 抓取 <script src="/..."> / <link href="/..."> 形式的本地绝对引用
  const refs = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map((m) => m[1]);

  const prefix = base.endsWith('/') ? base : `${base}/`;
  return refs.filter((ref) => {
    // 后端静态资源（品牌 logo 等，走 /api/uploads）不参与前端基路径，跳过
    if (ref.startsWith('/api/')) return false;
    // base 为根路径时 prefix = '/'，任何绝对路径都合格（无前缀要求）
    return !ref.startsWith(prefix);
  });
}
