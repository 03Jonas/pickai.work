/**
 * T27.1 验证：工作形态（flow 截断位）数据模型
 * 覆盖：老存档默认 full / normalize 白名单与非法回落 / flowOf / 真实保存链路 / 向导卡片下发 / 其他配置项无回归
 */
const base = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server';
const db = require(base + '/db.cjs');
const build = require(base + '/build-orchestrator.cjs');
const admin = require(base + '/admin-api.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };

console.log('【1】现有工作流（老存档）读取');
for (const m of build.allModes()) {
  const cfg = build.getWorkflowConfig(m.mode);
  ok(cfg.flow === 'full', m.mode + ' → flow=' + cfg.flow + '（老存档默认 full，行为不变）');
}

console.log('\n【2】normalizeWorkflowConfig 白名单');
ok(build.normalizeWorkflowConfig('wf-flow-t', { v: 4, flow: 'result' }).flow === 'result', '合法值保留：flow=result');
ok(build.normalizeWorkflowConfig('wf-flow-t', { v: 4, flow: 'answer' }).flow === 'answer', '合法值保留：flow=answer');
ok(build.normalizeWorkflowConfig('wf-flow-t', { v: 4, flow: 'whatever' }).flow === 'full', '非法值回落：flow=whatever → full');
ok(build.normalizeWorkflowConfig('wf-flow-t', {}).flow === 'full', '未声明 → full');
ok(build.normalizeWorkflowConfig('wf-flow-t', null).flow === 'full', '空输入（内置默认路径）→ full');

console.log('\n【3】flowOf 判定');
ok(build.flowOf('iterate') === 'full', "flowOf('iterate') = full");
const vs = build.WORKFLOW_FLOWS.join('/');
ok(vs === 'full/result/answer', '枚举清单 = ' + vs);

console.log('\n【4】真实保存链路（改 flow 不影响其他配置）');
const M = 'strategy-conduct';
const snap = JSON.parse(JSON.stringify(db.loadWorkflow(M)));
const before = build.getWorkflowConfig(M);
admin.saveMode(M, { config: { ...before, flow: 'result' } });
const after = build.getWorkflowConfig(M);
ok(after.flow === 'result', 'saveMode 保存 flow=result → 读回 result');
ok(JSON.stringify(after.nodePrompts) === JSON.stringify(before.nodePrompts), '  └ 节点提示词未被破坏');
ok(JSON.stringify(after.nodeSkills) === JSON.stringify(before.nodeSkills), '  └ Skill 挂载未被破坏');
ok(JSON.stringify(after.audience) === JSON.stringify(before.audience), '  └ 可见范围未被破坏');
ok(after.status === before.status && after.maxFixAttempts === before.maxFixAttempts, '  └ 状态 / 修复上限未被破坏');
db.saveWorkflow(M, snap);
ok(build.flowOf(M) === 'full', '测试后已还原为 full');

console.log('\n【5】向导卡片下发（/api/meta 数据源）');
const cards = admin.appTypesWithOverrides(null);
ok(cards.length > 0, '未登录可见卡片 ' + cards.length + ' 张');
ok(cards.every((c) => c.flow && build.WORKFLOW_FLOWS.includes(c.flow)), '每张卡片都带合法 flow（' + cards.map((c) => c.key + ':' + c.flow).join('、') + '）');
ok(cards.every((c) => c.input && c.outputs), '  └ input / outputs 仍在下发（无回归）');

console.log('\n【6】中台列表接口');
const lm = admin.listModes();
ok(lm.modes.every((m) => build.WORKFLOW_FLOWS.includes(m.config.flow)), 'listModes 的 config.flow 全部合法');

console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 全部通过（T27.1 数据模型）'));
