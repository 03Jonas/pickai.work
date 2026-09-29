/**
 * 敏感词批量导入测试（adminB.importWords，进程内直连）
 * 覆盖：新增 / 重复跳过 / 重复覆盖 / 空词无效 四种场景，测试数据自清理。
 * 运行：node QA/jai-work-v1.0/tests/words-import.test.js
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const db = require(path.join(ROOT, 'db.cjs'));
const adminB = require(path.join(ROOT, 'admin-b.cjs'));

const TEST_WORDS = ['测试词甲', '测试词乙', '测试词丙', '测试词丁'];
const cleanup = () => {
  for (const w of TEST_WORDS) {
    const row = db.findWordByText(w);
    if (row) db.deleteWord(row.id);
  }
};

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

console.log('== 敏感词批量导入 ==');
cleanup();
try {
  // 1) 新增（skip 模式下新词照常插入）
  const r1 = adminB.importWords([
    { word: '测试词甲', level: 'block', category: '测试', note: '导入测试' },
    { word: '测试词乙', level: 'warn' },
    { word: '测试词丙', level: 'hint' },
  ], 'skip');
  check('新增 3 条', r1.inserted === 3 && r1.skipped === 0, JSON.stringify(r1));

  // 2) 重复跳过（含与内置词「最好」重复）
  const r2 = adminB.importWords([
    { word: '测试词甲', level: 'block' },
    { word: '最好', level: 'block' },
  ], 'skip');
  check('重复跳过 2 条', r2.inserted === 0 && r2.skipped === 2, JSON.stringify(r2));

  // 3) 重复覆盖：级别/分类/备注被更新，未填字段保留原值
  const r3 = adminB.importWords([
    { word: '测试词甲', level: 'hint', category: '改后', note: '已覆盖' },
    { word: '测试词乙', level: 'block', category: '', note: '' },
  ], 'overwrite');
  const t1 = db.findWordByText('测试词甲');
  const t2 = db.findWordByText('测试词乙');
  check('覆盖 2 条', r3.updated === 2 && r3.inserted === 0, JSON.stringify(r3));
  check('覆盖后字段生效', t1.level === 'hint' && t1.category === '改后' && t1.note === '已覆盖');
  check('空字段保留原值', t2.level === 'block' && (t2.category || '') !== '', `level=${t2.level} category=${t2.category}`);

  // 4) 空词 → invalid
  const r4 = adminB.importWords([{ word: '   ', level: 'warn' }, {}, null], 'skip');
  check('空词/空行/null 计 invalid', r4.invalid === 3 && r4.inserted === 0, JSON.stringify(r4));

  // 5) 缺省 level 兜底 warn
  adminB.importWords([{ word: '测试词丁' }], 'skip');
  check('缺省级别兜底 warn', db.findWordByText('测试词丁').level === 'warn');
} finally {
  cleanup();
  check('测试数据自清理', TEST_WORDS.every((w) => !db.findWordByText(w)));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
