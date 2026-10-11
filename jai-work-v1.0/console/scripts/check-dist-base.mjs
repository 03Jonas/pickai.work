#!/usr/bin/env node
/**
 * 构建产物基路径自检（CLI）
 * —— 不重新构建，直接检查现有 dist/ 是否引用了正确的 base。
 *
 * 用途：上传/部署前复查。第 7 次部署正是「通检 dist 时才发现本地产物缺
 *       /jaios 前缀」，若当时直接上传就是中台整站白屏。
 *
 * 用法：npm run check:dist        （在 console/ 目录下）
 */
import path from 'node:path';
import { resolveBase, findBaseMismatches } from './build-base.mjs';

const distDir = path.resolve(import.meta.dirname, '..', 'dist');
const base = resolveBase('build');
const offenders = findBaseMismatches(distDir, base);

if (offenders.length) {
  console.error(`[FAIL] 构建产物基路径不匹配（期望 ${base}）：`);
  for (const ref of offenders) console.error(`   · ${ref}`);
  console.error('   修复：在 console/ 目录执行 npm run build（构建期默认基路径已为 /jaios/）');
  process.exit(1);
}

console.log(`[OK] dist/index.html 资源前缀与 ${base} 一致`);
