/**
 * JAI-work · 产出物校验器 · Excel（Ⅱ 渲染型）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §7.3
 *
 * ⚠️ 只做**结构校验**（文件可打开 / 表头非空 / 有数据行 / 公式无错误值），
 * 不验业务正确性（"考勤算得对不对"测不了）—— 见设计文档 §八 风险 ①。
 * 契约：validate(ctx) → [{ name, ok, detail }]
 */

const path = require('node:path');

/** 与 xlsx 生成器同口径的依赖定位 */
function loadDep(name) {
  const roots = [
    path.join(__dirname, '..', '..', '..', 'server', 'node_modules'),
    path.join(__dirname, '..', '..', '..', 'node_modules'),
  ];
  for (const r of roots) {
    try { return require(path.join(r, name)); } catch { /* 试下一个 */ }
  }
  return require(name);
}

function pickFiles(ctx) {
  if (Array.isArray(ctx)) return ctx;
  return (ctx && ctx.files) || [];
}

const ERR_VALUE_RE = /^#(REF|VALUE|DIV\/0|NAME|N\/A|NULL|NUM|GETTING_DATA)/;

function validateXlsx(ctx) {
  const files = pickFiles(ctx);
  const out = [];

  const f = files.find((x) => x && /\.xlsx$/i.test(String(x.path)) && Buffer.isBuffer(x.buffer));
  if (!f) {
    out.push({ name: '产物存在', ok: false, detail: '未找到 .xlsx 文件' });
    return out;
  }
  out.push({ name: '产物存在', ok: true, detail: `${f.path}（${Math.max(1, Math.round(f.buffer.length / 1024))} KB）` });

  let XLSX;
  let wb;
  try {
    XLSX = loadDep('xlsx');
    wb = XLSX.read(f.buffer, { type: 'buffer' });
  } catch (e) {
    out.push({ name: '文件可打开', ok: false, detail: `解析失败：${e.message}` });
    return out;
  }
  out.push({ name: '文件可打开', ok: true, detail: `${wb.SheetNames.length} 个工作表` });

  let emptyHeader = null;
  let noData = null;
  let formulaErr = null;

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
    if (!aoa.length) { noData = name; break; }
    const header = aoa[0] || [];
    if (!header.some((h) => String(h == null ? '' : h).trim())) { emptyHeader = name; break; }
    if (aoa.length < 2) { noData = name; break; }

    // 公式错误值（#REF! / #VALUE! 等）
    for (const [addr, cell] of Object.entries(ws)) {
      if (addr.startsWith('!') || !cell || typeof cell.v !== 'string') continue;
      if (ERR_VALUE_RE.test(cell.v)) { formulaErr = `${name}!${addr} = ${cell.v}`; break; }
    }
    if (formulaErr) break;
  }

  out.push({ name: '表头非空', ok: !emptyHeader, detail: emptyHeader ? `工作表「${emptyHeader}」表头为空` : '各表表头均有内容' });
  out.push({ name: '含数据行', ok: !noData, detail: noData ? `工作表「${noData}」只有表头、没有数据` : '各表均有数据行' });
  out.push({ name: '公式无错误值', ok: !formulaErr, detail: formulaErr || '未发现 #REF! / #VALUE! 等错误值' });
  return out;
}

module.exports = { xlsx: validateXlsx };
