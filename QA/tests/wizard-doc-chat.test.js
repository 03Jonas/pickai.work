/**
 * QA · 向导五入口扩展：上传文档（doc）+ 随便聊聊（chat）
 * 覆盖：doc-parse（md/xlsx/pdf/不支持格式）+ chat 类型 B 组头脑风暴会话收敛
 *       + doc 类型 doc_text 携带 + C2 边界别名映射（doc→portal / chat→site）生成 PRD
 * 运行：node QA/tests/wizard-doc-chat.test.js（模块级独立，不依赖 dev server）
 */
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert');
const SERVER = path.join(__dirname, '..', '..', 'server');
// xlsx：兼容两种依赖布局 —— npm workspaces 下提升到仓库根（2026-10-14 起），旧结构在 server/node_modules
const XLSX = require(
  fs.existsSync(path.join(SERVER, 'node_modules', 'xlsx'))
    ? path.join(SERVER, 'node_modules', 'xlsx')
    : path.join(SERVER, '..', 'node_modules', 'xlsx'),
);

(async () => {
  // 1) md 解析
  const dp = require(path.join(SERVER, 'doc-parse.cjs'));
  const md = await dp.parseDoc('note.md', Buffer.from('# 标题\n\n这是**测试**内容，用来验证解析。'));
  assert.ok(md.ok && md.text.includes('测试'), 'md parse');
  console.log('md ok:', md.chars, 'chars');

  // 2) xlsx 解析（用 xlsx 库反向生成）
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['商品', '价格'], ['咖啡', 30]]), '价目');
  const xbuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const xr = await dp.parseDoc('menu.xlsx', xbuf);
  assert.ok(xr.ok && xr.text.includes('咖啡') && xr.info.sheets.includes('价目'), 'xlsx parse');
  console.log('xlsx ok:', xr.info.sheets);

  // 3) pdf 解析（手写最小 PDF，pdfjs 可重建 xref）
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  const stream = 'BT /F1 12 Tf 20 50 Td (Hello pickai.work doc) Tj ET';
  objs[4] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i <= 5; i++) { offsets[i] = pdf.length; pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xrefPos = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n` + objs.map((_, i) => (i === 0 ? '' : String(offsets[i]).padStart(10, '0') + ' 00000 n \n')).join('');
  pdf += `trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xrefPos}\n%%EOF`;
  const pr = await dp.parseDoc('t.pdf', Buffer.from(pdf, 'latin1'));
  assert.ok(pr.ok && pr.text.includes('Hello JAI'), 'pdf parse: ' + (pr.error || JSON.stringify(pr.text)));
  console.log('pdf ok:', JSON.stringify(pr.text), 'pages:', pr.info.pages);

  // 4) 不支持格式
  const bad = await dp.parseDoc('virus.exe', Buffer.from('MZ'));
  assert.ok(!bad.ok, 'unsupported rejected');

  // 5) chat 类型会话：B 组头脑风暴 + 通用题组收敛
  const c1 = require(path.join(SERVER, 'c1-mock.cjs'));
  const qb = require(path.join(SERVER, 'question-bank.cjs'));
  assert.ok(qb.APP_TYPES.length === 5, '5 app types');
  const s = c1.createSession({ nickname: '测试', project_name: '头脑风暴', type: 'chat', type_name: '头脑风暴' });
  assert.strictEqual(s.queue[0], 'B1', 'B1 first');
  assert.strictEqual(s.queue.length, 5 + 4 + 5 + 5, 'queue = B+F+U+T');
  // 依次回答直到收敛
  let guard = 100;
  let res = await c1.nextStep(s, [], null);
  while (res.kind !== 'done' && guard-- > 0) {
    if (res.kind !== 'question') break;
    const q = res.question;
    if (q.value === 'free') {
      res = await c1.handleAnswer(s, { questionId: q.id, value: undefined, raw: q.id === 'B3' ? '' : `关于${q.label}的想法` });
    } else if (q.value === 'multi') {
      const keys = (q.options || []).slice(0, 1).map((o) => o.key);
      res = await c1.handleAnswer(s, { questionId: q.id, value: keys });
    } else {
      res = await c1.handleAnswer(s, { questionId: q.id, value: (q.options || [])[0]?.key });
    }
  }
  assert.strictEqual(res.kind, 'done', 'chat session converged');
  assert.ok(s.answers.brainstorm.B1 && s.answers.brainstorm.B5, 'brainstorm answers stored');
  assert.ok(res.answerJson.brainstorm && res.answerJson.brainstorm.B1, 'answerJson.brainstorm present');
  console.log('chat session ok: B 组 5 题 + 通用题组收敛，progress.total =', s.queue.length);

  // 6) C2 别名映射生成 PRD（模拟 index.cjs /api/prd 边界）
  const c2 = require(path.join(SERVER, '..', 'engines', 'c2-prd'));
  const TYPE_ALIAS = { doc: 'portal', chat: 'site' };
  const aj = { ...res.answerJson };
  aj.meta = { ...aj.meta, type: TYPE_ALIAS[aj.meta.type], prd_type_alias: aj.meta.type, template_id: aj.meta.template_id || 'none' };
  const prd = c2.buildPrd(aj);
  assert.ok(prd.ok, 'C2 buildPrd ok for chat→site: ' + JSON.stringify(prd.errors || prd.error || ''));
  console.log('C2 prd ok: type =', prd.prd.project.type, 'name =', prd.prd.project.name);

  // 7) doc 类型：meta.doc_text 携带 + 队列为通用题组
  const s2 = c1.createSession({ type: 'doc', type_name: '上传文档', doc_text: '文档内容', doc_name: 'a.md' });
  assert.strictEqual(s2.meta.doc_text, '文档内容', 'doc_text carried');
  assert.ok(!s2.queue.some((id) => ['F5', 'F8', 'F10'].includes(id)), 'doc queue generic only');
  console.log('doc session ok');

  console.log('\n全部通过 ✅');
})().catch((e) => { console.error('FAIL ❌', e.message); process.exit(1); });
