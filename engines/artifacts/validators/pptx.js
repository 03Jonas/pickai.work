/**
 * pickai.work · 产出物校验器 · PPT（Ⅱ 渲染型）
 *
 * ⚠️ 只做**结构校验**（格式正确 / 可解包 / 页数 / 每页有文字 / 无占位符），不验业务正确性。
 * pptx 本质是 zip：用 jszip（pptxgenjs 的依赖）解包读 ppt/slides/*.xml 做页数与文字检查。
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
const MIN_SLIDES = 2;

async function validatePptx(ctx) {
  const files = pickFiles(ctx);
  const out = [];

  const f = files.find((x) => x && /\.pptx$/i.test(String(x.path)) && Buffer.isBuffer(x.buffer));
  if (!f) {
    out.push({ name: '产物存在', ok: false, detail: '未找到 .pptx 文件' });
    return out;
  }
  out.push({ name: '产物存在', ok: true, detail: `${f.path}（${Math.max(1, Math.round(f.buffer.length / 1024))} KB）` });

  const isZip = f.buffer.length > 4 && f.buffer[0] === 0x50 && f.buffer[1] === 0x4b;
  out.push({ name: '文件格式正确', ok: isZip, detail: isZip ? 'ZIP/OOXML 头正确' : '文件头不是 ZIP（可能未正确生成）' });
  if (!isZip) return out;

  let slideXmls = [];
  try {
    const JSZip = loadDep('jszip');
    const zip = await JSZip.loadAsync(f.buffer);
    const names = Object.keys(zip.files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
    for (const n of names) {
      // eslint-disable-next-line no-await-in-loop
      slideXmls.push(await zip.files[n].async('string'));
    }
  } catch (e) {
    out.push({ name: '文件可解包', ok: false, detail: `解包失败：${e.message}` });
    return out;
  }

  out.push({ name: '文件可解包', ok: slideXmls.length > 0, detail: `共 ${slideXmls.length} 页` });
  out.push({
    name: '页数达标',
    ok: slideXmls.length >= MIN_SLIDES,
    detail: slideXmls.length >= MIN_SLIDES ? `${slideXmls.length} 页` : `仅 ${slideXmls.length} 页（少于 ${MIN_SLIDES}）`,
  });

  // 每页都要有可见文字
  const empty = [];
  let allText = '';
  slideXmls.forEach((xml, i) => {
    const text = (xml.match(/<a:t>([\s\S]*?)<\/a:t>/g) || [])
      .map((t) => t.replace(/<\/?a:t>/g, ''))
      .join(' ');
    allText += ` ${text}`;
    if (!text.trim()) empty.push(i + 1);
  });
  out.push({
    name: '每页有文字',
    ok: empty.length === 0,
    detail: empty.length ? `第 ${empty.join('、')} 页没有文字` : '各页均有文字',
  });

  const m = PLACEHOLDER_RE.exec(allText);
  out.push({ name: '无占位符', ok: !m, detail: m ? `发现占位内容：${m[0]}` : '未发现占位内容' });
  return out;
}

module.exports = { pptx: validatePptx };
