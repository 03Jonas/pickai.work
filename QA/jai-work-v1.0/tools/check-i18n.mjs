#!/usr/bin/env node
/**
 * i18n 三语 key 对齐检查：zh/en/th 的 key 集合必须完全一致。
 * 用法：node QA/jai-work-v1.0/tools/check-i18n.mjs
 * 通过 exit 0；不一致 exit 1 并打印缺失清单。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const targets = [
  { name: 'console', dir: resolve(root, 'jai-work-v1.0/console/src/i18n') },
  { name: 'app', dir: resolve(root, 'jai-work-v1.0/app/src/i18n') },
];

let failed = false;
for (const { name, dir } of targets) {
  if (!existsSync(dir)) { console.log(`[skip] ${name}: no i18n dir`); continue; }
  const load = (f) => {
    // 简易解析：抓 export default { ... } 里的 key（值为字符串字面量）；足够对齐检查用
    const src = readFileSync(resolve(dir, f), 'utf8');
    const keys = [...src.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1]);
    return new Set(keys);
  };
  const zh = load('zh.js');
  const en = load('en.js');
  const th = load('th.js');
  const diff = (a, b, la, lb) => [...a].filter((k) => !b.has(k)).map((k) => `  ${k} 在 ${la} 有、${lb} 缺`);
  const out = [
    ...diff(zh, en, 'zh', 'en'), ...diff(en, zh, 'en', 'zh'),
    ...diff(zh, th, 'zh', 'th'), ...diff(th, zh, 'th', 'zh'),
  ];
  if (out.length) {
    failed = true;
    console.error(`✗ ${name} 三语 key 不对齐（zh=${zh.size} en=${en.size} th=${th.size}）：`);
    console.error(out.join('\n'));
  } else {
    console.log(`✓ ${name} 三语对齐：${zh.size} keys`);
  }
}
process.exit(failed ? 1 : 0);
