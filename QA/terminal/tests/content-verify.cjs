#!/usr/bin/env node
/**
 * 内容库回归（V2.2 · C1）：上传 / 幂等 / 更新 / 查询 / 编辑 / 分组 / 分配
 *
 * 直接用 `JAI_DATA_DIR` 指向**临时目录**（不启 HTTP、不碰真实 term.db），
 * 因而可反复执行、零副作用。覆盖 C1 的全部交付面：
 *   · ingest：created / deduped / updated，id 沿用来源 id（保证工作流引用不失配）
 *   · 校验：缺 workflow / 未知类型 / 体积超限 / Skill 上限
 *   · 查询：listContent / getContent（knowledge 带 docs）
 *   · 编辑：元信息级改（名称 / 正文 / 启用），hash 随之变化
 *   · 分组：新建 / 改名 / 冲突 / 移动 / 删组回「未分组」（**不删内容**）
 *   · 分配：assign（replace 语义）/ revokeAll / 目标反查
 *
 * 用法：node QA/terminal/tests/content-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离数据目录（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-content-'));
process.env.JAI_DATA_DIR = TMP;

const db = require('../../../term-server/db.cjs');
const content = require('../../../term-server/content.cjs');

let pass = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${e.message}`);
  }
}
function ok(r, msg) {
  assert.equal(r && r.ok, true, `${msg}（实际：${JSON.stringify(r)}）`);
  return r;
}

console.log(`\n内容库 C1 回归（数据目录：${TMP}）\n`);

// ---------------------------------------------------------------------------
console.log('[1] ingest · created');
const payload = {
  workflow: {
    id: 'wf-demo', name: '客服质检', mode: 'qc',
    data: { nodeSkills: { generate: ['sk-a'] }, nodeKnowledge: { generate: ['kb-1'] }, maxFix: 3 },
  },
  skills: [{ id: 'sk-a', name: '质检口径', description: '评分细则', content: '# 评分\n- 准确性' }],
  knowledgeBases: [{ id: 'kb-1', name: '质检手册', docs: [{ title: '总则', content: '第一条……' }, { title: '细则', content: '第二条……' }] }],
};
let r = ok(content.ingest('inst-0001', payload), '首次上传应成功');
check('工作流 created', () => assert.equal(r.results.find((x) => x.type === 'workflow').result, 'created'));
check('Skill 用来源 id', () => { assert.deepEqual(r.ids.skills, ['sk-a']); });
check('知识库用来源 id', () => { assert.equal(r.ids.knowledgeBases[0].id, 'kb-1'); });
check('知识库条目数 2', () => assert.equal(r.ids.knowledgeBases[0].docCount, 2));
check('summary 计数正确', () => assert.deepEqual(r.summary, { created: 3, updated: 0, deduped: 0 }));
check('来源实例已记录', () => assert.equal(db.findContentWorkflow('wf-demo').sourceInstanceId, 'inst-0001'));

// ---------------------------------------------------------------------------
console.log('[2] ingest · deduped（同内容重复上传）');
r = ok(content.ingest('inst-0001', payload), '重复上传也应成功');
check('全部 deduped', () => assert.equal(r.summary.deduped, 3));
check('未新增条目', () => assert.equal(db.listContentSkills().length, 1));

// ---------------------------------------------------------------------------
console.log('[3] ingest · updated（同 id 内容已变）');
const p2 = JSON.parse(JSON.stringify(payload));
p2.skills[0].content = '# 评分（v2）\n- 准确性\n- 时效性';
r = ok(content.ingest('inst-0002', p2), '改后上传应成功');
check('Skill 记为 updated', () => assert.equal(r.results.find((x) => x.type === 'skill').result, 'updated'));
check('内容已更新', () => assert.match(db.findContentSkill('sk-a').content, /时效性/));

// ---------------------------------------------------------------------------
console.log('[4] 校验');
check('缺 workflow → 400', () => { const x = content.ingest('i', {}); assert.equal(x.ok, false); assert.equal(x.status, 400); });
check('workflow.name 必填', () => { const x = content.ingest('i', { workflow: { data: {} } }); assert.equal(x.status, 400); });
check('Skill 空正文被拒', () => {
  const x = content.ingest('i', { workflow: { name: 'w', data: {} }, skills: [{ name: 's', content: '  ' }] });
  assert.equal(x.ok, false);
});
check('Skills 超上限 → 413', () => {
  const many = Array.from({ length: content.LIMITS.skills + 1 }, (_, i) => ({ name: `s${i}`, content: 'x' }));
  const x = content.ingest('i', { workflow: { name: 'w', data: {} }, skills: many });
  assert.equal(x.status, 413);
});
check('体积超限 → 413', () => {
  const big = { name: 'big', content: 'x'.repeat(content.LIMITS.contentLen + 10) };
  const x = content.ingest('i', { workflow: { name: 'w', data: {} }, skills: [big] });
  assert.equal(x.status, 413);
});
check('未知类型列表 → 400', () => assert.equal(content.listContent('nope').status, 400));

// ---------------------------------------------------------------------------
console.log('[5] 查询');
check('listContent(workflow) 不含 data', () => {
  const x = ok(content.listContent('workflow'), '列表应成功');
  assert.equal(x.items.length, 1);
  assert.equal(x.items[0].data, undefined);
});
check('listContent(workflow) 带 flow（「形态」列显示用；data 里没有 → 默认 full）', () => {
  const x = ok(content.listContent('workflow'), '列表应成功');
  assert.equal(x.items[0].flow, 'full');
});
check('getContent(workflow) 含 data', () => {
  const w = content.getContent('workflow', 'wf-demo');
  assert.deepEqual(w.data.nodeSkills, { generate: ['sk-a'] });
});
check('getContent(knowledge) 带 docs', () => {
  const k = content.getContent('knowledge', 'kb-1');
  assert.equal(k.docs.length, 2);
  assert.equal(k.docs[0].title, '总则');
});

// ---------------------------------------------------------------------------
console.log('[6] 编辑（元信息级）');
const before = db.findContentSkill('sk-a').contentHash;
r = ok(content.updateContent('skill', 'sk-a', { name: '质检口径（改）', enabled: false }), '编辑应成功');
check('名称已改', () => assert.equal(db.findContentSkill('sk-a').name, '质检口径（改）'));
check('启用已关', () => assert.equal(db.findContentSkill('sk-a').enabled, false));
check('content_hash 已重算', () => assert.notEqual(db.findContentSkill('sk-a').contentHash, before));
check('工作流可改名称', () => {
  const x = ok(content.updateContent('workflow', 'wf-demo', { name: '客服质检（改）' }), '改工作流名');
  assert.equal(x.item.name, '客服质检（改）');
});
check('Skill 正文不能清空', () => assert.equal(content.updateContent('skill', 'sk-a', { content: '   ' }).status, 400));

// ---------------------------------------------------------------------------
console.log('[7] 分组');
let g = ok(content.saveGroup('skill', { name: '质检类' }), '建分组应成功');
const gid = g.group.id;
check('重复名 → 409', () => assert.equal(content.saveGroup('skill', { name: '质检类' }).status, 409));
check('同名可用在另一类型', () => assert.equal(content.saveGroup('workflow', { name: '质检类' }).ok, true));
// 2026-10-17 · 目标存在性校验（防「显示已分发、实例收不到」的分发黑洞）
check('分发到不存在的分组 → 400', () => {
  const r = content.assign('workflow', 'wf-demo', [{ targetType: 'group', targetId: 'g-not-exist' }]);
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});
check('分发到不存在的实例 → 400', () => {
  const r = content.assign('workflow', 'wf-demo', [{ targetType: 'instance', targetId: 'inst-not-exist' }]);
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});
check('批量分发到无效目标 → 400', () => {
  const r = content.batchAssign('workflow', ['wf-demo'], [{ targetType: 'group', targetId: 'g-nope' }]);
  assert.equal(r.ok, false);
  assert.equal(r.status, 400);
});
// 2026-10-17：知识库分组放开（对齐工作流 / Skill）—— 原来这里断言的是 400「不支持」
check('knowledge 支持分组', () => assert.equal(content.listGroups('knowledge').ok, true));
const kg = ok(content.saveGroup('knowledge', { name: '质检类' }), 'knowledge 建分组应成功');
{
  const kb = db.saveContentKb({ id: 'ckb-qa-1', name: 'QA 库', description: '', contentHash: 'qa-hash' });
  ok(content.moveToGroup('knowledge', kb.id, kg.group.id), 'knowledge 移动到分组应成功');
  check('knowledge 归属已写入', () => assert.equal(db.findContentKb('ckb-qa-1').groupId, kg.group.id));
  ok(content.moveToGroup('knowledge', kb.id, db.UNGROUPED_CONTENT_GROUP_ID), 'knowledge 移回未分组应成功');
  check('knowledge 未分组哨兵落库为 null', () => assert.equal(db.findContentKb('ckb-qa-1').groupId, null));
}

r = ok(content.moveToGroup('skill', 'sk-a', gid), '移动到分组应成功');
check('归属已写入', () => assert.equal(db.findContentSkill('sk-a').groupId, gid));
r = ok(content.moveToGroup('skill', 'sk-a', db.UNGROUPED_CONTENT_GROUP_ID), '移回未分组应成功');
check('未分组哨兵落库为 null', () => assert.equal(db.findContentSkill('sk-a').groupId, null));

ok(content.moveToGroup('skill', 'sk-a', gid), '再移入分组');
r = ok(content.deleteGroup(gid), '删组应成功');
check('删组带出 moved', () => assert.equal(r.moved, 1));
check('组内 Skill 回未分组（**未删除**）', () => {
  assert.equal(db.findContentSkill('sk-a').groupId, null);
  assert.ok(db.findContentSkill('sk-a'), 'Skill 仍应存在');
});

// ---------------------------------------------------------------------------
console.log('[8] 分配');
// 2026-10-17 · assign 已加「目标存在性校验」（防分发黑洞）→ 回归需先造出真实实例与分组
const NOW0 = new Date().toISOString();
db.saveInstance({
  id: 'inst-0002', name: '目标实例', status: 'running',
  app_port: 4102, console_port: 4192, server_port: 3102,
  created_at: NOW0,
});
db.db.prepare('INSERT OR IGNORE INTO org_groups (id, name, parent_id, sort, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('grp-a', '华东销售部', null, 0, NOW0);
r = ok(content.assign('workflow', 'wf-demo', [
  { targetType: 'instance', targetId: 'inst-0002' },
  { targetType: 'group', targetId: 'grp-a' },
]), '分配应成功');
check('added = 2', () => assert.equal(r.added, 2));
check('重复分配幂等', () => {
  const x = ok(content.assign('workflow', 'wf-demo', [
    { targetType: 'instance', targetId: 'inst-0002' },
    { targetType: 'group', targetId: 'grp-a' },
  ]), '再分配');
  assert.equal(x.added, 0);
  assert.equal(x.removed, 0);
});
check('replace 语义：少传即撤回', () => {
  const x = ok(content.assign('workflow', 'wf-demo', [{ targetType: 'instance', targetId: 'inst-0002' }]), '收敛目标');
  assert.equal(x.removed, 1);
  assert.equal(x.assignments.length, 1);
});
check('目标反查', () => {
  const x = ok(content.assignmentsOfTarget('instance', 'inst-0002'), '反查应成功');
  assert.equal(x.assignments.length, 1);
  assert.equal(x.assignments[0].contentId, 'wf-demo');
});
check('空目标被拒', () => assert.equal(content.assign('workflow', 'wf-demo', []).status, 400));
check('不存在的内容 → 404', () => assert.equal(content.assign('workflow', 'nope', [{ targetType: 'instance', targetId: 'x' }]).status, 404));
r = ok(content.revokeAll('workflow', 'wf-demo'), '撤回全部应成功');
check('撤回后无分配', () => assert.equal(content.listContentAssignments('workflow', 'wf-demo').length, 0));
check('撤回不删内容', () => assert.ok(db.findContentWorkflow('wf-demo'), '工作流仍在'));

// ---------------------------------------------------------------------------
console.log('[9] 台账');
check('上传台账有记录', () => assert.ok(db.listContentUploads(50).length >= 3));

// ---------------------------------------------------------------------------
console.log('[10] C5 · 推送（期望态展开）');
// 造两个实例：inst-t1 在 grp-a；inst-t2 未分组（instances 表只有 created_at 时间戳列）
const NOW = new Date().toISOString();
db.db.prepare('INSERT INTO instances (id, name, status, group_id, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('inst-t1', '测试实例一', 'running', 'grp-a', NOW);
db.db.prepare('INSERT INTO instances (id, name, status, group_id, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('inst-t2', '测试实例二', 'running', null, NOW);

ok(content.assign('workflow', 'wf-demo', [{ targetType: 'instance', targetId: 'inst-t2' }]), '直接分配给 inst-t2');
check('直接分配 → 该实例期望态含 1 条工作流', () => {
  const c = content.contentOfInstance('inst-t2');
  assert.equal(c.workflows.length, 1);
  assert.equal(c.workflows[0].id, 'wf-demo');
  assert.equal(c.workflows[0].from, 'instance:inst-t2');
  assert.ok(c.workflows[0].hash, '带 content_hash（实例侧幂等键）');
});
check('未分配实例 → 三个空数组', () => {
  const c = content.contentOfInstance('inst-t1');
  assert.equal(c.workflows.length, 0);
  assert.equal(c.skills.length, 0);
  assert.equal(c.knowledgeBases.length, 0);
});

ok(content.assign('workflow', 'wf-demo', [{ targetType: 'group', targetId: 'grp-a' }]), '改按分组分配');
check('分组分配 → 组内实例自动获得（inst-t1）', () => {
  const c = content.contentOfInstance('inst-t1');
  assert.equal(c.workflows.length, 1);
  assert.equal(c.workflows[0].from, 'group:grp-a');
});
check('组外实例被摘除（inst-t2）', () => assert.equal(content.contentOfInstance('inst-t2').workflows.length, 0));

ok(content.assign('skill', 'sk-a', [{ targetType: 'instance', targetId: 'inst-t1' }]), '分配 Skill');
ok(content.assign('knowledge', 'kb-1', [{ targetType: 'instance', targetId: 'inst-t1' }]), '分配知识库');
check('三种内容都进同一份期望态', () => {
  const c = content.contentOfInstance('inst-t1');
  assert.equal(c.workflows.length, 1);
  assert.equal(c.skills.length, 1);
  assert.equal(c.skills[0].content.length > 0, true, 'Skill 正文随期望态下发');
  assert.equal(c.knowledgeBases.length, 1);
  assert.ok(c.knowledgeBases[0].docs.length >= 2, '知识库条目随期望态下发');
});

check('受影响实例（分组展开）', () => {
  assert.deepEqual(content.affectedInstances('workflow', 'wf-demo'), ['inst-t1']);
});
check('目标展开：instance', () => assert.deepEqual(content.targetInstanceIds('instance', 'inst-t2'), ['inst-t2']));
check('目标展开：group', () => assert.deepEqual(content.targetInstanceIds('group', 'grp-a'), ['inst-t1']));
check('目标展开：已软删实例不算', () => {
  db.db.prepare("UPDATE instances SET status='deleted' WHERE id=?").run('inst-t2');
  assert.deepEqual(content.targetInstanceIds('instance', 'inst-t2'), []);
  db.db.prepare("UPDATE instances SET status='running' WHERE id=?").run('inst-t2');
});
check('不存在的实例 → 空内容集（不抛错）', () => {
  const c = content.contentOfInstance('inst-nope');
  assert.deepEqual(c, { workflows: [], skills: [], knowledgeBases: [] });
});

ok(content.revokeAll('workflow', 'wf-demo'), '撤回全部');
check('撤回 → 期望态摘除，但**不删终端内容本体**', () => {
  assert.equal(content.contentOfInstance('inst-t1').workflows.length, 0);
  assert.ok(db.findContentWorkflow('wf-demo'), '内容仍在');
});

// ---------------------------------------------------------------------------
console.log('[11] 批量操作（批量删除 / 移动分组 / 批量分发）');
check('未知类型 → 400（三个批量入口都快速失败）', () => {
  assert.equal(content.batchDelete('nope', ['x']).status, 400);
  assert.equal(content.batchMoveToGroup('nope', ['x'], null).status, 400);
  assert.equal(content.batchAssign('nope', ['x'], [{ targetType: 'instance', targetId: 'inst-t2' }]).status, 400);
});
check('空选择 / 空目标 → 400', () => {
  assert.equal(content.batchDelete('skill', []).status, 400);
  assert.equal(content.batchMoveToGroup('skill', [], null).status, 400);
  assert.equal(content.batchAssign('workflow', ['wf-demo'], []).status, 400);
});
// 2026-10-17 · knowledge 已支持调整分组（与 workflow / skill 同口径）→ 断言正向
check('knowledge 支持调整分组', () => assert.equal(content.batchMoveToGroup('knowledge', ['kb-1'], null).ok, true));

// 批量分发（replace 语义）：affected 去重 → 调用方据此只 bump 一次版本
r = ok(content.batchAssign('workflow', ['wf-demo'], [{ targetType: 'group', targetId: 'grp-a' }]), '批量分发应成功');
check('assigned = 1', () => assert.equal(r.assigned, 1));
check('affected 已去重（grp-a 下只有 inst-t1）', () => assert.deepEqual(r.affected, ['inst-t1']));
check('重复批量分发幂等', () => {
  const x = ok(content.batchAssign('workflow', ['wf-demo'], [{ targetType: 'group', targetId: 'grp-a' }]), '再分发');
  assert.equal(x.assigned, 1);
  assert.deepEqual(x.affected, ['inst-t1']);
});
check('部分失败给明细（不整体回滚）', () => {
  const x = ok(content.batchAssign('workflow', ['wf-demo', 'wf-nope'],
    [{ targetType: 'instance', targetId: 'inst-t2' }]), '含不存在内容');
  assert.equal(x.assigned, 1);
  assert.equal(x.failed.length, 1);
  assert.equal(x.failed[0].id, 'wf-nope');
});

// 批量移动分组
const g2 = ok(content.saveGroup('skill', { name: '批量组' }), '建分组').group.id;
r = ok(content.batchMoveToGroup('skill', ['sk-a', 'sk-nope'], g2), '批量移动应成功');
check('moved = 1 / failed = 1', () => {
  assert.equal(r.moved, 1);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].id, 'sk-nope');
});
check('归属已写入', () => assert.equal(db.findContentSkill('sk-a').groupId, g2));

// 批量删除（⚠️ 删除是**幂等**的：`deleteContent` 不校验存在性 → 已不存在的 id 同样计成功）
r = ok(content.batchDelete('skill', ['sk-a', 'sk-nope']), '批量删除应成功');
check('deleted = 2（含已不存在的 id，幂等）', () => {
  assert.equal(r.deleted, 2);
  assert.equal(r.failed.length, 0);
});
check('内容确已删除', () => assert.ok(!db.findContentSkill('sk-a'), 'Skill 应已删除'));
check('条数上限：超限被截断到 batchMax', () => {
  const many = Array.from({ length: content.LIMITS.batchMax + 20 }, (_, i) => `none-${i}`);
  const x = content.batchDelete('workflow', many);
  assert.equal(x.ok, true);
  assert.equal(x.deleted, content.LIMITS.batchMax);
});

// ---------------------------------------------------------------------------
console.log('[13] 分发记录（只增不改的流水）');
// 造数据：组织分组行（供目标名快照）+ 一个新实例进该分组
db.db.prepare('INSERT OR IGNORE INTO org_groups (id, name, parent_id, sort, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('grp-a', '华东销售部', null, 0, NOW);
db.db.prepare('INSERT INTO instances (id, name, status, group_id, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('inst-log1', '日志实例一', 'running', 'grp-a', NOW);

check('日志可读（返回数组）', () => assert.ok(Array.isArray(content.listDispatchLogs().items)));
ok(content.revokeAll('workflow', 'wf-demo'), '清场：撤回既有分配');   // 清场产生的日志不计入断言

let n0 = content.listDispatchLogs().items.length;
ok(content.assign('workflow', 'wf-demo', [{ targetType: 'group', targetId: 'grp-a' }]), '分配给分组');
check('写入 1 条日志（新增目标才记）', () => assert.equal(content.listDispatchLogs().items.length, n0 + 1));
check('日志字段完整（内容 / 目标 / 实例名快照）', () => {
  const g = content.listDispatchLogs().items.find((x) => x.action === 'assign' && x.contentId === 'wf-demo');
  assert.ok(g, '应有 assign 日志');
  assert.equal(g.contentType, 'workflow');
  assert.equal(g.contentName, '客服质检（改）');
  assert.equal(g.targetType, 'group');
  assert.equal(g.targetName, '华东销售部');
  // 分组展开成实例，且存的是**名称快照**
  assert.deepEqual(g.instances.map((x) => x.name).sort(), ['日志实例一', '测试实例一']);
  assert.deepEqual(g.instances.map((x) => x.id).sort(), ['inst-log1', 'inst-t1']);
});
check('幂等重复分配 → 不再写日志', () => {
  const n = content.listDispatchLogs().items.length;
  ok(content.assign('workflow', 'wf-demo', [{ targetType: 'group', targetId: 'grp-a' }]), '再分配');
  assert.equal(content.listDispatchLogs().items.length, n);
});
check('replace 移除目标 → 记 revoke', () => {
  const n = content.listDispatchLogs().items.length;
  ok(content.assign('workflow', 'wf-demo', [{ targetType: 'instance', targetId: 'inst-log1' }]), '收敛到单实例');
  const items = content.listDispatchLogs().items;
  // 换目标 = 新增 inst-log1（assign）+ 移除 grp-a（revoke）→ **两条日志**
  assert.equal(items.length, n + 2);
  const g = items.find((x) => x.action === 'revoke' && x.contentId === 'wf-demo');
  assert.ok(g, '应有 revoke 日志');
  assert.equal(g.targetName, '华东销售部');
});
check('撤回全部 → 逐目标记 revoke', () => {
  const n = content.listDispatchLogs().items.length;
  ok(content.revokeAll('workflow', 'wf-demo'), '撤回全部');
  assert.equal(content.listDispatchLogs().items.length, n + 1);
});
// 2026-10-17 · 按记录撤回（**前端唯一入口**：一次撤「内容 × 目标」一条）
{
  ok(content.assign('workflow', 'wf-demo', [{ targetType: 'instance', targetId: 'inst-log1' }]), '造一条分发');
  const lg = content.listDispatchLogs().items.find((x) => x.action === 'assign' && x.contentId === 'wf-demo');
  check('按记录撤回：撤单条 assign', () => {
    const r = content.revokeDispatchLog(lg.id);
    assert.equal(r.ok, true);
    assert.equal(r.removed, 1);
  });
  check('按记录撤回：重复撤 → 400', () => {
    assert.equal(content.revokeDispatchLog(lg.id).status, 400);
  });
  check('按记录撤回：撤 revoke 记录 → 400', () => {
    const rl = content.listDispatchLogs().items.find((x) => x.action === 'revoke');
    assert.ok(rl, '有撤回记录');
    assert.equal(content.revokeDispatchLog(rl.id).status, 400);
  });
  check('按记录撤回：记录不存在 → 404', () => {
    assert.equal(content.revokeDispatchLog('cdl_nope').status, 404);
  });
}
check('内容删除后日志仍可读（名称快照）', () => {
  ok(content.ingest('inst-x', { workflow: { id: 'wf-tmp', name: '临时流', mode: 'tmp', data: {} } }), '造内容');
  ok(content.assign('workflow', 'wf-tmp', [{ targetType: 'instance', targetId: 'inst-log1' }]), '分发');
  ok(content.deleteContent('workflow', 'wf-tmp'), '删除内容');
  const g = content.listDispatchLogs().items.find((x) => x.contentId === 'wf-tmp');
  assert.ok(g, '日志仍在');
  assert.equal(g.contentName, '临时流');
});

// ---------------------------------------------------------------------------
console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
process.exit(failed ? 1 : 0);
