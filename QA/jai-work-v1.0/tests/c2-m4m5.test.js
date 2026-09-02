/**
 * JAI-work · C2 PRD 引擎 · M4+M5 验证脚本（QA）
 * 运行：node QA/c2-m4m5.test.js（无第三方依赖，Node 原生 assert）
 * 覆盖：M4 features 组装（核心动作/去重/类型追加/页面隐含/保底）、用户侧 PRD 文本（defaults 可见）、
 *       M5 测试种子（通用保底/模块专用/敏感附加）、buildPrd 完整管线（M6 集成/幂等/预检拦截）
 * 用例数据：共享 fixture（瑜伽馆/闲置交换/纯官网/无登录工具/内容展示站）
 */

const assert = require('assert');
const path = require('path');
const { m1, m2, m3, m4, m5, m6, buildPrd } = require(path.join(__dirname, '../../..', 'jai-work-v1.0', 'engines', 'c2-prd', 'src', 'index.js'));
const { yogaAnswer, swapAnswer, siteAnswer, toolNoLogin, portalAnswer } = require(path.join(__dirname, 'fixtures', 'c2-answers.js'));

// ============ 测试框架 ============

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

const normalize = (a) => m1.normalize(a);
const featuresOf = (a) => m4.buildFeatures(m1.normalize(a), m2.crop(m1.normalize(a)));
const stripMeta = (prd) => {
  const copy = JSON.parse(JSON.stringify(prd));
  delete copy.meta.from.generatedAt; // 幂等对比剔除时间戳
  return copy;
};

// ============ M4 features 组装 ============

test('M4.1 瑜伽馆：核心动作 F01(1) + F2 勾选(2) + 明确确认功能(2)，共 6 项', () => {
  const f = featuresOf(yogaAnswer);
  assert.deepStrictEqual(
    f.map((x) => [x.id, x.module, x.priority]),
    [
      ['F01', 'tool.reserve', 1], // F10 核心动作
      ['F02', 'tool.stats', 2],   // F2 统计
      ['F03', 'tool.cancel', 2],  // F2 取消
      ['F04', 'tool.register', 2],// F11 注册
      ['F05', 'tool.content', 2], // F4 self_update
      ['F06', 'tool.admin', 2],   // P04 管理页
    ]
  );
});

test('M4.2 去重：F10=reserve 且 F2 也含 reserve → 只生成一条', () => {
  const f = featuresOf(yogaAnswer);
  const reserve = f.filter((x) => x.module === 'tool.reserve');
  assert.strictEqual(reserve.length, 1);
  assert.strictEqual(f[0].label, '在线预约');
});

test('M4.3 闲置交换：form 核心动作 + message/favorite/stats + 注册/内容/管理，共 7 项', () => {
  const f = featuresOf(swapAnswer);
  assert.deepStrictEqual(
    f.map((x) => x.module),
    ['tool.form', 'tool.message', 'tool.favorite', 'tool.stats', 'tool.register', 'tool.content', 'tool.admin']
  );
});

test('M4.4 纯官网：无 F2/F6/F7 → 仅页面隐含 4 项（brand/showcase 等）', () => {
  const f = featuresOf(siteAnswer);
  assert.deepStrictEqual(
    f.map((x) => x.module),
    ['site.hero', 'site.about', 'site.service', 'site.contact']
  );
  assert.ok(f.every((x) => x.priority === 3), '页面隐含均为 priority 3');
});

test('M4.5 内容展示站（portal）：F2 展开 + F8/F9 追加 + 页面隐含，去重生效', () => {
  const f = featuresOf(portalAnswer);
  assert.deepStrictEqual(
    f.map((x) => x.module),
    ['portal.list', 'portal.search', 'portal.admin', 'portal.category', 'portal.detail']
  );
  // F9=large 追加的 search 与 F2 已勾 search 去重 → portal.search 仅一条
  assert.strictEqual(f.filter((x) => x.module === 'portal.search').length, 1);
});

test('M4.6 保底：无登录工具（仅 reserve）→ features 非空且含核心动作', () => {
  const f = featuresOf(toolNoLogin);
  assert.ok(f.length >= 1);
  assert.strictEqual(f[0].module, 'tool.reserve');
});

test('M4.7 所有 feature.module 均在骨架模块全集内（M6 E3 前置条件）', () => {
  for (const a of [yogaAnswer, swapAnswer, siteAnswer, toolNoLogin, portalAnswer]) {
    for (const x of featuresOf(a)) {
      assert.ok(['tool', 'site', 'portal'].some((t) => x.module.startsWith(t + '.')), `${x.module} 前缀非法`);
    }
  }
});

// ============ M4 用户侧 PRD 文本 ============

test('M4.8 用户侧 PRD：瑜伽馆文本含功能逐条/给谁用/技术说明/默认方案降级项', () => {
  const n = normalize(yogaAnswer);
  const crop = m2.crop(n);
  const calc = m3.compute(n, crop);
  const { userFacingText } = m4.assemble(n, crop, calc);
  assert.ok(userFacingText.includes('需求书：瑜伽馆预约'));
  assert.ok(userFacingText.includes('在线预约——选择服务项和时间段，提交预约'));
  assert.ok(userFacingText.includes('给谁用'));
  assert.ok(userFacingText.includes('技术说明'));
  assert.ok(userFacingText.includes('在线支付：第二期增量'), '降级项必须原样可见');
  assert.ok(userFacingText.includes('加强保护：加密 + 操作留痕'), '安全等级大白话说明');
});

// ============ M5 测试种子 ============

test('M5.1 每个 feature ≥1 条测试（通用保底）', () => {
  for (const a of [yogaAnswer, swapAnswer, siteAnswer, portalAnswer]) {
    const n = normalize(a);
    const crop = m2.crop(n);
    const { prd } = m4.assemble(n, crop, m3.compute(n, crop));
    const tests = m5.seedTests(prd.features, n);
    const covered = new Set(tests.map((t) => t.featureId));
    for (const f of prd.features) {
      assert.ok(covered.has(f.id), `${a.meta.project_name} 功能 ${f.id} 缺测试`);
    }
  }
});

test('M5.2 模块专用模板：reserve → "提交预约成功有提示，记录在我的预约可见"', () => {
  const n = normalize(yogaAnswer);
  const tests = m5.seedTests(featuresOf(yogaAnswer), n);
  assert.ok(tests.some((t) => t.case === '提交预约成功有提示，记录在我的预约可见'));
});

test('M5.3 敏感数据附加：瑜伽馆（contact+health）含加密用例；纯官网（none）不含', () => {
  const t1 = m5.seedTests(featuresOf(yogaAnswer), normalize(yogaAnswer));
  assert.ok(t1.some((t) => t.case === '联系方式字段加密存储，管理页外不可见'));
  const t2 = m5.seedTests(featuresOf(siteAnswer), normalize(siteAnswer));
  assert.ok(!t2.some((t) => t.case === '联系方式字段加密存储，管理页外不可见'));
});

// ============ buildPrd 完整管线（M1-M6 集成） ============

test('M5.4 集成：瑜伽馆 buildPrd → prd-ready 且通过 M6 全量校验', () => {
  const r = buildPrd(yogaAnswer);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors || r.missing));
  assert.strictEqual(r.step, 'prd-ready');
  const v = m6.validate(r.prd);
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  assert.strictEqual(r.prd.project.complexity, 'L3');
  assert.strictEqual(r.prd.features.length, 6);
  assert.ok(r.prd.tests.length >= r.prd.features.length);
  assert.ok(r.userFacingText.length > 0);
});

test('M5.5 集成：闲置交换 buildPrd → 7 features + L3 + 托管部署', () => {
  const r = buildPrd(swapAnswer);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors || r.missing));
  assert.strictEqual(r.prd.features.length, 7);
  assert.strictEqual(r.prd.project.complexity, 'L3');
  assert.strictEqual(r.prd.deploy.form, 'node-sqlite');
});

test('M5.6 集成：纯官网 buildPrd → L1 + 4 页 + 无账号体系', () => {
  const r = buildPrd(siteAnswer);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors || r.missing));
  assert.strictEqual(r.prd.project.complexity, 'L1');
  assert.strictEqual(r.prd.pages.length, 4);
  assert.strictEqual(r.prd.auth.needLogin, false);
  assert.deepStrictEqual(r.prd.auth.roles, []);
});

test('M5.7 集成：内容展示站 buildPrd → portal 类全链路', () => {
  const r = buildPrd(portalAnswer);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors || r.missing));
  assert.strictEqual(r.prd.project.type, 'portal');
  assert.strictEqual(r.prd.features.length, 5);
  assert.strictEqual(r.prd.deploy.form, 'static-lite');
});

test('M5.8 幂等：同一 answer 跑两次 buildPrd → PRD 一致（剔除 generatedAt）', () => {
  const a = buildPrd(yogaAnswer);
  const b = buildPrd(yogaAnswer);
  assert.deepStrictEqual(stripMeta(a.prd), stripMeta(b.prd));
});

test('M5.9 预检拦截：缺 F3 → required 且不产出 PRD', () => {
  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  delete bad.func.F3;
  const r = buildPrd(bad);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.step, 'required');
  assert.deepStrictEqual(r.missing, ['func.F3']);
  assert.strictEqual(r.prd, null);
});

test('M5.10 defaults 原样可见：瑜伽馆 PRD 的 defaults 数组含在线支付降级项', () => {
  const r = buildPrd(yogaAnswer);
  assert.strictEqual(r.prd.defaults.length, 1);
  assert.strictEqual(r.prd.defaults[0].item, '在线支付');
  assert.strictEqual(r.prd.defaults[0].value, '第二期增量');
});

// ============ 结果输出 ============

console.log('\n========== C2 M4+M5 验证结果 ==========');
for (const c of cases) {
  console.log(`${c.ok ? '✅ PASS' : '❌ FAIL'}  ${c.name}${c.err ? '  → ' + c.err : ''}`);
}
console.log(`\n通过 ${passed} / ${passed + failed}${failed ? '，失败 ' + failed + ' 项' : ''}`);
process.exit(failed > 0 ? 1 : 0);
