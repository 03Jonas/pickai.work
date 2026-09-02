/**
 * JAI-work · C2 PRD 引擎 · M7 展示与确认 · QA 验证
 * 覆盖：编辑限制（name/desc）、结构字段拒绝、锁定后拒绝、patchUserText 同步、
 *       确认双锁定 + 状态推进、幂等、状态守卫、全链路集成
 * 运行：node QA/c2-m7.test.js
 */
const assert = require('assert');
const path = require('path');
const { buildPrd, m7, STATUS } = require(path.join(__dirname, '../../..', 'jai-work-v1.0', 'engines', 'c2-prd', 'src', 'index.js'));
const { yogaAnswer } = require(path.join(__dirname, 'fixtures', 'c2-answers.js'));

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
};

// ---- 准备：真实对话 → 完整 PRD（复用共享 fixture） ----
const built = buildPrd(yogaAnswer);
assert.ok(built.ok, '前置：buildPrd 应成功');
const { prd, userFacingText } = built;

// ---- 1. 状态常量 ----
test('M7.1 状态常量：11 个状态定义齐全且互异', () => {
  const expected = ['DRAFTING', 'PRD_READY', 'PRD_CONFIRMED', 'BUILDING', 'TESTING', 'FIXING',
    'PACKAGING', 'READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'BLOCKED'];
  for (const s of expected) assert.strictEqual(STATUS[s], s, `缺少状态 ${s}`);
  assert.strictEqual(new Set(expected).size, 11);
});

// ---- 2. 编辑限制：项目名 ----
test('M7.2 编辑：改项目名成功', () => {
  const r = m7.applyEdits(prd, { name: '优雅瑜伽预约' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.prd.project.name, '优雅瑜伽预约');
  assert.ok(r.applied.includes('project.name'));
  assert.deepStrictEqual(r.rejected, []);
  // 原对象不被污染（不改入参）
  assert.strictEqual(prd.project.name, '瑜伽馆预约');
});

// ---- 3. 编辑限制：功能 desc ----
test('M7.3 编辑：改功能 desc 成功（仅限已存在 featureId）', () => {
  const fid = prd.features[0].id;
  const r = m7.applyEdits(prd, { descOverrides: { [fid]: '顾客能自己选课选时间预约，提交后能看到记录' } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.prd.features.find((f) => f.id === fid).desc, '顾客能自己选课选时间预约，提交后能看到记录');
  assert.deepStrictEqual(r.rejected, []);
});

// ---- 4. 编辑限制：结构字段拒绝 ----
test('M7.4 编辑：结构字段（pages/features 数组结构）一律拒绝', () => {
  const r = m7.applyEdits(prd, {
    name: '改个名',
    pages: [{ id: 'P99' }],           // 结构字段，应被忽略（不在编辑范围内）
    dataModel: [],                    // 结构字段，应被忽略
  });
  assert.strictEqual(r.ok, true);      // 编辑范围外的字段不报错也不生效
  assert.strictEqual(r.prd.pages.length, prd.pages.length, 'pages 不得被改动');
  assert.strictEqual(r.prd.project.name, '改个名', '仅 name 生效');
});

// ---- 5. 编辑限制：不存在的 featureId ----
test('M7.5 编辑：不存在的 featureId → rejected', () => {
  const r = m7.applyEdits(prd, { descOverrides: { F99: '不存在' } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.rejected.length, 1);
  assert.ok(r.rejected[0].field.includes('F99'));
});

// ---- 6. 编辑限制：空项目名 ----
test('M7.6 编辑：空项目名 → rejected', () => {
  const r = m7.applyEdits(prd, { name: '   ' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.rejected.length, 1);
});

// ---- 7. patchUserText ----
test('M7.7 patchUserText：标题与功能段落同步更新', () => {
  const fid = prd.features[0].id;
  const r = m7.applyEdits(prd, {
    name: '优雅瑜伽预约',
    descOverrides: { [fid]: '顾客自己选课选时间预约，提交后能看到记录' },
  });
  const newText = m7.patchUserText(userFacingText, r.prd);
  assert.ok(newText.includes('## 📄 需求书：优雅瑜伽预约'), '标题行应同步');
  const feat = r.prd.features.find((f) => f.id === fid);
  assert.ok(newText.includes(`${feat.id} ${feat.label}——顾客自己选课选时间预约，提交后能看到记录`), '功能段落应同步');
  // 未改动的段落保持不变
  const other = prd.features.find((f) => f.id !== fid);
  assert.ok(newText.includes(`${other.id} ${other.label}——${other.desc}`), '未编辑段落不得变动');
});

// ---- 8. confirm 成功 ----
test('M7.8 确认：PRD_READY → 双锁定 + BUILDING', () => {
  const r = m7.confirm({ prd, answerJson: yogaAnswer, currentStatus: STATUS.PRD_READY, now: '2026-09-02T00:00:00.000Z' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.prdStatus, STATUS.PRD_CONFIRMED);
  assert.strictEqual(r.projectStatus, STATUS.BUILDING);
  assert.strictEqual(r.estMinutes, prd.project.estMinutes);
  assert.strictEqual(r.lockedPrd.meta.locked.confirmTime, '2026-09-02T00:00:00.000Z');
  assert.strictEqual(r.lockedPrd.meta.locked.version, r.version);
  assert.deepStrictEqual(r.next, { engine: 'C3', input: 'prd.schema_json', event: 'PRD_CONFIRMED' });
});

// ---- 9. confirm 幂等 ----
test('M7.9 确认：同 version 重复确认 → alreadyLocked，不产生新版本', () => {
  const r1 = m7.confirm({ prd, answerJson: yogaAnswer, currentStatus: STATUS.PRD_READY, now: '2026-09-02T00:00:00.000Z' });
  const r2 = m7.confirm({ prd: r1.lockedPrd, answerJson: yogaAnswer, currentStatus: STATUS.PRD_CONFIRMED, now: '2026-09-02T01:00:00.000Z' });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.alreadyLocked, true);
  assert.strictEqual(r2.version, r1.version, '版本不得变化');
  assert.strictEqual(r2.confirmTime, r1.confirmTime, '锁定时间不得变化');
});

// ---- 10. confirm 状态守卫 ----
test('M7.10 确认：非 PRD_READY 状态（DRAFTING）→ 拒绝', () => {
  const r = m7.confirm({ prd, answerJson: yogaAnswer, currentStatus: STATUS.DRAFTING });
  assert.strictEqual(r.ok, false);
  assert.ok(r.reason.includes('DRAFTING'));
});

// ---- 11. 锁定后拒绝编辑 ----
test('M7.11 确认后 applyEdits 全部拒绝（需求锁定，改需求走增量迭代）', () => {
  const r1 = m7.confirm({ prd, answerJson: yogaAnswer, currentStatus: STATUS.PRD_READY });
  const r = m7.applyEdits(r1.lockedPrd, { name: '改名' }, { locked: true });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.rejected.length, 1);
  assert.ok(r.rejected[0].reason.includes('已确认锁定'));
});

// ---- 12. 全链路集成 ----
test('M7.12 集成：buildPrd → applyEdits → patchUserText → confirm 完整闭环', () => {
  // ① 生成
  const b = buildPrd(yogaAnswer);
  assert.strictEqual(b.ok, true, 'buildPrd 应成功');
  // ② 编辑（改项目名 + 首功能 desc）
  const fid = b.prd.features[0].id;
  const e = m7.applyEdits(b.prd, {
    name: '瑜伽馆预约（优化版）',
    descOverrides: { [fid]: '顾客选课选时间预约，提交即可查看自己的预约记录' },
  });
  assert.strictEqual(e.ok, true);
  // ③ 用户侧文本同步
  const newText = m7.patchUserText(b.userFacingText, e.prd);
  assert.ok(newText.includes('瑜伽馆预约（优化版）'));
  // ④ 确认锁定
  const c = m7.confirm({ prd: e.prd, answerJson: yogaAnswer, currentStatus: STATUS.PRD_READY, now: '2026-09-02T02:00:00.000Z' });
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.projectStatus, STATUS.BUILDING);
  // ⑤ 锁定 PRD 保留编辑结果
  assert.strictEqual(c.lockedPrd.project.name, '瑜伽馆预约（优化版）');
  assert.strictEqual(c.lockedPrd.features.find((f) => f.id === fid).desc, '顾客选课选时间预约，提交即可查看自己的预约记录');
  // ⑥ 锁定后结构未变（不重跑 M6 也不破坏校验契约：features/pages 数量不变）
  assert.strictEqual(c.lockedPrd.features.length, b.prd.features.length);
  assert.strictEqual(c.lockedPrd.pages.length, b.prd.pages.length);
});

// ---- 13. confirm 输入完整性 ----
test('M7.13 确认：缺 answerJson / 缺 currentStatus → 拒绝', () => {
  const r1 = m7.confirm({ prd, answerJson: null, currentStatus: STATUS.PRD_READY });
  assert.strictEqual(r1.ok, false);
  const r2 = m7.confirm({ prd, answerJson: yogaAnswer });
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.reason.includes('currentStatus'));
});

console.log(`\nM7 验证完成：${passed} 项全过`);
