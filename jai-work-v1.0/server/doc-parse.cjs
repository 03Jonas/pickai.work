/**
 * JAI-work · 向导「上传文档」入口 · 文档解析
 * 支持：md/markdown/txt 直读；docx（mammoth）；pdf（pdf-parse v2）；xlsx/xls（SheetJS）
 * 输出统一：{ ok, text, chars, truncated, info } / { ok:false, error }
 * 说明：解析库在 server/package.json（mammoth / pdf-parse / xlsx），懒加载避免拖慢启动
 */

const MAX_CHARS = 20000;   // 抽取文本上限（入库/带会话体量可控）
const MAX_BYTES = 10 * 1024 * 1024;

function clip(text) {
  const clean = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return null;
  const truncated = clean.length > MAX_CHARS;
  return { text: truncated ? clean.slice(0, MAX_CHARS) : clean, chars: clean.length, truncated };
}

async function parseDoc(fileName, buf) {
  if (!fileName || !Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, error: '缺少文件或文件为空' };
  }
  if (buf.length > MAX_BYTES) {
    return { ok: false, error: '文件超过 10MB 上限，请拆分后上传' };
  }
  const ext = (String(fileName).split('.').pop() || '').toLowerCase();
  let raw = '';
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
    } else {
      return { ok: false, error: '不支持的文件格式，请上传 md / docx / pdf / xlsx' };
    }
  } catch (e) {
    return { ok: false, error: `解析失败：${e.message}` };
  }

  const c = clip(raw);
  if (!c) return { ok: false, error: '没能从文件里读出文字内容' };
  return { ok: true, ...c, info };
}

module.exports = { parseDoc, MAX_CHARS, MAX_BYTES };
