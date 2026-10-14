/**
 * i18n key 使用扫描（防界面直接显示 key 原文）
 * 用法：node QA/tools/scan-i18n-keys.mjs
 *
 * 为什么需要：`t()` 找不到 key 时会**静默返回 key 本身** —— 界面就直接显示成
 * `btn_cancel` 这种原文（2026-10-05 用户端「重置密码」弹窗的取消按钮就这么漏了：
 * console 端有 btn_cancel、app 端没有，而两端都写了 t('btn_cancel')）。
 * `check-i18n` 只校验「五语之间 key 数量一致」，**不校验代码里用到的 key 是否存在**，
 * 所以这个盲区得单独扫。
 *
 * 范围：console/src 与 app/src 的 .jsx/.js，抓 `t('xxx')` / `t("xxx")` 字面量调用，
 * 与同端 i18n/zh.js（权威源）的 key 集合求差集。动态 key（t(someVar)、t('a'+x)）跳过。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ENDS = [
  { name: 'console', src: 'console/src', i18n: 'console/src/i18n/zh.js' },
  { name: 'app', src: 'app/src', i18n: 'app/src/i18n/zh.js' },
  { name: 'terminal', src: 'terminal/src', i18n: 'terminal/src/i18n/zh.js' },
];

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** 从 zh.js 里抽 key（对象字面量 `  key: '...'`） */
function collectDefined(file) {
  const src = fs.readFileSync(file, 'utf8');
  const keys = new Set();
  for (const m of src.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:\s*['"`]/gm)) keys.add(m[1]);
  return keys;
}

/** 去注释与字符串以外的噪音后，抽 t('字面量') */
function collectUsed(src) {
  const used = new Set();
  const body = src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  for (const m of body.matchAll(/\bt\(\s*'([A-Za-z_$][\w$]*)'/g)) used.add(m[1]);
  for (const m of body.matchAll(/\bt\(\s*"([A-Za-z_$][\w$]*)"/g)) used.add(m[1]);
  return used;
}

let bad = 0;
for (const end of ENDS) {
  const defined = collectDefined(path.join(ROOT, end.i18n));
  const missing = new Map(); // key -> [文件…]
  for (const file of walk(path.join(ROOT, end.src))) {
    // i18n 自身文件不算使用方
    if (file.includes(`${path.sep}i18n${path.sep}`)) continue;
    for (const key of collectUsed(fs.readFileSync(file, 'utf8'))) {
      if (!defined.has(key)) {
        if (!missing.has(key)) missing.set(key, []);
        missing.get(key).push(path.relative(ROOT, file));
      }
    }
  }
  if (missing.size) {
    bad += missing.size;
    console.log(`✗ ${end.name}：${missing.size} 个 key 被使用但未定义（界面会直接显示 key 原文）`);
    for (const [key, files] of missing) {
      console.log(`   ${key}  ←  ${[...new Set(files)].join(', ')}`);
    }
  } else {
    console.log(`✓ ${end.name}：代码里用到的 ${defined.size ? '' : ''}所有 t() key 均已定义`);
  }
}
console.log(bad === 0 ? '\n✅ 全部通过：没有「用了但没定义」的 i18n key' : `\n共发现 ${bad} 个未定义 key`);
process.exit(bad === 0 ? 0 : 1);
