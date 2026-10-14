#!/usr/bin/env node
/**
 * i18n 体检（一次性排查）：
 *   A) 三语文件里「值没翻译」的 key —— en/th 里仍出现中文（zh 里出现泰文等）
 *   B) 源码里硬编码的中文文案（没走 t()）
 * 用法：node tools/i18n-audit.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const TARGETS = [
  { name: 'console', dir: path.join(ROOT, 'jai-work-v1.0/console/src') },
  { name: 'app', dir: path.join(ROOT, 'jai-work-v1.0/app/src') },
];

const CJK = /[\u4e00-\u9fff]/;
const THAI = /[\u0e00-\u0e7f]/;

function parseDict(file) {
  const src = fs.readFileSync(file, 'utf8');
  const out = new Map();
  const re = /^\s{2}([A-Za-z_$][\w$]*)\s*:\s*(['"`])((?:\\.|(?!\2)[\s\S])*)\2\s*,?\s*$/gm;
  let m;
  while ((m = re.exec(src))) out.set(m[1], m[3]);
  return out;
}

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, acc); }
    else if (/\.(jsx?|tsx?)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

for (const { name, dir } of TARGETS) {
  const i18nDir = path.join(dir, 'i18n');
  if (!fs.existsSync(i18nDir)) { console.log(`[skip] ${name}`); continue; }
  const zh = parseDict(path.join(i18nDir, 'zh.js'));
  const en = parseDict(path.join(i18nDir, 'en.js'));
  const th = parseDict(path.join(i18nDir, 'th.js'));

  console.log(`\n===== ${name} =====`);
  console.log(`key 数：zh=${zh.size} en=${en.size} th=${th.size}`);

  const bad = [];
  for (const [k, v] of zh) {
    if (CJK.test(v)) continue; // 中文值正常
    bad.push(`  zh 值非中文：${k} = ${JSON.stringify(v)}`);
  }
  for (const [k, v] of en) {
    if (CJK.test(v) || THAI.test(v)) bad.push(`  en 值含中文/泰文：${k} = ${JSON.stringify(v)}`);
  }
  for (const [k, v] of th) {
    if (CJK.test(v)) bad.push(`  th 值含中文：${k} = ${JSON.stringify(v)}`);
  }
  if (bad.length) { console.log(`\n[A] 疑似未翻译 ${bad.length} 处：`); console.log(bad.join('\n')); }
  else console.log('\n[A] 三语值均无异常');

  // B) 源码硬编码中文（排除注释 / i18n 目录；只留可能渲染到界面的）
  const hits = [];
  for (const f of walk(dir)) {
    if (f.includes(`${path.sep}i18n${path.sep}`)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((ln, i) => {
      const trimmed = ln.trim();
      // 注释：行注释、块注释、JSX 注释
      if (/^(\/\/|\*|\/\*|\{\s*\/\*)/.test(trimmed)) return;
      if (/\/\*[\s\S]*\*\/\s*$/.test(trimmed) && trimmed.startsWith('/*')) return;
      const code = ln.split('//')[0];
      if (!CJK.test(code)) return;
      if (/\bt\(['"]/.test(code)) return;            // t('中文兜底') 已走 i18n
      if (/\bfrom\s+['"]/.test(code)) return;        // import 路径
      hits.push(`  ${path.relative(ROOT, f)}:${i + 1}  ${trimmed.slice(0, 120)}`);
    });
  }
  if (hits.length) { console.log(`\n[B] 界面硬编码中文 ${hits.length} 处：`); console.log(hits.slice(0, 60).join('\n')); if (hits.length > 60) console.log(`  … 还有 ${hits.length - 60} 处`); }
  else console.log('\n[B] 无界面硬编码中文');
}
