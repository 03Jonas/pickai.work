/**
 * JAI-work · B4 行业模板 CRUD 回归
 *
 * 覆盖：内置清单落库播种（幂等）/ 分组下发结构（与旧硬编码一致）/ 中台 CRUD 与校验 /
 *       停用不下发 / 删除 / HTTP 接口鉴权与端到端（新增 → /api/meta 可见 → 删除）
 *
 * 运行：node QA/jai-work-v1.0/tests/industry-templates.test.js（自包含，server.listen(0)）
 * 收尾：删除本测试创建的模板行，不动内置数据。
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const S = (f) => path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server', f);
const db = require(S('db.cjs'));
const auth = require(S('auth.cjs'));
const admin = require(S('admin-api.cjs'));
const qb = require(S('question-bank.cjs'));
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
      host: '127.0.0.1',
      port,
      path: `/api${p}`,
      method,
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

(async () => {
  console.log('— B4 行业模板 CRUD 回归 —\n');

  const created = [];

  console.log('== 播种与分组 ==');
  await check('播种幂等：再次播种返回 0', () => {
    assert.strictEqual(db.seedIndustryTemplatesIfEmpty(qb.TEMPLATES), 0);
  });
  await check('内置清单已落库（≥10 条）', () => {
    assert.ok(db.countIndustryTemplates() >= 10, `实际 ${db.countIndustryTemplates()}`);
  });
  await check('分组结构与旧硬编码一致（{mode:[{id,name,desc}]}）', () => {
    const g = db.groupIndustryTemplates();
    assert.ok(Array.isArray(g.site) && g.site.length > 0, 'site 组应非空');
    const first = g.site[0];
    assert.ok(first.id && first.name && typeof first.desc === 'string', JSON.stringify(first));
    assert.deepStrictEqual(Object.keys(first).sort(), ['desc', 'id', 'name']);
  });

  console.log('\n== 中台 CRUD 与校验 ==');
  await check('新增：名称必填', () => {
    assert.strictEqual(admin.saveIndustryTemplate({ mode: 'site', name: '' }).ok, false);
  });
  await check('新增：名称超 30 字被拒', () => {
    const r = admin.saveIndustryTemplate({ mode: 'site', name: 'x'.repeat(31) });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /30/);
  });
  await check('新增：模式不存在被拒', () => {
    const r = admin.saveIndustryTemplate({ mode: 'no_such_mode', name: 'X' });
    assert.strictEqual(r.ok, false);
  });
  await check('新增成功并落库', () => {
    const r = admin.saveIndustryTemplate({ mode: 'site', name: 'QA测试模板', desc: '回归用' });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    created.push(r.template.id);
    assert.strictEqual(db.findIndustryTemplate(r.template.id).name, 'QA测试模板');
  });
  await check('编辑：改名生效且 id 不变', () => {
    const id = created[0];
    const r = admin.saveIndustryTemplate({ id, mode: 'site', name: 'QA测试模板2' });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.template.id, id);
    assert.strictEqual(db.findIndustryTemplate(id).name, 'QA测试模板2');
  });
  await check('编辑不存在的 id → 404', () => {
    const r = admin.saveIndustryTemplate({ id: 'tpl_not_exist', mode: 'site', name: 'X' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.status, 404);
  });
  await check('停用后不再出现在下发分组', () => {
    const id = created[0];
    admin.saveIndustryTemplate({ id, mode: 'site', name: 'QA测试模板2', enabled: 0 });
    const g = db.groupIndustryTemplates();
    assert.ok(!(g.site || []).some((x) => x.id === id), '停用项不应下发');
    assert.ok((g.site || []).length > 0, '内置项仍应下发');
  });
  await check('删除成功', () => {
    const id = created[0];
    assert.strictEqual(admin.deleteIndustryTemplate(id).ok, true);
    assert.strictEqual(db.findIndustryTemplate(id), null);
  });
  await check('删除不存在 → 404', () => {
    const r = admin.deleteIndustryTemplate('tpl_not_exist');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.status, 404);
  });

  console.log('\n== HTTP 接口 ==');
  const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  const adminRow = db.findUserByUsername(process.env.JAI_ADMIN_USER || 'admin');
  const token = adminRow ? auth.createToken(adminRow) : null;
  try {
    await check('GET /api/admin/industry-templates 无 token → 401', async () => {
      const r = await httpReq('GET', port, '/admin/industry-templates');
      assert.strictEqual(r.status, 401, JSON.stringify(r.data));
    });
    await check('GET 返回模板列表（带 token）', async () => {
      const r = await httpReq('GET', port, '/admin/industry-templates', null, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.ok(Array.isArray(r.data.templates));
    });
    await check('POST 新增 → 用户端 /api/meta 立即可见 → DELETE 后消失', async () => {
      const name = `QA可见模板${TS}`;
      const cr = await httpReq('POST', port, '/admin/industry-templates', { mode: 'site', name }, token);
      assert.strictEqual(cr.status, 200, JSON.stringify(cr.data));
      const id = cr.data.template.id;
      created.push(id);
      const meta = await httpReq('GET', port, '/meta');
      assert.ok((meta.data.templates.site || []).some((x) => x.id === id), '新模板应下发到 /api/meta');
      const dr = await httpReq('DELETE', port, `/admin/industry-templates/${encodeURIComponent(id)}`, null, token);
      assert.strictEqual(dr.status, 200, JSON.stringify(dr.data));
      const meta2 = await httpReq('GET', port, '/meta');
      assert.ok(!(meta2.data.templates.site || []).some((x) => x.id === id), '删除后不应再下发');
    });
  } finally {
    server.close();
  }

  // 清理
  try {
    for (const id of created) db.deleteIndustryTemplate(id);
  } catch (e) {
    console.log(`  ⚠️ 清理告警：${e.message}`);
  }

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n❌ 测试异常：', e);
  process.exit(1);
});
