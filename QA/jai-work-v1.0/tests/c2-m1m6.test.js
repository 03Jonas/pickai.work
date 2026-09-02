/**
 * JAI-work · C2 PRD 引擎 · M1+M6 验证脚本（QA）
 * 运行：node QA/c2-m1m6.test.js（无第三方依赖，Node 原生 assert）
 * 覆盖：M1 预检/归一化/降级同步/默认值、M6 六项校验清单
 * 用例数据：瑜伽馆预约（演练记录 #1）+ 小区闲置交换（演练记录 #2）两组真实对话结果重建
 */

const assert = require('assert');
const path = require('path');
const { m1, m6, prepareAnswerJson } = require(path.join(__dirname, '../../..', 'jai-work-v1.0', 'engines', 'c2-prd', 'src', 'index.js'));
const { yogaAnswer, swapAnswer } = require(path.join(__dirname, 'fixtures', 'c2-answers.js'));

// ============ 测试用例 ============

let passed = 0;
let failed = 0;
const cases = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    cases.push({ name, ok: true });
  } catch (e) {
    failed++;
    cases.push({ name, ok: false, err: e.message });
  }
}

// ---- M1 合法性预检 ----
test('M1.1 瑜伽馆：完整 answer_json 预检通过', () => {
  const r = m1.validateRequired(yogaAnswer);
  assert.strictEqual(r.ok, true, JSON.stringify(r.missing));
  assert.deepStrictEqual(r.missing, []);
});

test('M1.2 缺必填字段 → 拒绝并列出缺失项', () => {
  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  delete bad.func.F2;
  delete bad.user.U3;
  delete bad.tech.T2;
  const r = m1.validateRequired(bad);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.missing, ['func.F2', 'user.U3', 'tech.T2']);
});

test('M1.3 tool 类型缺 F10 → 拒绝（核心动作是业务表生成的必要条件）', () => {
  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  delete bad.func.F10;
  const r = m1.validateRequired(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.missing.includes('func.F10'));
});

test('M1.4 meta.type 非法 → 拒绝', () => {
  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  bad.meta.type = 'erp';
  const r = m1.validateRequired(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.missing.some((m) => m.includes('meta.type')));
});

// ---- M1 归一化 ----
test('M1.5 归一化：meta 重命名 + 结构正确（瑜伽馆）', () => {
  const n = m1.normalize(yogaAnswer);
  assert.strictEqual(n.meta.name, '瑜伽馆预约');
  assert.strictEqual(n.meta.type, 'tool');
  assert.strictEqual(n.meta.templateId, 'store_reserve');
  assert.strictEqual(n.meta.nickname, 'Jonas');
  assert.strictEqual(n.func.F10.label, 'reserve');
  assert.strictEqual(n.func.F11.label, 'yes');
  assert.deepStrictEqual(n.func.F2.labels, ['reserve', 'stats', 'cancel']);
  assert.strictEqual(n.user.U5.label, 'vivid');
  assert.strictEqual(n.user.U5.color, '粉紫');
});

test('M1.6 降级同步：T2 的 pay 被 defaults 降级移除（瑜伽馆）', () => {
  const n = m1.normalize(yogaAnswer);
  assert.deepStrictEqual(n.tech.T2.labels, ['contact', 'health']);
  assert.ok(n.tech.T2.raw.includes('在线支付已降级'));
});

test('M1.7 无降级项：T2 原样保留（闲置交换）', () => {
  const n = m1.normalize(swapAnswer);
  assert.deepStrictEqual(n.tech.T2.labels, ['contact']);
});

test('M1.8 skipped 字段剔除：tool 类的 F5 不进入归一化', () => {
  const withF5 = JSON.parse(JSON.stringify(yogaAnswer));
  withF5.func.F5 = { label: 'both', raw: '跳过', skipped: true };
  const n = m1.normalize(withF5);
  assert.strictEqual(n.func.F5, undefined);
});

test('M1.9 软缺省：tool 类只填 F11/F12，不污染 F6-F9（闲置交换缺 F11/F12）', () => {
  const noLogin = JSON.parse(JSON.stringify(swapAnswer));
  delete noLogin.func.F11;
  delete noLogin.func.F12;
  const n = m1.normalize(noLogin);
  assert.strictEqual(n.func.F11.label, 'no');
  assert.strictEqual(n.func.F12.label, 'owner');
  assert.strictEqual(n.func.F6, undefined, 'tool 类不应出现 F6');
  assert.strictEqual(n.func.F8, undefined, 'tool 类不应出现 F8');
});

test('M1.10 组合入口：预检失败返回缺失清单，成功返回裁剪+计算中间态', () => {
  const r1 = prepareAnswerJson(yogaAnswer);
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.step, 'prd-parts');
  assert.strictEqual(r1.normalized.meta.name, '瑜伽馆预约');
  assert.ok(Array.isArray(r1.crop.pages) && r1.crop.pages.length > 0, 'crop.pages 非空');
  assert.strictEqual(r1.calc.complexity, 'L3');

  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  delete bad.func.F3;
  const r2 = prepareAnswerJson(bad);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.step, 'required');
  assert.deepStrictEqual(r2.missing, ['func.F3']);
});

// ---- M6 校验器 ----

// 合法 PRD（瑜伽馆，符合 schema v0.1 全字段）
const yogaPrd = {
  schemaVersion: '0.1',
  project: { name: '瑜伽馆预约', type: 'tool', templateId: 'store_reserve', complexity: 'L3', estMinutes: 22 },
  features: [
    { id: 'F01', label: '注册登录', desc: '顾客注册账号，登录后才能预约', module: 'tool.register', priority: 1 },
    { id: 'F02', label: '在线预约', desc: '选课程选时间段提交预约', module: 'tool.reserve', priority: 1 },
    { id: 'F03', label: '我的预约', desc: '顾客可查看自己的预约记录', module: 'tool.admin', priority: 2 },
    { id: 'F04', label: '取消预约', desc: '顾客可自助取消', module: 'tool.cancel', priority: 2 },
    { id: 'F05', label: '预约统计', desc: '管理后台看预约统计', module: 'tool.stats', priority: 2 },
    { id: 'F06', label: '课程介绍', desc: '展示课程老师价格', module: 'tool.content', priority: 3 },
  ],
  pages: [
    { id: 'P01', name: '操作首页', route: '/index', blocks: ['导航栏', '核心动作入口', '预约表单'] },
    { id: 'P02', name: '我的预约', route: '/my', blocks: ['预约记录列表', '取消按钮'] },
    { id: 'P04', name: '管理后台', route: '/admin', blocks: ['预约名单', '统计', '内容编辑'] },
    { id: 'P05', name: '课程介绍', route: '/courses', blocks: ['课程卡片', '老师介绍', '价格表'] },
  ],
  dataModel: [
    { table: 'sys_config', note: '通用配置', fields: [], encrypt: false },
    { table: 'user', note: '用户账号', fields: [{ name: 'phone', label: '手机号', type: 'string' }], encrypt: false },
    { table: 'biz_record', note: '预约记录', fields: [{ name: 'service', label: '服务项', type: 'string' }, { name: 'slot', label: '时间段', type: 'string' }], encrypt: false },
    { table: 'stat_config', note: '统计配置', fields: [], encrypt: false },
    { table: 'admin_account', note: '管理账号', fields: [], encrypt: false },
    { table: 'audit_log', note: '审计日志', fields: [], encrypt: false },
  ],
  auth: { needLogin: true, roles: ['user', 'admin'], adminScope: '全部记录' },
  style: { theme: 'vivid', primaryColor: '#B388FF', font: '默认', mobileFirst: true, accessibility: true },
  deploy: { form: 'node-sqlite', docker: true, healthChecks: ['注册登录闭环', '业务写读闭环'] },
  security: { level: 'encrypt_audit', encryptFields: ['phone'] },
  tests: [
    { featureId: 'F01', case: '注册→登录→退出闭环可用', level: '功能' },
    { featureId: 'F02', case: '提交预约成功有提示，记录在我的预约可见', level: '功能' },
    { featureId: 'F03', case: '我的预约列表可见且数据正确', level: '功能' },
    { featureId: 'F04', case: '取消预约后状态更新', level: '功能' },
    { featureId: 'F05', case: '管理页统计数字与记录数一致', level: '功能' },
    { featureId: 'F06', case: '课程介绍页可访问无404', level: '功能' },
    { featureId: 'F02', case: '联系方式字段加密存储', level: '质量' },
  ],
  defaults: [{ item: '在线支付', value: '第二期增量', reason: '支付显著增加复杂度与合规要求' }],
  meta: { from: { answerJsonVersion: '0.1', generatedAt: '2026-09-01T00:00:00.000Z' } },
};

test('M6.1 合法 PRD 全量校验通过', () => {
  const r = m6.validate(yogaPrd);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
});

test('M6.2 schema 完整性：缺顶层字段 → E1', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  delete bad.security;
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E1_SCHEMA' && e.path === 'security'));
});

test('M6.3 必填非空：features 为空 → E2', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.features = [];
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E2_REQUIRED' && e.path === 'features'));
});

test('M6.4 引用一致性：页面 ID 不在骨架全集 → E3', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.pages[0].id = 'P99';
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E3_REF' && e.path === 'pages[0].id'));
});

test('M6.5 引用一致性：module 不在骨架模块全集 → E3', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.features[0].module = 'tool.hack';
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E3_REF' && e.path === 'features[0].module'));
});

test('M6.6 测试覆盖：功能缺测试用例 → E4', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.tests = bad.tests.filter((t) => t.featureId !== 'F05');
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E4_TEST' && e.path === 'tests.F05'));
});

test('M6.7 安全一致性：encrypt_audit 无 audit_log 表 → E5', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.dataModel = bad.dataModel.filter((t) => t.table !== 'audit_log');
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E5_SEC' && e.path === 'security'));
});

test('M6.8 安全一致性：needLogin=true 无 user 表 → E5', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.dataModel = bad.dataModel.filter((t) => t.table !== 'user');
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E5_SEC' && e.path === 'auth'));
});

test('M6.9 defaults 可见：非数组 → E6', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.defaults = null;
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E6_DEFAULTS'));
});

test('M6.10 组合拦截：多处错误一次报全（不短路）', () => {
  const bad = JSON.parse(JSON.stringify(yogaPrd));
  bad.pages[1].id = 'P66';
  bad.security.level = 'encrypt_audit';
  bad.dataModel = bad.dataModel.filter((t) => t.table !== 'audit_log');
  const r = m6.validate(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'E3_REF'));
  assert.ok(r.errors.some((e) => e.code === 'E5_SEC'));
});

// ============ 结果输出 ============

console.log('\n========== C2 M1+M6 验证结果 ==========');
for (const c of cases) {
  console.log(`${c.ok ? '✅ PASS' : '❌ FAIL'}  ${c.name}${c.err ? '  → ' + c.err : ''}`);
}
console.log(`\n通过 ${passed} / ${passed + failed}${failed ? '，失败 ' + failed + ' 项' : ''}`);
process.exit(failed > 0 ? 1 : 0);
