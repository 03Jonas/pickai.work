/**
 * QA · 工作流 v3（可配置工作流框架：输入方式 / 产出物形态 / 状态 / 可见范围）
 * 运行：node QA/jai-work-v1.0/tests/workflow-v3.test.js（模块级独立可跑；真实写 db，测完自清理）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md
 *
 * 覆盖：
 *  1. 产出物注册表（selectable 排除暂缓项 / 非法回退 / normalizeOutputs / multiFile）
 *  2. v3 默认值（status / audience / outputs / input）
 *  3. **旧 v2 存档行为不变**（迁移基线解耦，generate 节点 skill 不被意外回填）
 *  4. input 归一化（非法 kind 回退、accept 白名单、cardSkill）
 *  5. status / audience 归一化与类型过滤
 *  6. appTypesWithOverrides 过滤（草稿·禁用不下发 / role 匹配 / 未登录不下发 / 下发 input·outputs）
 *  7. createMode 支持新字段
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const ENGINES = path.join(__dirname, '../../../jai-work-v1.0/engines');
const build = require(path.join(SERVER, 'build-orchestrator.cjs'));
const db = require(path.join(SERVER, 'db.cjs'));
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const artifacts = require(path.join(ENGINES, 'artifacts', 'index.js'));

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

const TS = Date.now().toString(36);
console.log('— 工作流 v3 · 可配置工作流框架 —');

// 工作流存档是用户的真实数据：快照 → 清空 → 测完还原（见 helpers/db-snapshot.cjs）
const snap = require('./helpers/db-snapshot.cjs');
const wfSnap = snap.snapshot(db.db, 'workflows');
db.db.prepare('DELETE FROM workflows').run();

// ---- 1. 产出物注册表 ----
ok('注册表：selectable 排除暂缓项（exe）；非法 id 回退 html', () => {
  const ids = artifacts.selectable().map((a) => a.id);
  assert.ok(ids.includes('html') && ids.includes('xlsx'), '应含 html / xlsx');
  assert.ok(!ids.includes('exe'), 'exe 本期暂缓，不应出现在可选项中');
  assert.equal(artifacts.get('nope').id, 'html', '未知 id 回退默认');
  assert.equal(artifacts.isSelectable('exe'), false);
});

ok('normalizeOutputs：剔除非法与暂缓项、去重；全空回退 [html]', () => {
  assert.deepEqual(artifacts.normalizeOutputs(['xlsx', 'bad', 'xlsx', 'exe']), ['xlsx']);
  assert.deepEqual(artifacts.normalizeOutputs([]), ['html']);
  assert.deepEqual(artifacts.normalizeOutputs(null), ['html']);
  assert.deepEqual(artifacts.normalizeOutputs(['md', 'docx']), ['md', 'docx']);
});

ok('multiFile 决定是否打包：多文件打包、单文件直给', () => {
  assert.equal(artifacts.isMultiFile('html'), true, 'html 多文件 → 打包');
  assert.equal(artifacts.isMultiFile('code'), true, '源码包多文件 → 打包');
  assert.equal(artifacts.isMultiFile('xlsx'), false, 'xlsx 单文件 → 不打包');
  assert.equal(artifacts.isMultiFile('md'), false);
});

// ---- 2. v3 默认值 ----
ok('内置五模式：v3 默认 status=active / audience=public / outputs=[html] / input.kind=qa', () => {
  for (const m of ['site', 'portal', 'tool', 'chat']) {
    const c = build.getWorkflowConfig(m);
    assert.equal(c.v, build.CONFIG_VERSION);
    assert.equal(c.status, 'active', `${m} status`);
    assert.deepEqual(c.audience, { scope: 'public', roles: [], userIds: [] }, `${m} audience`);
    assert.deepEqual(c.outputs, ['html'], `${m} outputs`);
    assert.equal(c.input.kind, 'qa', `${m} input.kind`);
  }
});

ok('doc 模式：旧行为迁移为 input.kind=material（上传素材）', () => {
  assert.equal(build.getWorkflowConfig('doc').input.kind, 'material');
});

// ---- 3. 旧 v2 存档行为不变（硬要求）----
ok('v2 存档升级：generate 节点 skill 不被意外回填（迁移基线 = v2）', () => {
  const key = `v3q-${TS}`;
  db.saveWorkflow(key, {
    v: 2,
    baseMode: 'site',
    sortOrder: 999,
    nodeSkills: { chat: [], prd: [], generate: [], fix: [] }, // 管理员显式清空过
    nodePrompts: { chat: '', prd: '', generate: '', fix: '' },
    meta: { name: 'V2 存档' },
  });
  const c = build.getWorkflowConfig(key);
  assert.deepEqual(c.nodeSkills.generate, [], 'v2 存档清空的 generate skill 不应被回填');
  assert.equal(c.status, 'active', 'v2 存档补默认 status');
  assert.deepEqual(c.outputs, ['html'], 'v2 存档补默认 outputs');
  assert.equal(c.input.kind, 'qa');
  db.deleteWorkflow(key);
});

// ---- 4. input 归一化 ----
ok('input 归一化：非法 kind 回退 qa；accept 白名单；cardSkill 透传', () => {
  const key = `v3i-${TS}`;
  assert.equal(build.normalizeWorkflowConfig(key, { v: 3, baseMode: 'site', input: { kind: 'nope' } }).input.kind, 'qa');

  const c2 = build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site',
    input: { kind: 'material', accept: ['.xlsx', 'bad-ext', '.csv'], multiple: true },
  });
  assert.deepEqual(c2.input.accept, ['.xlsx', '.csv'], '非法后缀被剔除');
  assert.equal(c2.input.multiple, true);

  const c3 = build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', input: { kind: 'card', cardSkill: 'builtin-tpl-site' },
  });
  assert.equal(c3.input.kind, 'card');
  assert.equal(c3.input.cardSkill, 'builtin-tpl-site');
});

// ---- 5. status / audience ----
ok('status 只认 draft/active/disabled；非法回退 active', () => {
  const key = `v3s-${TS}`;
  assert.equal(build.normalizeWorkflowConfig(key, { v: 3, baseMode: 'site', status: 'draft' }).status, 'draft');
  assert.equal(build.normalizeWorkflowConfig(key, { v: 3, baseMode: 'site', status: 'disabled' }).status, 'disabled');
  assert.equal(build.normalizeWorkflowConfig(key, { v: 3, baseMode: 'site', status: 'nope' }).status, 'active');
});

ok('audience 只认 public/role/user；roles·userIds 做类型过滤', () => {
  const key = `v3a-${TS}`;
  const a = build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', audience: { scope: 'role', roles: ['admin', ' vip ', 3] },
  });
  assert.equal(a.audience.scope, 'role');
  assert.deepEqual(a.audience.roles, ['admin', 'vip'], '非字符串剔除、空白裁剪');
  assert.equal(build.normalizeWorkflowConfig(key, { v: 3, baseMode: 'site', audience: { scope: 'x' } }).audience.scope, 'public');

  const b = build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', audience: { scope: 'user', userIds: [1, '2', 3.5] },
  });
  assert.deepEqual(b.audience.userIds, [1], '非整数剔除');
});

// ---- 6. /api/meta 过滤 ----
ok('appTypesWithOverrides：草稿 / 禁用不下发，正常下发', () => {
  const key = `v3d-${TS}`;
  const set = (status) => db.saveWorkflow(key, build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', status, meta: { name: '测试流' },
  }));
  set('draft');
  assert.ok(!admin.appTypesWithOverrides(null).map((x) => x.key).includes(key), '草稿不应下发');
  set('disabled');
  assert.ok(!admin.appTypesWithOverrides(null).map((x) => x.key).includes(key), '禁用不应下发');
  set('active');
  assert.ok(admin.appTypesWithOverrides(null).map((x) => x.key).includes(key), '正常应下发');
  db.deleteWorkflow(key);
});

ok('appTypesWithOverrides：audience=role 只对匹配角色下发；未登录不下发', () => {
  const key = `v3r-${TS}`;
  db.saveWorkflow(key, build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', status: 'active',
    audience: { scope: 'role', roles: ['vip'] }, meta: { name: 'VIP 流' },
  }));
  const has = (u) => admin.appTypesWithOverrides(u).map((x) => x.key).includes(key);
  assert.equal(has(null), false, '未登录不下发');
  assert.equal(has({ id: 1, role: 'admin' }), false, '角色不匹配不下发');
  assert.equal(has({ id: 2, role: 'vip' }), true, '角色匹配应下发');
  db.deleteWorkflow(key);
});

ok('appTypesWithOverrides：下发 input / outputs（用户端据此渲染输入步与「将交付」）', () => {
  const key = `v3o-${TS}`;
  db.saveWorkflow(key, build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', status: 'active',
    input: { kind: 'material', accept: ['.xlsx'] }, outputs: ['xlsx'], meta: { name: '考勤表' },
  }));
  const row = admin.appTypesWithOverrides(null).find((x) => x.key === key);
  assert.ok(row, '应下发');
  assert.equal(row.input.kind, 'material');
  assert.deepEqual(row.input.accept, ['.xlsx']);
  assert.deepEqual(row.outputs, ['xlsx']);
  db.deleteWorkflow(key);
});

// ---- 7. createMode 支持新字段 ----
ok('createMode：可带 input / outputs，非法产出物被归一化', () => {
  const key = `v3c-${TS}`;
  const r = admin.createMode({
    key,
    name: '考勤表制作',
    desc: '上传考勤原始表',
    input: { kind: 'material', accept: ['.xlsx', '.csv'] },
    outputs: ['xlsx', 'nope'],
  });
  assert.equal(r.ok, true, r.error);
  const c = build.getWorkflowConfig(key);
  assert.equal(c.input.kind, 'material');
  assert.deepEqual(c.outputs, ['xlsx']);
  assert.equal(c.status, 'active');
  db.deleteWorkflow(key);
});

ok('createMode：不传标识 → 系统自动生成（合法、wf- 开头、两次不撞车）', () => {
  const r1 = admin.createMode({ name: '自动生成测试', desc: 'x' });
  assert.equal(r1.ok, true, r1.error);
  assert.match(r1.mode, /^wf-[a-z0-9]+$/, `标识应自动生成，实际 ${r1.mode}`);
  assert.equal(build.isValidModeKey(r1.mode), true);

  const r2 = admin.createMode({ name: '自动生成测试 2' });
  assert.equal(r2.ok, true, r2.error);
  assert.notEqual(r2.mode, r1.mode, '两次生成的标识不能相同');

  // 手填的语义化标识仍可用（AI 草稿会带）
  const r3 = admin.createMode({ name: '手填标识', key: 'attendance-sheet' });
  assert.equal(r3.ok, true, r3.error);
  assert.equal(r3.mode, 'attendance-sheet');

  for (const k of [r1.mode, r2.mode, r3.mode]) db.deleteWorkflow(k);
});

// ---- 清理 ----
snap.restore(db.db, 'workflows', wfSnap);
console.log(`\n🎉 工作流 v3 测试 ${passed} 项全绿`);
