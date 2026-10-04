/**
 * 未定义标识符扫描
 * 用法：node QA/jai-work-v1.0/tools/scan-undefined-refs.mjs
 * 扫描 console/src 与 app/src 全部 .jsx/.js：
 *  - 收集 import 绑定（默认/具名/别名）与本地定义（function/class/const/let/var）
 *  - 收集 JSX 标签引用（<Foo>、</Foo>）——组件漏导入必在渲染处触发
 *  - 收集 React hook 使用（useXxx( / <useXxx）——hook 漏导入**构建不报错**，只在运行时报
 *    `ReferenceError: useXxx is not defined`（本次事故：app TicketsPage 用了 useRef 却没 import，
 *    打开工单页直接白屏崩溃；vite build 与 check-i18n 都抓不到）
 *  - 差集即「未定义引用」
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../jai-work-v1.0');
const DIRS = ['console/src', 'app/src'];

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(jsx|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

function collectImports(src) {
  const names = new Set();
  // 默认导入分支补捕获组；支持 default, {named} / default / {named} / * as ns
  const re = /import\s+(?:([\w$]+)\s*,\s*)?(?:\{([^}]*)\}|(?:([\w$]+)|\*\s+as\s+([\w$]+))(?:\s*,\s*\{([^}]*)\})?)\s+from/g;
  let m;
  while ((m = re.exec(src))) {
    for (const g of [m[1], m[3], m[4]]) if (g) names.add(g);
    for (const group of [m[2], m[5]]) {
      if (!group) continue;
      for (let part of group.split(',')) {
        part = part.trim();
        if (!part) continue;
        const asMatch = part.match(/as\s+([\w$]+)\s*$/);
        if (asMatch) { names.add(asMatch[1]); continue; }
        if (/^[\w$]+$/.test(part)) names.add(part);
      }
    }
  }
  return names;
}

function collectLocals(src) {
  const names = new Set();
  for (const m of src.matchAll(/\bfunction\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\bclass\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=/g)) names.add(m[1]);
  for (const m of src.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (let part of m[1].split(',')) {
      const asMatch = part.match(/as\s+([\w$]+)/);
      if (asMatch) names.add(asMatch[1]);
      else {
        const seg = part.split(':')[0].trim();
        if (/^[\w$]+$/.test(seg)) names.add(seg);
      }
    }
  }
  return names;
}

/** 去注释 + 去字符串/模板字面量（防示例代码与"类型描述文本"误报：outputs: [['files', 'Array<File>']]） */
function stripNoise(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

function collectJsxTags(src) {
  const tags = new Set();
  for (const m of stripNoise(src).matchAll(/<(\/?)([A-Z][\w$]*)/g)) tags.add(m[2]);
  return tags;
}

/**
 * 收集 React hook 使用（useXxx 调用 / 用作 JSX 组件）。
 * 前置字符不是 `.` 或标识符字符 → 排除对象方法调用（如 api.useSomething()）。
 */
function collectHookUses(src) {
  const uses = new Set();
  for (const m of stripNoise(src).matchAll(/(^|[^.\w$])(use[A-Z][\w$]*)\s*[(<]/g)) uses.add(m[2]);
  return uses;
}

let bad = 0;
for (const dir of DIRS) {
  const abs = path.join(ROOT, dir);
  for (const file of walk(abs)) {
    const src = fs.readFileSync(file, 'utf8');
    const imports = collectImports(src);
    const locals = collectLocals(src);
    const unknownTags = [...collectJsxTags(src)].filter(
      (r) => !imports.has(r) && !locals.has(r) && r !== 'React');
    const unknownHooks = [...collectHookUses(src)].filter(
      (r) => !imports.has(r) && !locals.has(r));
    if (unknownTags.length || unknownHooks.length) {
      bad += unknownTags.length + unknownHooks.length;
      console.log(`✗ ${path.relative(ROOT, file)}`);
      if (unknownTags.length) console.log(`   JSX 标签未定义: ${unknownTags.join(', ')}`);
      if (unknownHooks.length) console.log(`   hook 未导入: ${unknownHooks.join(', ')}`);
    }
  }
}
console.log(bad === 0
  ? '✅ 全部通过：JSX 标签与 React hooks 引用均有定义'
  : `\n共发现 ${bad} 处未定义引用`);
process.exit(bad === 0 ? 0 : 1);
