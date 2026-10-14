#!/usr/bin/env node
/**
 * i18n 一致性检查（四类）：
 *   1) **语法校验** —— i18n 文件必须是合法 JS（正则提 key 的盲解析发现不了语法错误）。
 *   2) **key 对齐**   —— 各语言 key 集合必须与基准语言（zh）完全一致。
 *   3) **重复 key**   —— 同一字典里同名 key 出现多次。字典是**对象字面量**，后者静默覆盖前者。
 *       真实踩坑（2026-10-14）：`st_active` 既在列表状态组定义「启用」，又在任务状态组定义「进行中」
 *       → 后者生效，导致 Skill 仓库/知识库/账号/模型四页状态列错显「进行中」，key 对齐与扫描都发现不了。
 *   4) **占位符一致** —— 同一 key 的 `{xxx}` 占位符集合必须跨语言一致。
 *       为什么重要：若 zh 写 `剩余 {pct}%` 而 fr 漏成 `{pct}% restants`→ 缺 `pct`，
 *       运行时插值拿不到值，用户直接看到 `{pct}` 原文（静默错乱，不易发现）。
 *   另有 **疑似未翻译**（值与 zh 完全相同且含中文）只做提示，不判失败。
 *
 * 语言文件**自动发现**：i18n 目录下的「两位小写字母.js」（zh / en / th / ms / fr …），
 * 新增语言后无需改本脚本。
 * 用法：node QA/tools/check-i18n.mjs
 * 通过 exit 0；语法 / key / 占位符 / 重复 key 不一致 exit 1 并打印清单。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = 'zh';
const targets = [
  { name: 'console', dir: resolve(root, 'console/src/i18n') },
  { name: 'app', dir: resolve(root, 'app/src/i18n') },
  { name: 'terminal', dir: resolve(root, 'terminal/src/i18n') },
];

// esbuild：仅用于 i18n 文件语法校验。
// 路径兼容两种布局 —— npm workspaces 下依赖提升到**仓库根** node_modules（2026-10-14 起）；
// 若为各包独立安装的旧结构，则在 console/node_modules。
const esbuildDir = [
  resolve(root, 'console/node_modules/esbuild'),
  resolve(root, 'node_modules/esbuild'),
].find((p) => existsSync(p));
const esbuild = createRequire(import.meta.url)(esbuildDir || resolve(root, 'node_modules/esbuild'));

/** 提取 `{name}` 占位符集合 */
const placeholdersOf = (value) => new Set([...String(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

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
    const src = readFileSync(resolve(dir, `${code}.js`), 'utf8');
    // ⚠️ 先做**语法校验**：下面是「正则提 key」的盲解析，未转义引号这类语法错误它根本发现不了。
    // 真实踩坑（2026-10-05）：法语 wf_node_chat_desc 里 L'IA / qu'il 的单引号未转义 → 字符串提前截断
    // → Vite 直接报 "content contains invalid JS syntax"，中台白屏。check-i18n 当时显示「五语对齐」放过了。
    try {
      esbuild.transformSync(src, { loader: 'js' });
    } catch (e) {
      failed = true;
      const err = (e.errors || [])[0] || {};
      console.error(`✗ ${name}/${code}.js 语法错误：${err.text || e.message}${err.location ? ' @L' + err.location.line : ''}`);
    }
    const keys = [...src.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1]);
    // ---- 3) 重复 key（对象字面量同名后者静默覆盖前者）----
    const seenAt = new Map();
    const dups = [];
    for (const m of src.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)) {
      const k = m[1];
      const line = src.slice(0, m.index).split('\n').length;
      if (seenAt.has(k)) dups.push(`${k}（行 ${seenAt.get(k)} 与行 ${line} 同名 → 后者生效并静默覆盖）`);
      else seenAt.set(k, line);
    }
    // 值提取（供占位符 / 未翻译检查）：只取**单行**的 `key: '...'` / `key: "..."` 形式
    const entries = new Map();
    const re = /^[ \t]+([A-Za-z_$][\w$]*)\s*:\s*(['"])((?:\\.|(?!\2).)*)\2\s*,?[ \t]*$/gm;
    for (const m of src.matchAll(re)) entries.set(m[1], m[3]);
    return { keys: new Set(keys), entries, dups };
  };

  const dicts = new Map(langs.map((c) => [c, load(c)]));
  const base = dicts.get(BASE).keys;

  // ---- 2) key 对齐 ----
  const out = [];
  for (const code of langs) {
    if (code === BASE) continue;
    const other = dicts.get(code).keys;
    for (const k of base) if (!other.has(k)) out.push(`  ${k} 在 ${BASE} 有、${code} 缺`);
    for (const k of other) if (!base.has(k)) out.push(`  ${k} 在 ${code} 有、${BASE} 缺`);
  }
  const sizes = langs.map((c) => `${c}=${dicts.get(c).keys.size}`).join(' ');
  if (out.length) {
    failed = true;
    console.error(`✗ ${name} key 不对齐（${sizes}）：`);
    console.error(out.join('\n'));
  } else {
    console.log(`✓ ${name} ${langs.length} 语对齐（${sizes}）`);
  }

  // ---- 3) 重复 key ----
  const dupOut = [];
  for (const code of langs) {
    for (const d of dicts.get(code).dups) dupOut.push(`  ${code}.js: ${d}`);
  }
  if (dupOut.length) {
    failed = true;
    console.error(`✗ ${name} 存在重复 key（字典是对象字面量，后者会静默覆盖前者）：`);
    console.error(dupOut.join('\n'));
  } else {
    console.log(`✓ ${name} 无重复 key`);
  }

  // ---- 4) 占位符一致性 ----
  const baseEntries = dicts.get(BASE).entries;
  const phOut = [];
  for (const [k, zhVal] of baseEntries) {
    const want = placeholdersOf(zhVal);
    if (!want.size) continue;
    for (const code of langs) {
      if (code === BASE) continue;
      const v = dicts.get(code).entries.get(k);
      if (v === undefined) continue; // key 缺失已由上一段报出
      const got = placeholdersOf(v);
      const missing = [...want].filter((x) => !got.has(x));
      const extra = [...got].filter((x) => !want.has(x));
      if (missing.length || extra.length) {
        const fmt = (s) => (s.size ? `{${[...s].join('}{')}}` : '∅');
        phOut.push(`  ${k}：${BASE}=${fmt(want)} ${code}=${fmt(got)}`
          + `${missing.length ? ` ← 缺 ${missing.join(',')}` : ''}${extra.length ? ` ← 多 ${extra.join(',')}` : ''}`);
      }
    }
  }
  if (phOut.length) {
    failed = true;
    console.error(`✗ ${name} 占位符不一致（会导致运行时显示 {xxx} 原文）：`);
    console.error(phOut.join('\n'));
  } else {
    console.log(`✓ ${name} 占位符一致（含 {xxx} 的 key 已逐语核对）`);
  }

  // ---- 提取覆盖率自检（正则失配时提示，不判失败）----
  const gap = base.size - baseEntries.size;
  if (gap > 0) console.log(`  · ${name} 提示：${gap} 个 key 的值非单行/非引号字面量，未纳入占位符检查`);

  // ---- 疑似未翻译（提示级）----
  const lines = [];
  for (const code of langs) {
    if (code === BASE) continue;
    const d = dicts.get(code).entries;
    let n = 0; const sample = [];
    for (const [k, zhVal] of baseEntries) {
      const v = d.get(k);
      if (v !== undefined && v === zhVal && /[\u4e00-\u9fa5]/.test(v)) { n += 1; if (sample.length < 4) sample.push(k); }
    }
    if (n) lines.push(`  ${code}: ${n} 条与 ${BASE} 完全相同且含中文（示例：${sample.join(', ')}）`);
  }
  if (lines.length) {
    console.log(`  · ${name} 疑似未翻译（提示，不判失败）：`);
    console.log(lines.join('\n'));
  }
}
process.exit(failed ? 1 : 0);
