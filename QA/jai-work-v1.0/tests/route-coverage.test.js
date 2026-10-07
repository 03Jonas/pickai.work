/**
 * QA · 前端接口 ↔ 后端路由 覆盖检查（2026-10-06）
 * 运行：node QA/jai-work-v1.0/tests/route-coverage.test.js
 *
 * 为什么需要：2026-10-06 发现 `POST /admin/modes/:mode/cover` —— admin-api 里 `setWorkflowCover` 已实现并导出、
 * 中台前端 `api.setWorkflowCover` 也在调，但 `index.cjs` **漏注册路由** → 界面报「未知接口 /admin/modes/xxx/cover」。
 * 这类缺口单测 / 构建 / i18n 检查全都抓不到（只有真点到那个按钮才暴露）。本测试做静态比对兜住它。
 *
 * 口径：把两端 `api.js` 里所有 get/post/del 的路径抽出来，逐一在 `server/index.cjs` 里找注册；
 *       index.cjs 的路由写法先归一化（`\/`→`/`、`([^/]+)`→`:X`），并支持 `(lock|unlock)` 这类合并正则。
 * 通过条件：**两端 0 条缺失**。
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../..', 'jai-work-v1.0');
const idxSrc = fs.readFileSync(path.join(ROOT, 'server/index.cjs'), 'utf8');

// index.cjs 路由写法归一化：\/ -> / ；([^/]+) -> :X
const norm = idxSrc
  .replace(/\\\//g, '/')
  .replace(/\(\[\^\/\]\+\)/g, ':X')
  .replace(/\[\^\/\]\+/g, ':X');

/** 抽出 api.js 里 get/post/del 的第一个字符串参数（含模板串，${...} → :X） */
function collectApiPaths(src) {
  const out = new Set();
  for (const m of src.matchAll(/\b(?:get|post|del)\(\s*[`'"]([^`'"]+)[`'"]/g)) {
    // 后端用 pathname 匹配路由，query 参数不是路由的一部分。
    out.add(m[1].replace(/\$\{[^}]*\}/g, ':X').split('?')[0]);
  }
  return [...out].sort();
}

/** 路径是否已在 index.cjs 注册（支持尾段为 (a|b) 合并正则） */
function isRegistered(p) {
  if (norm.includes(p)) return true;
  const i = p.lastIndexOf('/');
  if (i < 0) return false;
  const prefix = p.slice(0, i + 1);
  const tail = p.slice(i + 1);
  const j = norm.indexOf(prefix);
  if (j < 0) return false;
  const after = norm.slice(j + prefix.length, j + prefix.length + 40);
  return after.startsWith('(') && after.includes(tail); // 形如 (lock|unlock)
}

const TARGETS = [
  { name: '中台 console', file: 'console/src/api.js' },
  { name: '用户端 app', file: 'app/src/api.js' },
];

let passed = 0;
function ok(name, fn) {
  try { fn(); passed += 1; console.log(`  ✅ ${name}`); }
  catch (e) { console.error(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1; }
}

for (const t of TARGETS) {
  const abs = path.join(ROOT, t.file);
  if (!fs.existsSync(abs)) { console.log(`  ⚪ ${t.name}：无 api.js，跳过`); continue; }
  const paths = collectApiPaths(fs.readFileSync(abs, 'utf8'));
  ok(`${t.name}：解析出 ${paths.length} 条接口`, () => {
    assert.ok(paths.length > 10, `只解析出 ${paths.length} 条，正则可能失效`);
  });
  ok(`${t.name}：每个接口都已在 index.cjs 注册路由`, () => {
    const missing = paths.filter((p) => !isRegistered(p));
    assert.deepEqual(missing, [], `以下接口未注册路由：\n     ${missing.join('\n     ')}`);
  });
}

console.log(`\n路由覆盖检查：${passed}/${TARGETS.length * 2} 通过${process.exitCode ? '（存在失败）' : ''}`);
