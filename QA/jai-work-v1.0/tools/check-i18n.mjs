#!/usr/bin/env node
/**
 * i18n key 对齐检查：各语言字典的 key 集合必须与基准语言（zh）完全一致。
 * 语言文件**自动发现**：i18n 目录下的「两位小写字母.js」（zh / en / th / ms / fr …），
 * 新增语言后无需改本脚本。
 * 用法：node QA/jai-work-v1.0/tools/check-i18n.mjs
 * 通过 exit 0；不一致 exit 1 并打印缺失清单。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const BASE = 'zh';
const targets = [
  { name: 'console', dir: resolve(root, 'jai-work-v1.0/console/src/i18n') },
  { name: 'app', dir: resolve(root, 'jai-work-v1.0/app/src/i18n') },
];

let failed = false;
for (const { name, dir } of targets) {
  if (!existsSync(dir)) { console.log(`[skip] ${name}: no i18n dir`); continue; }
  const langs = readdirSync(dir)
    .filter((f) => /^[a-z]{2}\.js$/.test(f))
    .map((f) => f.replace(/\.js$/, ''))
    .sort();
  if (!langs.includes(BASE)) {
    failed = true;
    console.error(`✗ ${name}: 缺少基准语言 ${BASE}.js`);
    continue;
  }
  const load = (code) => {
    // 简易解析：抓 export default { ... } 里的 key（值为字符串字面量）；足够对齐检查用
    const src = readFileSync(resolve(dir, `${code}.js`), 'utf8');
    const keys = [...src.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1]);
    return new Set(keys);
  };
  const dicts = new Map(langs.map((c) => [c, load(c)]));
  const base = dicts.get(BASE);
  const out = [];
  for (const code of langs) {
    if (code === BASE) continue;
    const other = dicts.get(code);
    for (const k of base) if (!other.has(k)) out.push(`  ${k} 在 ${BASE} 有、${code} 缺`);
    for (const k of other) if (!base.has(k)) out.push(`  ${k} 在 ${code} 有、${BASE} 缺`);
  }
  const sizes = langs.map((c) => `${c}=${dicts.get(c).size}`).join(' ');
  if (out.length) {
    failed = true;
    console.error(`✗ ${name} key 不对齐（${sizes}）：`);
    console.error(out.join('\n'));
  } else {
    console.log(`✓ ${name} ${langs.length} 语对齐（${sizes}）`);
  }
}
process.exit(failed ? 1 : 0);
