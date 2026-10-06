/**
 * T27.12 验证：节点级开关（disabledNodes）
 * 覆盖：老存档全开 / 白名单（核心环节无法被关闭）/ 去重 / 非法值忽略 / 真实保存链路 / 与形态共存
 */
const base = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server';
const db = require(base + '/db.cjs');
const build = require(base + '/build-orchestrator.cjs');
const admin = require(base + '/admin-api.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };

console.log('【1】老存档零迁移：默认全部开启');
for (const m of build.allModes()) {
  const cfg = build.getWorkflowConfig(m.mode);
  ok(Array.isArray(cfg.disabledNodes) && cfg.disabledNodes.length === 0, m.mode + ' → disabledNodes=[]（全开）');
}

console.log('\n【2】白名单：只有可选环节能被关闭');
const n1 = build.normalizeWorkflowConfig('wf-tog', { v: 4, disabledNodes: ['chat', 'confirm'] });
ok(JSON.stringify(n1.disabledNodes) === JSON.stringify(['chat', 'confirm']), "可选环节 ['chat','confirm'] 保留");
const n2 = build.normalizeWorkflowConfig('wf-tog', { v: 4, disabledNodes: ['generate'] });
ok(n2.disabledNodes.length === 0, '必需环节 generate 被过滤（唯一不可关）→ ' + JSON.stringify(n2.disabledNodes));
const n3 = build.normalizeWorkflowConfig('wf-tog', { v: 4, disabledNodes: ['chat', 'prd', 'probe', 'hack', 'chat', 'generate'] });
ok(JSON.stringify(n3.disabledNodes) === JSON.stringify(['chat', 'prd', 'probe']), '混合输入 → 只留合法项、去重、滤掉 generate：' + JSON.stringify(n3.disabledNodes));
ok(build.normalizeWorkflowConfig('wf-tog', {}).disabledNodes.length === 0, '未声明 → []');
ok(build.normalizeWorkflowConfig('wf-tog', { v: 4, disabledNodes: 'chat' }).disabledNodes.length === 0, '非数组输入 → []（不炸）');

console.log('\n【3】可选环节清单');
ok(JSON.stringify(build.NODE_TOGGLES) === JSON.stringify(['chat', 'prd', 'confirm', 'probe', 'package']), 'NODE_TOGGLES = ' + build.NODE_TOGGLES.join('/'));
ok(!build.NODE_TOGGLES.includes('generate'), '  └ generate（需求锁定 / 加工）不在白名单内 —— 唯一必需环节');

console.log('\n【4】真实保存链路（关节点不影响其他配置）');
const M = 'strategy-conduct';
const snap = JSON.parse(JSON.stringify(db.loadWorkflow(M)));
const before = build.getWorkflowConfig(M);
admin.saveMode(M, { config: { ...before, flow: 'result', disabledNodes: ['chat', 'confirm'] } });
const after = build.getWorkflowConfig(M);
ok(JSON.stringify(after.disabledNodes) === JSON.stringify(['chat', 'confirm']), 'saveMode 保存 [chat,confirm] → 读回一致');
ok(after.flow === 'result', '  └ 与形态字段共存：flow=result');
ok(JSON.stringify(after.nodePrompts) === JSON.stringify(before.nodePrompts), '  └ 节点提示词未被破坏');
ok(JSON.stringify(after.nodeSkills) === JSON.stringify(before.nodeSkills), '  └ Skill 挂载未被破坏');
ok(JSON.stringify(after.audience) === JSON.stringify(before.audience), '  └ 可见范围未被破坏');
ok(after.status === before.status, '  └ 状态未被破坏');
db.saveWorkflow(M, snap);
ok(build.getWorkflowConfig(M).disabledNodes.length === 0 && build.flowOf(M) === 'full', '测试后已还原（全开 + full）');

console.log('\n【5】形态预设（前端 FLOW_PRESET 的对应值，后端校验其合法性）');
const PRESET = { full: [], result: ['chat', 'prd', 'confirm'], answer: ['chat', 'prd', 'confirm', 'probe', 'package'] };
for (const [flow, list] of Object.entries(PRESET)) {
  const c = build.normalizeWorkflowConfig('wf-tog', { v: 4, flow, disabledNodes: list });
  ok(c.flow === flow && JSON.stringify(c.disabledNodes) === JSON.stringify(list), flow + ' 预设 → 形态与开关均可落库：' + JSON.stringify(c.disabledNodes));
}

console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 全部通过（T27.12 节点级开关）'));
