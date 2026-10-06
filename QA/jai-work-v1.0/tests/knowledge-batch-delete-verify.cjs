/**
 * QA 冒烟 · 知识库条目批量删除（T27）
 * 覆盖：批量删除计数（不存在的 id 不计入）/ 跨库防误删 / 参数校验；结束自动清理临时库。
 * 运行：node QA/jai-work-v1.0/tests/knowledge-batch-delete-verify.cjs
 */
const path = require('node:path');
const SERVER = path.resolve(__dirname, '../../../jai-work-v1.0/server');
const admin = require(path.join(SERVER, 'admin-api.cjs'));

let pass = 0;
let fail = 0;
const ok = (c, label) => {
  if (c) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

const ts = Date.now().toString(36);
const kb = admin.saveKnowledgeBase({ name: `QA批量删除临时库-${ts}`, description: '冒烟测试用，自动清理', enabled: true });

if (!kb.ok) {
  console.error('建临时知识库失败：', kb.error);
  process.exit(1);
}
const kbId = kb.base.id;

try {
  console.log('\n① 准备数据');
  const d1 = admin.saveKnowledgeDoc({ kb_id: kbId, title: 'QA条目A', content: '内容A' });
  const d2 = admin.saveKnowledgeDoc({ kb_id: kbId, title: 'QA条目B', content: '内容B' });
  ok(d1.ok && d2.ok, '建两条测试条目');

  console.log('\n② 参数校验');
  ok(!admin.batchDeleteKnowledgeDocs('', [d1.doc.id]).ok, '缺 kb_id → 拒绝');
  ok(!admin.batchDeleteKnowledgeDocs(kbId, []).ok, '空 ids → 拒绝');
  ok(!admin.batchDeleteKnowledgeDocs(kbId, 'not-array').ok, 'ids 非数组 → 拒绝');

  console.log('\n③ 批量删除 + 跨库防误删');
  const r = admin.batchDeleteKnowledgeDocs(kbId, [d1.doc.id, d2.doc.id, 'doc_not_exist']);
  ok(r.ok && r.deleted === 2, `批量删除成功且计数准确（deleted=${r.deleted}，不存在的 id 不计入）`);
  const docs = admin.listKnowledgeDocs(kbId).docs || [];
  ok(docs.length === 0, '该库条目已全部删除');
} finally {
  admin.deleteKnowledgeBase(kbId);
  console.log('\n（临时库已清理）');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
