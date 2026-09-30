/**
 * JAI-work · 产出物校验器 · 文本类（md / json / csv / 源码包）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §7.3
 *
 * ⚠️ 只做**结构校验**（格式规范 + 结构完整），不验业务正确性 —— 见设计文档 §八 风险 ①。
 * 契约：validate(ctx) → [{ name, ok, detail, skipped? }]，与 test-plan.cjs 的返回形状一致，
 * 便于编排器统一统计与修复循环回传。
 */

// 常见占位符特征（生成物不该带这些）
const PLACEHOLDER_RE = /(TODO|FIXME|待补充|此处省略|占位符|lorem ipsum|<%|\{\{[\w\s.]+\}\})/i;

/** 汇总所有文件正文（结构类检查用） */
function readAll(files) {
  return (files || []).map((f) => String((f && f.content) || '')).join('\n');
}

/** 兼容两种调用：validate(files) 与 validate({ files }) —— 契约以 ctx 为准，数组形式便于单测 */
function pickFiles(ctx) {
  if (Array.isArray(ctx)) return ctx;
  return (ctx && ctx.files) || [];
}

function checkNonEmpty(files) {
  const text = readAll(files).trim();
  return { name: '内容非空', ok: text.length > 0, detail: text.length ? `共 ${text.length} 字符` : '产物为空' };
}

function checkPlaceholder(files) {
  const hits = [];
  for (const f of files || []) {
    const m = PLACEHOLDER_RE.exec(String((f && f.content) || ''));
    if (m) hits.push(`${f.path}（${m[0]}）`);
  }
  return {
    name: '无占位符',
    ok: hits.length === 0,
    detail: hits.length ? `发现占位内容：${hits.slice(0, 3).join('、')}` : '未发现占位内容',
  };
}

/** 简易 CSV 行切分（处理双引号包裹与转义） */
function splitCsvLine(line) {
  const cells = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else { quoted = false; }
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cur); cur = ''; } else cur += ch;
  }
  cells.push(cur);
  return cells;
}

// ---- md ----
function validateMd(ctx) {
  const files = pickFiles(ctx);
  const out = [checkNonEmpty(files), checkPlaceholder(files)];
  const text = readAll(files);

  // 标题层级连续（不跳级）
  const levels = [...text.matchAll(/^(#{1,6})\s+/gm)].map((m) => m[1].length);
  let jump = null;
  for (let i = 1; i < levels.length; i += 1) {
    if (levels[i] - levels[i - 1] > 1) { jump = `#${levels[i - 1]} → #${levels[i]}`; break; }
  }
  out.push({
    name: '标题层级连续',
    ok: !jump,
    detail: jump ? `存在跳级：${jump}` : `共 ${levels.length} 个标题`,
  });

  // 围栏代码块闭合（``` 数量为偶数）
  const fences = (text.match(/^```/gm) || []).length;
  out.push({
    name: '代码块闭合',
    ok: fences % 2 === 0,
    detail: fences % 2 === 0 ? `共 ${fences / 2} 个代码块` : '围栏数量为奇数，代码块未闭合',
  });
  return out;
}

// ---- json ----
function validateJson(ctx) {
  const files = pickFiles(ctx);
  const out = [checkNonEmpty(files)];
  const text = readAll(files).trim();
  let ok = true;
  let detail = '合法 JSON';
  try { JSON.parse(text); } catch (e) { ok = false; detail = `解析失败：${e.message}`; }
  out.push({ name: 'JSON 可解析', ok, detail });
  return out;
}

// ---- csv ----
function validateCsv(ctx) {
  const files = pickFiles(ctx);
  const out = [checkNonEmpty(files)];
  const text = readAll(files).trim();
  const lines = text.split(/\r?\n/).filter((l) => l.length);
  if (!lines.length) {
    out.push({ name: 'CSV 可解析', ok: false, detail: '文件为空' });
    return out;
  }
  const counts = lines.map((l) => splitCsvLine(l).length);
  const head = counts[0];
  const badIdx = counts.findIndex((c, i) => i > 0 && c !== head);
  out.push({ name: 'CSV 可解析', ok: true, detail: `表头 ${head} 列、${Math.max(0, lines.length - 1)} 行数据` });
  out.push({
    name: '列数一致',
    ok: badIdx < 0,
    detail: badIdx < 0 ? '各行字段数与表头一致' : `第 ${badIdx + 1} 行字段数与表头不符`,
  });
  return out;
}

// ---- code（源码包）----
const ENTRY_RE = /^(main\.(py|js|cjs|mjs|ts|go|java|c|cpp|rs|rb)|index\.(js|cjs|mjs|ts|html)|app\.(py|js)|run\.(sh|bat|py|js)|package\.json|go\.mod)$/i;

function validateCode(ctx) {
  const files = pickFiles(ctx);
  const out = [checkNonEmpty(files), checkPlaceholder(files)];

  const entry = (files || []).find((f) => ENTRY_RE.test(String(f.path).split('/').pop()));
  out.push({
    name: '含入口文件',
    ok: !!entry,
    detail: entry ? `入口：${entry.path}` : '未找到入口文件（main.* / index.* / run.*）',
  });

  // JS 语法粗检（只查语法，不执行）
  const js = (files || []).find((f) => /\.(js|cjs|mjs)$/.test(f.path));
  if (js) {
    let okJs = true;
    try { new Function(String(js.content)); } catch { okJs = false; }
    out.push({
      name: 'JS 语法可解析',
      ok: okJs,
      detail: okJs ? `${js.path} 语法通过` : `${js.path} 存在语法错误`,
    });
  }
  return out;
}

module.exports = { md: validateMd, json: validateJson, csv: validateCsv, code: validateCode };
