/**
 * JAI-work · 知识库 Markdown 解析（零依赖）
 *
 * 严格按设计 `docs/jai-work-v1.0/14-知识库功能设计/` §2.6 的「制作规范」切分 ——
 * **不猜测、不智能切分**：知识库 md 由管理员按规范另行制作，系统照规则解析。
 *
 * | 层级 | 语法 | 作用 |
 * |---|---|---|
 * | 文件标题 | `#`    | 仅作参考（建议库名），**不切分为条目** |
 * | 条目边界 | `##`   | **每个 `##` 开一条新条目**，标题即条目标题 |
 * | 条目内结构 | `###`+ | 归入该条目正文，不再切分 |
 *
 * 兜底（整篇一个 `##` 都没有时）：按空行分隔的段落块切分，标题取首行；
 * 单段仍超长（如整篇无空行）则每约 1000 字切一条。
 */

const ITEM_MAX_CHARS = 2000;   // 单条正文上限（超出保留但标注"超长"）
const FALLBACK_CHUNK = 1000;   // 兜底切块大小
const TITLE_MAX_CHARS = 20;    // 兜底条目标题取首行时的截断长度

/** 统一换行 + 去首尾空白 */
function normalize(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').trim();
}

/** 兜底：从段落里取一个短标题（首行，超长截断） */
function titleOf(seg) {
  const first = String(seg || '').split('\n').find((l) => l.trim()) || '';
  const t = first.replace(/^#+\s*/, '').trim();
  if (!t) return '未命名条目';
  return t.length > TITLE_MAX_CHARS ? `${t.slice(0, TITLE_MAX_CHARS)}…` : t;
}

/** 兜底：按空行段落切；超长段落再按 FALLBACK_CHUNK 切 */
function splitByParagraph(text) {
  const paras = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const p of paras) {
    if (p.length <= ITEM_MAX_CHARS) {
      out.push({ title: titleOf(p), lines: [p] });
      continue;
    }
    for (let i = 0; i < p.length; i += FALLBACK_CHUNK) {
      const seg = p.slice(i, i + FALLBACK_CHUNK);
      out.push({ title: titleOf(seg), lines: [seg] });
    }
  }
  return out;
}

/**
 * 解析知识库 markdown。
 * @param {string} raw
 * @returns {{fileTitle:string, items:Array<{title:string, content:string, chars:number, tooLong:boolean}>}}
 */
function parseMarkdown(raw) {
  const text = normalize(raw);
  if (!text) return { fileTitle: '', items: [] };

  const lines = text.split('\n');
  const blocks = [];
  let fileTitle = '';
  let cur = null;        // 当前条目 { title, lines }
  let preamble = [];     // 首个 `##` 之前的游离正文

  for (const line of lines) {
    // 条目边界：`##` 且后面紧跟空白（避免把 `###` 误判）
    if (/^##\s+/.test(line)) {
      if (cur) { blocks.push(cur); cur = null; }
      cur = { title: line.replace(/^##\s+/, '').trim(), lines: [] };
      continue;
    }
    // 文件标题：`#`（且非 `##`）——仅在尚未进入条目时生效
    if (/^#\s+/.test(line)) {
      if (!cur && !fileTitle && !preamble.some((l) => l.trim())) {
        fileTitle = line.replace(/^#\s+/, '').trim();
        continue;
      }
      // 条目开始后出现的 `#` 按正文处理（保守，不吞内容）
    }
    if (cur) cur.lines.push(line);
    else preamble.push(line);
  }
  if (cur) blocks.push(cur);

  if (!blocks.length) {
    // 一个 `##` 都没有 → 走兜底
    blocks.push(...splitByParagraph(text));
  } else if (preamble.some((l) => l.trim())) {
    // 有 `##`，但首个条目之前还有游离正文 → 单独成一条「概述」
    blocks.unshift({ title: '概述', lines: preamble });
  }

  const items = [];
  for (const b of blocks) {
    const content = b.lines.join('\n').trim();
    const title = String(b.title || '').trim() || titleOf(content);
    if (!title && !content) continue;
    items.push({
      title,
      content,
      chars: content.length,
      tooLong: content.length > ITEM_MAX_CHARS,
    });
  }
  return { fileTitle, items };
}

module.exports = { parseMarkdown, ITEM_MAX_CHARS, FALLBACK_CHUNK, TITLE_MAX_CHARS };
