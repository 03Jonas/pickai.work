/**
 * JAI-work · B13 知识库回归
 *
 * 覆盖：
 *   A. md 解析（制作规范：`##` 为条目边界 / `#` 仅作文件标题 / `###` 归入正文 / 兜底切分 / 超长标注）
 *   B. 数据层（库与条目 CRUD、级联删除、停用静默跳过、预算截断）
 *   C. 引擎注入（llmNodeExtras 返回 knowledgeText；顺序上 Skill 在前、知识库在后）
 *   D. HTTP 接口（鉴权、CRUD、md 导入预览与入库）
 *
 * 运行：node QA/jai-work-v1.0/tests/knowledge.test.js（自包含，server.listen(0)）
 * 收尾：删除本测试创建的知识库（级联清条目）与临时工作流配置。
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const S = (f) => path.join(ROOT, 'server', f);
const db = require(S('db.cjs'));
const auth = require(S('auth.cjs'));
const admin = require(S('admin-api.cjs'));
const build = require(S('build-orchestrator.cjs'));
const kbMd = require(S('kb-md.cjs'));
const snap = require('./helpers/db-snapshot.cjs');
const { server } = require(S('index.cjs'));

const TS = Date.now().toString(36);
let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    pass++;
  } catch (e) {
    console.log(`  ❌ ${name}\n     ${e.message}`);
    fail++;
  }
}

function httpReq(method, port, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1', port, path: `/api${p}`, method,
      headers: {
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(buf); } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const MD_SAMPLE = [
  '# 悠享瑜伽馆资料',
  '',
  '## 门店营业时间',
  '周二至周日 10:00-21:00，周一闭馆。',
  '',
  '## 课程价目表',
  '- 单次体验课：88 元',
  '- 10 次卡：680 元',
  '',
  '## 会员卡规则',
  '充值 2000 元起，有效期 12 个月。',
  '### 转让说明',
  '可转让一次，需到店办理。',
].join('\n');

const createdKb = [];
const KB1 = `kb_qa_${TS}`;

(async () => {
  console.log('— B13 知识库回归 —\n');

  // ---------------- A. md 解析 ----------------
  console.log('== A. md 解析（制作规范）==');
  await check('`##` 为条目边界：3 条；`#` 作文件标题不切条', () => {
    const r = kbMd.parseMarkdown(MD_SAMPLE);
    assert.strictEqual(r.fileTitle, '悠享瑜伽馆资料');
    assert.strictEqual(r.items.length, 3, JSON.stringify(r.items.map((x) => x.title)));
    assert.deepStrictEqual(r.items.map((x) => x.title), ['门店营业时间', '课程价目表', '会员卡规则']);
  });
  await check('`###` 归入所属条目，不单独成条', () => {
    const r = kbMd.parseMarkdown(MD_SAMPLE);
    const last = r.items[2];
    assert.ok(last.content.includes('### 转让说明'), '子标题应保留在正文中');
    assert.strictEqual(r.items.length, 3);
  });
  await check('兜底：整篇无 `##` → 按空行段落切，标题取首行', () => {
    const r = kbMd.parseMarkdown('第一段内容。\n\n第二段内容。\n\n第三段。');
    assert.strictEqual(r.items.length, 3);
    assert.strictEqual(r.items[0].title, '第一段内容。');
  });
  await check('兜底：无空行超长 → 按约 1000 字切块', () => {
    const r = kbMd.parseMarkdown('无空行超长内容'.repeat(400)); // 2800 字
    assert.strictEqual(r.items.length, 3);
    assert.deepStrictEqual(r.items.map((x) => x.chars), [1000, 1000, 800]);
  });
  await check('`##` 下超长正文 → 保留单条并标注 tooLong', () => {
    const r = kbMd.parseMarkdown(`## 超长条目\n${'内容'.repeat(1200)}`);
    assert.strictEqual(r.items.length, 1);
    assert.strictEqual(r.items[0].tooLong, true);
  });
  await check('空输入不崩', () => {
    assert.deepStrictEqual(kbMd.parseMarkdown(''), { fileTitle: '', items: [] });
    assert.deepStrictEqual(kbMd.parseMarkdown(null), { fileTitle: '', items: [] });
  });

  // ---------------- B. 数据层 ----------------
  console.log('\n== B. 数据层 ==');
  await check('建库 + 加条目', () => {
    db.saveKnowledgeBase({ id: KB1, name: 'QA知识库', description: '回归用', enabled: 1 });
    createdKb.push(KB1);
    db.saveKnowledgeDoc({ id: `${KB1}_d1`, kb_id: KB1, title: '营业时间', content: '周二至周日 10:00-21:00', sort_order: 1 });
    db.saveKnowledgeDoc({ id: `${KB1}_d2`, kb_id: KB1, title: '价目表', content: '单次 88 元', sort_order: 2 });
    assert.strictEqual(db.findKnowledgeBase(KB1).name, 'QA知识库');
    assert.strictEqual(db.countKnowledgeDocs(KB1), 2);
  });
  await check('注入取文：格式为「### 标题 + 正文」', () => {
    const blocks = db.loadKnowledgeText([KB1]);
    assert.strictEqual(blocks.length, 2);
    assert.match(blocks[0], /^### 营业时间\n/);
  });
  await check('停用库 → 静默跳过（不报错、返回空）', () => {
    db.saveKnowledgeBase({ id: KB1, name: 'QA知识库', enabled: 0 });
    assert.deepStrictEqual(db.loadKnowledgeText([KB1]), []);
    db.saveKnowledgeBase({ id: KB1, name: 'QA知识库', enabled: 1 }); // 还原
  });
  await check('不存在的库 id → 跳过，不影响其它库', () => {
    const blocks = db.loadKnowledgeText(['kb_not_exist', KB1]);
    assert.strictEqual(blocks.length, 2);
  });
  await check('预算截断：总量超预算即停', () => {
    const blocks = db.loadKnowledgeText([KB1], 10); // 预算 10 字
    assert.ok(blocks.length <= 1, `实际 ${blocks.length} 条`);
    if (blocks.length) assert.ok(blocks[0].includes('（已截断）'), blocks[0]);
  });
  await check('级联删除：删库同时清条目', () => {
    db.deleteKnowledgeBase(KB1);
    assert.strictEqual(db.findKnowledgeBase(KB1), null);
    assert.strictEqual(db.countKnowledgeDocs(KB1), 0);
  });

  // ---------------- C. 引擎注入 ----------------
  console.log('\n== C. 引擎注入 ==');
  await check('llmNodeExtras 返回 knowledgeText，且 Skill 与知识库分列', () => {
    const id = `kb_qa2_${TS}`;
    db.saveKnowledgeBase({ id, name: '注入库', enabled: 1 });
    createdKb.push(id);
    db.saveKnowledgeDoc({ id: `${id}_d1`, kb_id: id, title: '门店信息', content: '10:00-21:00' });
    const x = build.llmNodeExtras('generate', { nodeKnowledge: { generate: [id] } });
    assert.match(x.knowledgeText, /门店信息/);
    assert.strictEqual(typeof x.skillText, 'string');
    db.deleteKnowledgeBase(id);
  });
  await check('默认工作流配置含 nodeKnowledge（4 节点空数组）', () => {
    const cfg = build.getWorkflowConfig('site');
    assert.deepStrictEqual(cfg.nodeKnowledge, { chat: [], prd: [], generate: [], fix: [] });
  });
  await check('nodeKnowledge 归一化：每节点上限 5 个', () => {
    const many = Array.from({ length: 8 }, (_, i) => `kb_x${i}`);
    const cfg = build.normalizeWorkflowConfig('site', { nodeKnowledge: { generate: many } });
    assert.strictEqual(cfg.nodeKnowledge.generate.length, 5);
  });

  // ---------------- D. HTTP ----------------
  console.log('\n== D. HTTP 接口 ==');
  const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  const adminRow = db.findUserByUsername(process.env.JAI_ADMIN_USER || 'admin');
  const token = adminRow ? auth.createToken(adminRow) : null;
  const HTTP_KB = `kb_http_${TS}`;
  try {
    await check('GET /api/admin/knowledge 无 token → 401', async () => {
      const r = await httpReq('GET', port, '/admin/knowledge');
      assert.strictEqual(r.status, 401);
    });
    await check('POST 建库 → GET 列表可见（含条目数与挂载字段）', async () => {
      const cr = await httpReq('POST', port, '/admin/knowledge', { name: 'QA-HTTP库', description: 'x' }, token);
      assert.strictEqual(cr.status, 200, JSON.stringify(cr.data));
      createdKb.push(cr.data.base.id);
      const ls = await httpReq('GET', port, '/admin/knowledge', null, token);
      assert.strictEqual(ls.status, 200);
      const one = ls.data.bases.find((b) => b.id === cr.data.base.id);
      assert.ok(one, '新建的库应出现在列表');
      assert.strictEqual(one.docCount, 0);
      assert.ok(Array.isArray(one.usage));
    });
    await check('POST 建库缺名称 → 400', async () => {
      const r = await httpReq('POST', port, '/admin/knowledge', { name: '' }, token);
      assert.strictEqual(r.status, 400);
    });
    await check('md 导入 preview=true 只解析不入库', async () => {
      const cr = await httpReq('POST', port, '/admin/knowledge', { name: 'QA-预览库' }, token);
      createdKb.push(cr.data.base.id);
      const kbId = cr.data.base.id;
      const r = await httpReq('POST', port, '/admin/knowledge/import',
        { kb_id: kbId, text: MD_SAMPLE, preview: true }, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.preview, true);
      assert.strictEqual(r.data.items.length, 3);
      const docs = await httpReq('GET', port, `/admin/knowledge/${kbId}/docs`, null, token);
      assert.strictEqual(docs.status, 200);
      assert.strictEqual(docs.data.docs.length, 0, 'preview 不应入库');
    });
    await check('md 导入正式入库 → 3 条条目', async () => {
      // 先建库（HTTP_KB 尚未创建）
      const cr = await httpReq('POST', port, '/admin/knowledge', { name: 'QA-HTTP导入库' }, token);
      createdKb.push(cr.data.base.id);
      const kbId = cr.data.base.id;
      const r = await httpReq('POST', port, '/admin/knowledge/import', { kb_id: kbId, text: MD_SAMPLE }, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.imported, 3);
      const docs = await httpReq('GET', port, `/admin/knowledge/${kbId}/docs`, null, token);
      assert.strictEqual(docs.data.docs.length, 3);
    });
    await check('条目新增 + 删除', async () => {
      const cr = await httpReq('POST', port, '/admin/knowledge', { name: 'QA-条目库' }, token);
      createdKb.push(cr.data.base.id);
      const kbId = cr.data.base.id;
      const add = await httpReq('POST', port, '/admin/knowledge/docs',
        { kb_id: kbId, title: '手写条目', content: '内容' }, token);
      assert.strictEqual(add.status, 200, JSON.stringify(add.data));
      const del = await httpReq('DELETE', port, `/admin/knowledge/docs/${add.data.doc.id}`, null, token);
      assert.strictEqual(del.status, 200);
    });
    await check('DELETE 知识库（级联）', async () => {
      const cr = await httpReq('POST', port, '/admin/knowledge', { name: 'QA-待删库' }, token);
      const kbId = cr.data.base.id;
      await httpReq('POST', port, '/admin/knowledge/import', { kb_id: kbId, text: MD_SAMPLE }, token);
      const del = await httpReq('DELETE', port, `/admin/knowledge/${kbId}`, null, token);
      assert.strictEqual(del.status, 200);
      assert.strictEqual(db.findKnowledgeBase(kbId), null);
      assert.strictEqual(db.countKnowledgeDocs(kbId), 0);
    });
  } finally {
    server.close();
  }

  // ---------------- 清理 ----------------
  try {
    for (const id of createdKb) db.deleteKnowledgeBase(id);
  } catch (e) {
    console.log(`  ⚠️ 清理告警：${e.message}`);
  }

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n❌ 测试异常：', e);
  process.exit(1);
});
