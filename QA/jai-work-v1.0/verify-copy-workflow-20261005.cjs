/**
 * 冒烟验证「复制工作流」（2026-10-05）
 * 覆盖：命名递增 / 重名冲突取最小可用 / 内容逐字段一致 / 初始草稿 / 排序紧跟源 / 副本可删
 * 测试数据（副本 + 排序偏移）在结束时会全部还原。
 */
const db = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs');
const build = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/build-orchestrator.cjs');
const admin = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/admin-api.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (k) => String((build.getWorkflowConfig(k).meta || {}).name || '');

/* ---- 测试前快照（用于还原） ---- */
const before = build.allModes().map((m) => ({ mode: m.mode, sortOrder: m.sortOrder }));

/* ---- 清掉历史残留副本 ---- */
for (const m of build.allModes()) {
  if (/^继续迭代\(\d+\)/.test(nameOf(m.mode))) { admin.deleteMode(m.mode); console.log('  清理残留副本：' + nameOf(m.mode)); }
}

const SRC = 'iterate';
const srcCfg = build.getWorkflowConfig(SRC);
console.log('\n源工作流：' + srcCfg.meta.name + '（' + SRC + '，status=' + srcCfg.status + '）\n');

/* ---- 1) 首次复制 ---- */
console.log('【1】首次复制');
const r1 = admin.copyMode(SRC);
ok(r1.ok, '复制成功 → ' + r1.name + '（key=' + r1.mode + '）');
ok(r1.name === '继续迭代(1)', '命名 = 继续迭代(1)');
ok(r1.config.status === 'draft', '初始状态 = draft（草稿，不发布不启用）');

/* ---- 2) 内容逐字段一致 ---- */
console.log('\n【2】克隆内容与原工作流一致');
const c1 = r1.config;
ok(same(c1.nodePrompts, srcCfg.nodePrompts), '节点提示词（chat/prd/generate/fix）完全一致');
ok(same(c1.nodeSkills, srcCfg.nodeSkills), 'Skill 挂载完全一致');
ok(same(c1.nodeKnowledge, srcCfg.nodeKnowledge), '知识库挂载完全一致');
ok(same(c1.input, srcCfg.input), '输入方式一致');
ok(same(c1.outputs, srcCfg.outputs), '产出物形态一致');
ok(same(c1.audience, srcCfg.audience), '可见范围一致');
ok(same(c1.checks, srcCfg.checks) && c1.maxFixAttempts === srcCfg.maxFixAttempts, '探测检查 + 修复上限一致');
ok(c1.baseMode === srcCfg.baseMode, 'baseMode 一致（' + c1.baseMode + '）');
ok(!c1.locked, '副本不带锁定标记（可立即编辑）');

/* ---- 3) 排序紧跟源 ---- */
console.log('\n【3】列表位置');
const ordered = build.allModes();
const iSrc = ordered.findIndex((m) => m.mode === SRC);
const iCopy = ordered.findIndex((m) => m.mode === r1.mode);
ok(iCopy === iSrc + 1, '副本紧跟源工作流之后（第 ' + (iCopy + 1) + ' 行 / 共 ' + ordered.length + ' 行）');

/* ---- 4) 再次复制 → 递增 ---- */
console.log('\n【4】重复复制');
const r2 = admin.copyMode(SRC);
ok(r2.name === '继续迭代(2)', '第二次复制 → ' + r2.name + '（编号递增）');
const r3 = admin.copyMode(r1.mode);
ok(r3.name === '继续迭代(1)(1)', '复制副本自身 → ' + r3.name + '（无括号冲突时按追加式命名）');

/* ---- 5) 重名冲突：占用 (3) 后应取最小可用 ---- */
console.log('\n【5】重名冲突处理');
admin.saveMode(r3.mode, { meta: { name: '继续迭代(3)' } }); // 人为占用 (3)
const r4 = admin.copyMode(SRC);
ok(r4.name === '继续迭代(4)', '已占用 (1)(2)(3) → 取下一个可用编号 → ' + r4.name);
// 把 (4) 改成 (9)：此时占用的是 (1)(2)(3)(9) → 最小可用应为 (4)
admin.saveMode(r4.mode, { meta: { name: '继续迭代(9)' } });
const r5 = admin.copyMode(SRC);
ok(r5.name === '继续迭代(4)', '占用 (1)(2)(3)(9) → 取最小可用 → ' + r5.name + '（不跳号、不复用空号）');

/* ---- 6) 内置工作流副本是普通自定义工作流（可编辑可删） ---- */
console.log('\n【6】副本属性');
ok(r1.builtin === false, '副本 builtin=false（是普通自定义工作流，可改名/编辑/删除）');
ok(nameOf(r1.mode) === '继续迭代(1)', '副本显示名与返回值一致');

/* ---- 清理：删除全部测试副本 + 还原排序 ---- */
console.log('\n【清理】');
const copies = [r1, r2, r3, r4, r5].map((r) => r.mode);
let removed = 0;
for (const k of copies) { if (db.loadWorkflow(k)) { admin.deleteMode(k); removed += 1; } }
for (const b of before) {
  const c = db.loadWorkflow(b.mode);
  if (c && c.sortOrder !== b.sortOrder) db.saveWorkflow(b.mode, { ...c, sortOrder: b.sortOrder });
}
console.log('  已删除测试副本 ' + removed + ' 个；排序已还原为：' + build.allModes().map((m) => m.mode + '#' + m.sortOrder).join('、'));
const left = build.allModes().filter((m) => /^继续迭代\(/.test(nameOf(m.mode)));
ok(left.length === 0, '无残留副本（当前工作流：' + build.allModes().map((m) => nameOf(m.mode)).join('、') + '）');

console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 全部通过（复制工作流功能）'));
