/**
 * pickai.work · 向导「上传文档」入口 · 文档解析**核心**（纯函数，不含隔离）
 *
 * 支持：md/markdown/txt 直读；docx（mammoth）；pdf（pdf-parse v2）；xlsx/xls（SheetJS）
 * 输出统一：{ ok, text, chars, truncated, info } / { ok:false, error }
 *
 * ⚠️ 本文件**只做解析**，必须经由 `doc-parse.cjs` 在 **worker 线程**中调用 —— 见该文件
 *    头部说明（安全审计 2026-10-14 · M-1：解析库的 DoS 会同步阻塞事件循环，需 worker + terminate 隔离）。
 *    直接在主线程 require 本文件调用 `parseDoc` 会失去隔离保护，请勿这样做（测试除外）。
 *
 * 说明：解析库在 server/package.json（mammoth / pdf-parse / xlsx），懒加载避免拖慢启动
 */

const MAX_CHARS = 20000;   // 抽取文本上限（入库/带会话体量可控）
const MAX_BYTES = 10 * 1024 * 1024;

function clip(text, maxChars = MAX_CHARS) {
  const clean = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return null;
  const truncated = clean.length > maxChars;
  return { text: truncated ? clean.slice(0, maxChars) : clean, chars: clean.length, truncated };
}

/**
 * @param {string} fileName
 * @param {Buffer} buf
 * @param {{maxChars?:number}} [opts] 抽取文本上限（默认 MAX_CHARS；material 场景可放宽至 100000）
 */
async function parseDoc(fileName, buf, opts = {}) {
  if (!fileName || !Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, error: '缺少文件或文件为空' };
  }
  if (buf.length > MAX_BYTES) {
    return { ok: false, error: '文件超过 10MB 上限，请拆分后上传' };
  }
  const ext = (String(fileName).split('.').pop() || '').toLowerCase();
  let raw = '';
  let tables = null; // v3：表格类素材的结构化数据（仅 xlsx/xls 产出）
  const info = {};

  try {
    if (['md', 'markdown', 'txt'].includes(ext)) {
      raw = buf.toString('utf8').replace(/^\uFEFF/, '');
    } else if (ext === 'docx') {
      const mammoth = require('mammoth');
      const r = await mammoth.extractRawText({ buffer: buf });
      raw = r.value || '';
    } else if (ext === 'pdf') {
      const { PDFParse } = require('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(buf) });
      try {
        const r = await parser.getText();
        raw = r.text || '';
        if (Array.isArray(r.pages)) info.pages = r.pages.length;
      } finally {
        await parser.destroy();
      }
    } else if (['xlsx', 'xls'].includes(ext)) {
      const XLSX = require('xlsx');
      const wb = XLSX.read(buf, { type: 'buffer' });
      info.sheets = wb.SheetNames;
      raw = wb.SheetNames
        .map((n) => `## ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`)
        .join('\n\n');
      // v3：额外保留**表格结构** —— 考勤表 / 台账 / 统计表等场景需要行列对应关系，
      // 纯 CSV 文本会丢掉"哪一列是什么"的语义。最多取前 5 表 × 500 行，控制体量。
      tables = wb.SheetNames.slice(0, 5).map((n) => ({
        sheet: n,
        rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' })
          .slice(0, 500)
          .map((r) => (Array.isArray(r) ? r.map((c) => (c == null ? '' : String(c))) : [])),
      }));
    } else {
      return { ok: false, error: '不支持的文件格式，请上传 md / docx / pdf / xlsx' };
    }
  } catch (e) {
    return { ok: false, error: `解析失败：${e.message}` };
  }

  const maxChars = Number(opts && opts.maxChars) > 0 ? Math.min(Number(opts.maxChars), 100000) : MAX_CHARS;
  const c = clip(raw, maxChars);
  if (!c) return { ok: false, error: '没能从文件里读出文字内容' };
  return { ok: true, ...c, info, ...(tables ? { tables } : {}) };
}

module.exports = { parseDoc, MAX_CHARS, MAX_BYTES };
