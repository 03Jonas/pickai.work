/**
 * QA 冒烟 · 批量创建工作的「期望数量」参考（2026-10-07）
 *
 * 覆盖两件事，且**不触发真实模型调用**（合法 count 那条路径会调模型，故不在此测）：
 *   ① 提示词注入：count 合法 → 写入「管理员期望拆成 N 个」；留空/超范围 → 不注入
 *   ② 接口参数校验：count 非法（0 / 超上限 / 小数 / 非数字）与三缺一 → 400，且发生在 makeCaller 之前
 * 运行：node QA/jai-work-v1.0/tests/batch-workflow-count-verify.cjs
 */
const path = require('node:path');
const admin = require(path.resolve(__dirname, '../../../jai-work-v1.0/server/admin-api.cjs'));

let pass = 0;
let fail = 0;
const ok = (c, label) => {
  if (c) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

const base = { goal: '提升客服效率', duty: '处理日常咨询与售后', requirement: '当日答复，口径统一' };

(async () => {
  console.log('\n① 提示词注入（buildBatchDraftPrompt）');
  const withCount = admin.buildBatchDraftPrompt({ ...base, count: 5 });
  ok(withCount.includes('管理员期望拆成 5 个'), 'count=5 → 提示词含「管理员期望拆成 5 个」');
  ok(withCount.includes('不要为凑数硬拆'), '同时保留「不为凑数硬拆」的纪律（参考值而非硬指标）');
  ok(withCount.includes('1~8 条'), '仍保留 1~8 的硬上限表述');

  const noCount = admin.buildBatchDraftPrompt({ ...base, count: '' });
  ok(!noCount.includes('期望拆成'), 'count 留空 → 不注入期望数量（保持 AI 自主判断）');

  const badCount = admin.buildBatchDraftPrompt({ ...base, count: 99 });
  ok(!badCount.includes('期望拆成'), 'count 超范围 → 提示词层降级为不指定（拦截交给接口层）');

  console.log('\n② 接口参数校验（draftWorkflowsBatch，均在调用模型前返回）');
  for (const bad of ['0', '9', '1.5', 'abc', '-2']) {
    const r = await admin.draftWorkflowsBatch({ ...base, count: bad }, {});
    ok(!r.ok && r.status === 400 && r.error.includes('1~8'), `count="${bad}" → 400（期望数量需为 1~8 的整数）`);
  }
  const rMissing = await admin.draftWorkflowsBatch({ goal: '', duty: 'x', requirement: 'y' }, {});
  ok(!rMissing.ok && rMissing.status === 400, '三缺一 → 400（原校验未被破坏）');

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e); process.exit(1); });
