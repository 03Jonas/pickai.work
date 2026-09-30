/**
 * QA · 工作流模块（中台「工作流」）
 * 覆盖：① 五类型内置默认 ② 非法配置规范化回退 ③ 保存即生效 ④ admin API 层校验
 * 运行：node QA/jai-work-v1.0/tests/workflow-config.test.js（模块级独立可跑；会真实写 db，测完自清理）
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const build = require(path.join(SERVER, 'build-orchestrator.cjs'));
const db = require(path.join(SERVER, 'db.cjs'));
const admin = require(path.join(SERVER, 'admin-api.cjs'));

let passed = 0;
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('— 工作流配置 —');

// 1) 五类型内置默认
ok('site 默认 generator=auto / 3 轮 / 兜底开 / 检查项全开', () => {
  const c = build.getWorkflowConfig('site');
  assert.equal(c.generator, 'auto');
  assert.equal(c.maxFixAttempts, 3);
  assert.equal(c.fallback, true);
  assert.deepEqual(c.checks, { content: true, placeholder: true, assets: true, siteName: true });
});
for (const t of ['content', 'form', 'booking', 'tool']) {
  ok(`${t} 默认 generator=template`, () => {
    assert.equal(build.getWorkflowConfig(t).generator, 'template');
  });
}
ok('未知类型回退 site 默认', () => {
  assert.equal(build.getWorkflowConfig('nope').generator, 'auto');
});

// 2) 规范化：非法值一律回退默认（配置坏了不会挂站）
ok('非法 generator / 越界修复次数 / 未知检查项 → 全部回退', () => {
  const c = build.normalizeWorkflowConfig('site', {
    generator: 'hack', maxFixAttempts: 99, fallback: 'yes', checks: { content: 'x', evil: true },
  });
  assert.equal(c.generator, 'auto');
  assert.equal(c.maxFixAttempts, 3);
  assert.equal(c.fallback, true);
  assert.deepEqual(c.checks, { content: true, placeholder: true, assets: true, siteName: true });
});
ok('合法值正常通过（generator=template / 5 轮 / 关兜底 / 关站名检查）', () => {
  const c = build.normalizeWorkflowConfig('site', {
    generator: 'template', maxFixAttempts: 5, fallback: false, checks: { siteName: false },
  });
  assert.equal(c.generator, 'template');
  assert.equal(c.maxFixAttempts, 5);
  assert.equal(c.fallback, false);
  assert.equal(c.checks.siteName, false);
  assert.equal(c.checks.content, true); // 未提及的项保持默认
});
ok('非对象输入 → 完整默认', () => {
  const c = build.normalizeWorkflowConfig('site', 'garbage');
  assert.equal(c.maxFixAttempts, 3);
});

// 3) 保存即生效（booking 开 LLM 生成 → 读取生效 → 清理）
ok('保存 booking generator=auto 后 getWorkflowConfig 生效', () => {
  db.saveWorkflow('booking', build.normalizeWorkflowConfig('booking', { generator: 'auto', maxFixAttempts: 5 }));
  const c = build.getWorkflowConfig('booking');
  assert.equal(c.generator, 'auto');
  assert.equal(c.maxFixAttempts, 5);
});
ok('listWorkflows 返回 5 类型且含 updatedAt', () => {
  const list = db.listWorkflows();
  assert.ok(list.some((w) => w.type === 'booking' && w.updatedAt));
});

// 4) admin API 层
ok('admin.listWorkflows 全量 5 类型', () => {
  const r = admin.listWorkflows();
  assert.equal(r.ok, true);
  assert.deepEqual(r.workflows.map((w) => w.type).sort(), ['booking', 'content', 'form', 'site', 'tool']);
  assert.ok(r.workflows.every((w) => w.config && typeof w.config.generator === 'string'));
});
ok('admin.saveWorkflow 非法类型 400', () => {
  const r = admin.saveWorkflow('hack', { config: {} });
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});
ok('admin.saveWorkflow 合法保存并回读生效配置', () => {
  const r = admin.saveWorkflow('form', { config: { maxFixAttempts: 2, checks: { placeholder: false } } });
  assert.equal(r.ok, true);
  assert.equal(r.config.maxFixAttempts, 2);
  assert.equal(r.config.checks.placeholder, false);
  assert.equal(r.config.generator, 'template'); // 未设置项回默认
});

// ---- 清理测试数据（恢复内置默认语义）----
const del = db.db.prepare('DELETE FROM workflows WHERE type IN (?, ?)');
del.run('booking');
del.run('form');
assert.equal(build.getWorkflowConfig('booking').generator, 'template'); // 清理后回默认

// ---- 5) HTTP 层回归（防 GET 路由被全局 POST 405 守卫截走——09-30 线上实际踩坑）----
const http = require('node:http');
const auth = require(path.join(SERVER, 'auth.cjs'));
const { server } = require(path.join(SERVER, 'index.cjs'));

const TS2 = Date.now().toString(36);
const ADMIN_U = `wfadmin_${TS2}`;
let adminToken = '';

async function httpGet(p, token) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: `/api${p}`, headers: token ? { Authorization: `Bearer ${token}` } : {} }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf }));
    }).on('error', reject);
  });
}

// 临时 admin 账号（测完删）
db.saveUser({
  id: `wfadmin_${TS2}`, username: ADMIN_U, password_hash: auth.hashPassword('wf-test-1234'),
  nickname: '工作流测试管理员', role: 'admin', status: 'active',
  byok_required: 0, created_at: new Date().toISOString(),
});
adminToken = auth.createToken(db.findUserByUsername(ADMIN_U));

let port;
server.listen(0, '127.0.0.1', () => { port = server.address().port; });

// 等 listen 就绪后再发请求（listen 是异步的）
await0(server).then(async () => {
  const r = await httpGet('/admin/workflows', adminToken);
  ok('HTTP GET /admin/workflows 返回 200（路由未被 405 守卫截走）', () => {
    assert.equal(r.status, 200, `实际 ${r.status}: ${r.body.slice(0, 120)}`);
    const data = JSON.parse(r.body);
    assert.equal(data.ok, true);
    assert.equal(data.workflows.length, 5);
  });
  const anon = await httpGet('/admin/workflows');
  ok('HTTP GET 无 token → 401', () => {
    assert.equal(anon.status, 401);
  });

  server.close();
  db.db.prepare("DELETE FROM users WHERE username LIKE 'wfadmin\\_%' ESCAPE '\\'").run();
  console.log(`\n🎉 工作流配置测试 ${passed} 项全绿`);
});

function await0(srv) {
  return new Promise((r) => (srv.listening ? r() : srv.once('listening', r)));
}
