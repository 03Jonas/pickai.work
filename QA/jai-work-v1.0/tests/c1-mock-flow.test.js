/**
 * JAI-work · S1.1 · C1 Mock 对话引擎 → C2 PRD 引擎 链路验证
 * 场景：瑜伽馆预约（对齐演练记录 #1：tool 类，F5/F12/T3 跳过，U1 员工触发 R2，T2 含 pay 降级）
 * 运行：node QA/c1-mock-flow.test.js
 */

const assert = require('node:assert');
const path = require('node:path');

const c1 = require(path.join(__dirname, '../../../jai-work-v1.0/server/c1-mock.cjs'));
const c2 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c2-prd'));

// 预设答案表：questionId → value（单选 string / 多选 array / 自由输入 {free}）
const PLAN = {
  F1: 'both',
  F2: ['reserve', 'stats', 'cancel'],
  F3: ['main', 'record', 'admin', 'course'],
  F4: 'self_update',
  F10: 'reserve',
  F11: 'yes',
  U1: ['customer', 'staff'],
  R2: 'all',
  U2: 'small',
  U3: 'beginner',
  U4: 'mobile',
  U5: 'vivid',
  COLOR: '粉紫',
  T1: 'self_hosted',
  T2: ['contact', 'pay', 'health'],
  T4: 'month',
  T5: 'none',
};

async function run() {
  const meta = { nickname: 'Jonas', project_name: '瑜伽馆预约', type: 'tool', template_id: 'store_reserve', type_name: '简单业务工具' };
  const session = c1.createSession(meta);

  let round = 0;
  let result = null;
  const seen = [];
  const notices = [];

  result = await c1.nextStep(session, [], null);
  while (result.kind === 'question' && round < 40) {
    round += 1;
    seen.push(result.question.id);
    notices.push(...(result.notices || []));

    const qid = result.question.id;
    if (!(qid in PLAN)) throw new Error(`问题 ${qid} 不在预设答案表（可能顺序/分支与预期不符）`);
    const value = PLAN[qid];
    result = await c1.handleAnswer(session, {
      questionId: qid,
      value,
      raw: qid === 'COLOR' ? '粉紫' : undefined,
    });
  }

  assert.strictEqual(result.kind, 'done', `对话应收敛，实际 ${result.kind}`);

  // ---- 断言 1：跳过规则 ----
  assert.ok(!seen.includes('F5'), 'tool 类不应问 F5（R3）');
  assert.ok(!seen.includes('F12'), 'F1=both 时 F12 应跳过（R4）');
  assert.ok(!seen.includes('T3'), 'F11 已答时 T3 应跳过（R4）');
  assert.ok(seen.includes('R2'), 'U1 含员工应触发 R2 追加问题');

  // ---- 断言 2：答案字典 ----
  const a = result.answerJson;
  assert.strictEqual(a.meta.project_name, '瑜伽馆预约');
  assert.strictEqual(a.func.F1.label, 'both');
  assert.deepStrictEqual(a.func.F2.labels, ['reserve', 'stats', 'cancel']);
  assert.strictEqual(a.func.F12.label, 'both', 'F12 应自动引用 both');
  assert.deepStrictEqual(a.user.U1.labels, ['customer', 'staff']);
  assert.ok(a.user.U1.raw.includes('员工'), 'R2 答案应并入 U1.raw');
  assert.strictEqual(a.user.U5.label, 'vivid');
  assert.strictEqual(a.user.U5.raw.includes('粉紫'), true, '主色调应并入 U5.raw');
  assert.strictEqual(a.tech.T3.label, 'yes', 'T3 应自动引用 F11=yes');
  assert.deepStrictEqual(a.tech.T2.labels, ['contact', 'pay', 'health']);

  // ---- 断言 3：pay 降级 ----
  assert.ok(notices.some((n) => n.includes('在线支付')), '选 pay 应出现降级说明');
  assert.ok(a.defaults.some((d) => d.item === '在线支付' && d.value === '第二期增量'), 'defaults 应记录支付降级');

  // ---- 断言 4：C2 全链路 ----
  const prd = c2.buildPrd(a);
  assert.strictEqual(prd.ok, true, `C2 buildPrd 应通过：${JSON.stringify(prd.errors || prd.missing)}`);
  assert.strictEqual(prd.prd.project.name, '瑜伽馆预约');
  assert.ok(prd.prd.features.length >= 3, 'features 应包含核心动作+勾选功能');
  assert.ok(prd.userFacingText.includes('需求书：瑜伽馆预约'), '用户侧 PRD 应包含标题');
  assert.ok(prd.prd.tests.length > 0, '应生成测试种子');

  // 确认锁定
  const locked = c2.m7.confirm({ prd: prd.prd, answerJson: a, currentStatus: c2.STATUS.PRD_READY });
  assert.strictEqual(locked.ok, true, locked.reason || '');
  assert.strictEqual(locked.prdStatus, 'PRD_CONFIRMED');
  assert.strictEqual(locked.projectStatus, 'BUILDING');
  assert.ok(locked.version, '应产生版本戳');
  assert.ok(c2.STATUS[locked.prdStatus] !== undefined && c2.STATUS[locked.projectStatus] !== undefined, '状态应在 STATUS 常量中');

  console.log(`✅ 对话轮数：${seen.length}（预期 15-16 轮）`);
  console.log(`  问题顺序：${seen.join(' → ')}`);
  console.log(`✅ 跳过规则：F5/F12/T3 均正确跳过，R2 正确追加`);
  console.log(`✅ pay 降级 + defaults 记录正确`);
  console.log(`✅ C2 生成：复杂度 ${prd.prd.project.complexity}，预计 ${prd.prd.project.estMinutes} 分钟，features ${prd.prd.features.length} 项，tests ${prd.prd.tests.length} 条`);
  console.log(`✅ 确认锁定：PRD ${locked.prdStatus} → 项目 ${locked.projectStatus}（版本 ${locked.version}）`);
  console.log('🎉 链路验证全部通过');
}

run().catch((e) => { console.error(e); process.exit(1); });
