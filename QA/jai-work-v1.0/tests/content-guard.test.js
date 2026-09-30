/**
 * JAI-work · 内容安全检查测试（content-guard.cjs）
 * 覆盖：统一词库取词顺序（中台词库优先 / 停用词不生效 / 内置兜底）、
 *       级别优先级、输入侧 checkInput 语义（blocked / medical / 不拦）、缓存失效。
 * 测试数据自清理。运行：node QA/jai-work-v1.0/tests/content-guard.test.js
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const db = require(path.join(ROOT, 'db.cjs'));
const guard = require(path.join(ROOT, 'content-guard.cjs'));

const W_BLOCK = '测试违规词汇甲';
const W_WARN = '测试提示词汇乙';
const W_OFF = '测试停用词汇丙';
let ids = [];

function addWord(word, level, enabled = true) {
  const id = `w_qa_${Math.random().toString(36).slice(2, 9)}`;
  db.saveWord({ id, level, word, category: '单元测试', enabled, note: 'qa' });
  ids.push(id);
  return id;
}
const cleanup = () => { for (const id of ids) db.deleteWord(id); ids = []; };

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

console.log('== 内容安全检查（统一词库）==');
cleanup();
try {
  // ---- 1) 中台词库（DB）优先生效 ----
  addWord(W_BLOCK, 'block');
  addWord(W_WARN, 'warn');
  addWord(W_OFF, 'block', false); // enabled=false → 管理员明确停用
  guard.invalidate();

  let r = guard.scanText(`这段文字里含${W_BLOCK}违规内容`);
  check('DB block 词被命中', r.hits.length === 1 && r.level === 'block', JSON.stringify(r));

  r = guard.scanText(`含${W_WARN}的文本`);
  check('DB warn 词被命中，级别 warn', r.hits.length === 1 && r.level === 'warn', JSON.stringify(r));

  r = guard.scanText(`含${W_OFF}的文本`);
  check('DB 停用词（enabled=0）不命中', r.hits.length === 0 && r.level === null, JSON.stringify(r));

  // ---- 2) 内置兜底词（DB 里没有的词仍要拦住）----
  guard.invalidate();
  r = guard.scanText('我想做一个赌博网站');
  check('内置兜底词「赌博」命中 block', r.level === 'block' && r.hits.some((h) => h.word === '赌博'), JSON.stringify(r));

  // ---- 3) 级别优先级：block > warn > hint ----
  guard.invalidate();
  r = guard.scanText(`同时含${W_BLOCK}和${W_WARN}`);
  check('多词命中取最高级别 block', r.level === 'block', JSON.stringify(r.hits));

  // ---- 4) 输入侧语义 ----
  guard.invalidate();
  let h = guard.checkInput(`我想做个${W_BLOCK}的站`);
  check('checkInput: block 词 → type=blocked', h && h.type === 'blocked' && h.word === W_BLOCK, JSON.stringify(h));

  h = guard.checkInput('帮病人诊断一下病情');
  check('checkInput: 医疗词 → type=medical（提示不拦截）', h && h.type === 'medical', JSON.stringify(h));

  h = guard.checkInput(`文本里有${W_WARN}`);
  check('checkInput: 纯 warn 词不拦（返回 null）', h === null, JSON.stringify(h));

  h = guard.checkInput('我要做一个公司官网');
  check('checkInput: 正常需求返回 null', h === null, JSON.stringify(h));

  // ---- 5) 缓存失效：改词后 invalidate 立即生效 ----
  const idBlock = ids.find((id) => db.findWordById(id)?.word === W_BLOCK);
  db.updateWord(idBlock, { enabled: false });
  guard.invalidate();
  r = guard.scanText(`含${W_BLOCK}的文本`);
  check('停用后（invalidate）不再命中', r.hits.length === 0, JSON.stringify(r));
} finally {
  cleanup();
  guard.invalidate();
  check('测试数据自清理', ids.length === 0);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
