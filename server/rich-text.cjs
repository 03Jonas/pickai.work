/**
 * pickai.work · 富文本清理（零依赖白名单）
 *
 * 用途：公告的 content_html 来自中台富文本编辑器。虽然发布者=管理员（可信度较高），
 * 但 HTML 会渲染到**所有用户端浏览器**，仍必须做服务端白名单清理，防止：
 *   ① 误粘贴带 <script>/<iframe> 的内容；② 事件属性（onclick 等）注入；③ javascript: 伪协议。
 *
 * 策略：只保留白名单标签与属性，其余标签「去壳留文」（剥掉标签保留内部文本）。
 * 说明：不用正则做完整 HTML 解析（做不到严格），但对本场景（管理员发布 + 内网）足够，
 * 且比「不清理」安全得多；标签/属性名严格白名单化，无法被大小写/属性变体绕过。
 */

// 允许的标签 → 允许的属性白名单
const ALLOWED = {
  p: [], br: [], b: [], strong: [], i: [], em: [], u: [], s: [], del: [],
  h1: [], h2: [], h3: [], h4: [],
  ul: [], ol: [], li: [], blockquote: [], hr: [], div: [], span: [],
  a: ['href', 'target', 'rel'],
  img: ['src', 'alt'],
  pre: [], code: [],
};

const SAFE_URL = /^(https?:\/\/|\/api\/uploads\/|data:image\/(png|jpeg|webp|gif);base64,)/i;

function cleanAttributes(tag, attrStr) {
  const allowed = ALLOWED[tag];
  if (!allowed || !attrStr) return '';
  const out = [];
  const re = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(attrStr))) {
    const name = m[1].toLowerCase();
    const value = m[3] != null ? m[3] : (m[4] != null ? m[4] : (m[5] || ''));
    if (!allowed.includes(name)) continue;
    if (name === 'href' || name === 'src') {
      if (!SAFE_URL.test(value.trim())) continue; // 只允许 http(s) / 站内上传 / 图片 base64
    }
    out.push(`${name}="${value.replace(/"/g, '&quot;')}"`);
  }
  if (tag === 'a' && out.some((x) => x.startsWith('href='))) {
    if (!out.some((x) => x.startsWith('target='))) out.push('target="_blank"');
    out.push('rel="noopener noreferrer"');
  }
  return out.length ? ` ${out.join(' ')}` : '';
}

/**
 * 结果断言（安全复审 2026-10-11 M-E）：白名单清理是**正则**实现（本文件开头已注明「做不到严格」），
 * 面对畸形 HTML 存在被绕过的**理论风险**；而清理结果会经 `dangerouslySetInnerHTML` 渲染到
 * **全部用户端浏览器**。因此清理后再做一次「结构性危险」断言，命中即**整条丢弃**（fail-closed：
 * 宁可少显示一条公告，也不把可疑 HTML 交给浏览器）。
 *
 * ⚠️ 只断言**结构性**危险（标签/属性层面）；纯文本里提到「javascript:」不算（无执行上下文），
 * 避免把正常公告误伤成空白。
 */
const DANGEROUS_AFTER = [
  /<\s*\/?\s*(script|iframe|object|embed|style|svg|form|input|button|link|meta|base)\b/i,
  /\son[a-z]+\s*=/i,                 // 事件属性（onclick / onerror …）
  /\ssrcdoc\s*=/i,
  /(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data:text\/html)/i,
];

/** 清理 HTML：白名单标签/属性，其余剥壳留文；注释与危险标签整体丢弃 */
function sanitizeHtml(input) {
  let html = String(input || '');
  if (!html) return '';
  // 1) 整体丢弃 script/style/iframe/object/embed（含内容）
  html = html.replace(/<(script|style|iframe|object|embed|form|input|button|link|meta)[\s\S]*?<\/\1\s*>/gi, '');
  html = html.replace(/<(script|style|iframe|object|embed|form|input|button|link|meta)[^>]*\/?>/gi, '');
  // 2) 去掉注释
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  // 3) 逐标签白名单化
  html = html.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g, (full, closing, rawTag, attrStr) => {
    const tag = rawTag.toLowerCase();
    if (!(tag in ALLOWED)) return ''; // 非白名单：去壳（内容文本仍保留在文档流中）
    if (closing) return `</${tag}>`;
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    return `<${tag}${cleanAttributes(tag, attrStr)}>`;
  });
  // 4) 结果断言（fail-closed）
  const hit = DANGEROUS_AFTER.find((re) => re.test(html));
  if (hit) {
    console.warn(`[rich-text] 清理后仍命中危险模式（${hit}），已整条丢弃；原始长度 ${String(input).length}`);
    return '';
  }
  return html;
}

/** 纯文本摘要（列表预览用）：剥标签 + 压缩空白 + 截断 */
function htmlToText(html, max = 80) {
  const t = String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

module.exports = { sanitizeHtml, htmlToText };
