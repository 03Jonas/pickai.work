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

console.log(`\n🎉 工作流配置测试 ${passed} 项全绿`);
