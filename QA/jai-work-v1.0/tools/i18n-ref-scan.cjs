#!/usr/bin/env node
/**
 * i18n 引用完整性扫描（用户端 app + 中台 console）
 *
 * 用途：防止「源码引用了 t('xxx') 但词条被删/没补」这类 bug —— 运行时会直接把 key 原文
 *       渲染到界面上（如表格列头显示 users_f_nick）。属于**反向检查**：
 *       项目原有脚本多检查「五语是否齐备」，本脚本检查「引用的 key 是否存在」。
 *
 * 检查项：
 *   ① 源码引用但词条缺失（会渲染裸 key）→ 报错
 *   ② 各语种词条缺失（zh 有、其它语没有）→ 报错
 *   ③ 定义了但源码未引用（冗余，仅提示）
 *
 * 用法：node QA/jai-work-v1.0/tools/i18n-ref-scan.cjs
 * 退出码：0 = 通过；1 = 发现 ①② 类问题
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../jai-work-v1.0');
const LANGS = ['zh', 'en', 'th', 'ms', 'fr'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) { if (f !== 'node_modules' && f !== 'i18n') walk(p, out); }
    else if (/\.(jsx?|cjs)$/.test(f)) out.push(p);
  }
  return out;
}

/** 提取词条文件的 key 集合（形如 `  key: '...'`） */
function keysOf(file) {
  const keys = new Set();
  if (!fs.existsSync(file)) return keys;
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/^\s{2}([a-zA-Z_][\w]*)\s*:/gm)) keys.add(m[1]);
  return keys;
}

/** 提取源码里 t('key') / t("key") 的引用（排除 i18n 目录与注释示例） */
function usedKeys(srcDir) {
  const used = new Map(); // key -> [文件:行]
  for (const f of walk(srcDir)) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((ln, i) => {
      if (/^\s*(\*|\/\/)/.test(ln)) return; // 跳过注释行（含用法示例）
      for (const m of ln.matchAll(/\bt\(\s*['"]([a-zA-Z_][\w]*)['"]/g)) {
        if (!used.has(m[1])) used.set(m[1], []);
        used.get(m[1]).push(path.relative(ROOT, f) + ':' + (i + 1));
      }
    });
  }
  return used;
}

let failed = false;
for (const [name, srcDir, i18nDir] of [
  ['app    ', path.join(ROOT, 'app/src'), path.join(ROOT, 'app/src/i18n')],
  ['console', path.join(ROOT, 'console/src'), path.join(ROOT, 'console/src/i18n')],
]) {
  const zh = keysOf(path.join(i18nDir, 'zh.js'));
  const used = usedKeys(srcDir);

  // ① 引用但缺失
  const missing = [...used.keys()].filter((k) => !zh.has(k)).sort();
  // ② 五语缺失
  const langMiss = [];
  for (const l of LANGS) {
    if (l === 'zh') continue;
    const ks = keysOf(path.join(i18nDir, l + '.js'));
    const miss = [...zh].filter((k) => !ks.has(k));
    if (miss.length) langMiss.push(l + ' 缺 ' + miss.length + ' 条');
  }
  // ③ 冗余
  const unused = [...zh].filter((k) => !used.has(k));

  console.log(`【${name}】引用 ${used.size} 个 key / 词条 ${zh.size} 条`);
  if (missing.length) {
    failed = true;
    console.log('  ❌ 引用了但词条缺失（会渲染裸 key）:');
    for (const k of missing) console.log(`     ${k}  ←  ${used.get(k).slice(0, 3).join(', ')}`);
  } else {
    console.log('  ✅ 无「引用但缺失」的 key');
  }
  console.log(langMiss.length ? '  ❌ 语种缺失: ' + langMiss.join('; ') : '  ✅ 五语齐备（相对 zh）');
  if (langMiss.length) failed = true;
  console.log(`  ℹ️  定义了但未引用: ${unused.length} 条（冗余，可接受）`);
}

console.log(failed ? '\n结果：发现问题 ❌' : '\n结果：全部通过 ✅');
process.exit(failed ? 1 : 0);
