/**
 * pickai.work · 产出物校验器 · Word（Ⅱ 渲染型）
 *
 * ⚠️ 只做**结构校验**（可解析 / 正文非空 / 字数下限 / 无占位符），不验业务正确性。
 * 用 mammoth 反向解析 docx 取纯文本（mammoth 已是 server 既有依赖，无需新增）。
 * 契约：validate(ctx) → [{ name, ok, detail }]
 */

const path = require('node:path');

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

const PLACEHOLDER_RE = /(TODO|FIXME|待补充|此处省略|占位符|lorem ipsum)/i;
const MIN_CHARS = 50; // 正文下限（低于此基本是空文档；放宽以免误判短文档）

async function validateDocx(ctx) {
  const files = pickFiles(ctx);
  const out = [];

  const f = files.find((x) => x && /\.docx$/i.test(String(x.path)) && Buffer.isBuffer(x.buffer));
  if (!f) {
    out.push({ name: '产物存在', ok: false, detail: '未找到 .docx 文件' });
    return out;
  }
  out.push({ name: '产物存在', ok: true, detail: `${f.path}（${Math.max(1, Math.round(f.buffer.length / 1024))} KB）` });

  // ZIP 魔数（docx 本质是 zip）
  const isZip = f.buffer.length > 4 && f.buffer[0] === 0x50 && f.buffer[1] === 0x4b;
  out.push({ name: '文件格式正确', ok: isZip, detail: isZip ? 'ZIP/OOXML 头正确' : '文件头不是 ZIP（可能未正确生成）' });
  if (!isZip) return out;

  let text = '';
  try {
    const mammoth = loadDep('mammoth');
    const r = await mammoth.extractRawText({ buffer: f.buffer });
    text = String(r.value || '');
  } catch (e) {
    out.push({ name: '文件可解析', ok: false, detail: `解析失败：${e.message}` });
    return out;
  }
  out.push({ name: '文件可解析', ok: true, detail: `读出 ${text.trim().length} 字符` });

  const chars = text.trim().length;
  out.push({
    name: '正文非空',
    ok: chars >= MIN_CHARS,
    detail: chars >= MIN_CHARS ? `正文 ${chars} 字符` : `正文仅 ${chars} 字符（低于 ${MIN_CHARS}，疑似空文档）`,
  });

  const m = PLACEHOLDER_RE.exec(text);
  out.push({ name: '无占位符', ok: !m, detail: m ? `发现占位内容：${m[0]}` : '未发现占位内容' });
  return out;
}

module.exports = { docx: validateDocx };
