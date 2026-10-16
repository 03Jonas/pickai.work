/**
 * pickai.work · 内容安全检查（统一词库 · 输入侧 A23 + 产物侧 C11 共用）
 *
 * 【解决的问题】
 * 原先存在两套互不相通的词表：
 *   1. DB `sensitive_words` —— 中台「敏感词库」可管理，三级 block / warn / hint
 *   2. `question-bank.cjs` 里硬编码的 BLOCK_WORDS / MEDICAL_WORDS —— 只有对话输入侧在用
 * 后果一：管理员在中台改词库，实际拦截行为**完全不变**（改了不生效）。
 * 后果二：生成产物（LLM 现场写出的 HTML）侧**零检查**——用户换个说法绕开输入拦截，
 *        生成出来的内容就没人管了（2026-09-30 产物路径改为 LLM 任意生成后，风险上升）。
 *
 * 【取词顺序】DB 启用词（block/warn/hint）→ 内置兜底词（仅补 DB 里压根没有的词）。
 *   注意语义差别：DB 里把某词 enabled=0 = 管理员**明确停用**，此时不会再用内置词补回来；
 *   只有 DB 里完全不存在该词条时才用内置词兜底，保证基础合规底线不会因空库而失效。
 *
 * 【用法】
 *   checkInput(raw)   → 对话输入侧：命中 block 级返回 {type:'blocked'}，医疗类返回 {type:'medical'}
 *   scanText(text)    → 产物侧：返回 { hits:[{word,level,category}], level }
 *   invalidate()      → 词库变更（中台增删改/导入）后清缓存
 */

const { BLOCK_WORDS, MEDICAL_WORDS } = require('./question-bank.cjs');

const CACHE_TTL_MS = 5000; // 词库缓存 5s：中台改词后最迟 5s 生效，避免每次扫描都查库
const LEVEL_WEIGHT = { block: 3, warn: 2, hint: 1 };

let cache = null; // { words, at }

/** 内置兜底词表（仅当 DB 中不存在该词条时启用） */
function builtinWords() {
  return [
    ...BLOCK_WORDS.map((w) => ({ word: w, level: 'block', category: '内置·违规词' })),
    ...MEDICAL_WORDS.map((w) => ({ word: w, level: 'hint', category: '内置·医疗提示' })),
  ];
}

/**
 * 载入生效词表（DB 优先 + 内置兜底 + 5s 缓存）
 * @returns {Array<{word:string, level:string, category:string}>}
 */
function loadWords() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.words;

  let rows = [];
  try {
    // 惰性 require：单测环境没有 DB 时不影响本模块可用（退回内置词）
    const db = require('./db.cjs');
    rows = db.listWords() || [];
  } catch {
    rows = [];
  }

  const present = new Set(rows.map((r) => String(r.word)));
  const words = rows
    .filter((r) => r.enabled)
    .map((r) => ({ word: String(r.word), level: r.level || 'warn', category: r.category || '' }));
  // 内置兜底：只补 DB 里完全没有的词（被管理员停用的词不补回来）
  for (const b of builtinWords()) {
    if (!present.has(b.word)) words.push(b);
  }

  cache = { words, at: now };
  return words;
}

/** 清缓存（中台增删改词条 / 批量导入后调用，让改动立即生效） */
function invalidate() { cache = null; }

/**
 * 扫描一段文本，找出命中的词
 * @param {string} text
 * @returns {{ hits: Array<{word:string,level:string,category:string}>, level: 'block'|'warn'|'hint'|null }}
 */
function scanText(text) {
  const src = String(text || '');
  if (!src) return { hits: [], level: null };
  const hits = [];
  for (const w of loadWords()) {
    if (w.word && src.includes(w.word)) hits.push({ ...w });
  }
  let level = null;
  for (const h of hits) {
    if (!level || (LEVEL_WEIGHT[h.level] || 0) > (LEVEL_WEIGHT[level] || 0)) level = h.level;
  }
  return { hits, level };
}

/**
 * 对话输入侧检测（保持旧 checkBlocked 的返回语义，调用方无需改判分支）
 * - block 级 → { type:'blocked' }，调用方拦截
 * - 医疗类 / hint 级 → { type:'medical' }，调用方给"范围限制"提示但不拦
 * - warn 级 → 不拦（输入侧只拦红线，提示类留给产物侧）→ 返回 null
 * @returns {{ word:string, type:'blocked'|'medical', level:string, category:string }|null}
 */
function checkInput(text) {
  const { hits } = scanText(text);
  if (!hits.length) return null;

  const blocked = hits.find((h) => h.level === 'block');
  if (blocked) return { word: blocked.word, type: 'blocked', level: 'block', category: blocked.category };

  const medical = hits.find((h) => String(h.category).includes('医疗')) || hits.find((h) => h.level === 'hint');
  if (medical) return { word: medical.word, type: 'medical', level: medical.level, category: medical.category };

  return null;
}

module.exports = { checkInput, scanText, invalidate, loadWords };
