/**
 * 验证「锁定只防删、编辑不改锁定状态」（2026-10-05）
 * 规则：已锁定的工作流可以编辑；编辑/保存配置**不得改变锁定状态**（既不能丢失，也不能被编辑解开）。
 * 测试在 strategy-conduct 上进行，结束还原原始存档。
 */
const db = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs');
const admin = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/admin-api.cjs');
const build = require('D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/build-orchestrator.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };

const M = 'strategy-conduct';
const snapshot = JSON.parse(JSON.stringify(db.loadWorkflow(M))); // 原始存档，用于还原
const lockedNow = () => !!(db.loadWorkflow(M) || {}).locked;

console.log('测试对象：' + ((snapshot.meta || {}).name || M) + '（' + M + '）\n');

/* 0) 先确保未锁定 */
db.saveWorkflow(M, { ...snapshot, locked: false });
ok(!lockedNow(), '【准备】已置为未锁定');

/* 1) 未锁定时编辑 → 保持未锁定 */
admin.saveMode(M, { meta: { desc: '验证：未锁定编辑' } });
ok(!lockedNow(), '未锁定时保存配置 → 仍为未锁定（不会凭空锁定）');

/* 2) 手动上锁（模拟管理员点「锁定」） */
db.saveWorkflow(M, { ...db.loadWorkflow(M), locked: true });
ok(lockedNow(), '【准备】已置为锁定');

/* 3) 锁定后编辑配置 → 锁定保持 */
admin.saveMode(M, { config: { ...build.getWorkflowConfig(M), maxFixAttempts: 2 } });
ok(lockedNow(), '锁定后保存配置 → 锁定状态保留（不丢失）');
ok(build.getWorkflowConfig(M).maxFixAttempts === 2, '  └ 同时配置确实被改动了（maxFixAttempts=2，说明"可编辑"成立）');

/* 4) 编辑时改文案 → 锁定保持 */
admin.saveMode(M, { meta: { desc: '验证：锁定中改文案' } });
ok(lockedNow(), '锁定后修改文案 → 锁定状态保留');

/* 5) 试图通过保存配置解锁 → 无效（关键边界） */
admin.saveMode(M, { config: { ...build.getWorkflowConfig(M), locked: false } });
ok(lockedNow(), '显式传 locked:false 保存 → 仍为锁定（编辑不能解锁）');

/* 6) 删除仍被拦截（锁定的本意） */
const del = admin.deleteMode(M);
ok(!del.ok && /锁定/.test(del.error || ''), '锁定工作流删除被拒 → ' + (del.error || ''));

/* 7) 解锁路径（setModeLocked）应能正常解锁 —— 直接走 db 层模拟其写入语义 */
db.saveWorkflow(M, { ...db.loadWorkflow(M), locked: false });
ok(!lockedNow(), '解锁入口（setModeLocked 的写入语义）→ 可正常解锁');

/* 8) 复制不受锁定影响：副本一律不带锁定 */
db.saveWorkflow(M, { ...db.loadWorkflow(M), locked: true });
const cp = admin.copyMode(M);
ok(cp.ok && !cp.config.locked, '复制已锁定的工作流 → 副本不带锁定（可立刻编辑）');
if (cp.ok) admin.deleteMode(cp.mode);

/* 还原 */
db.saveWorkflow(M, snapshot);
console.log('\n已还原原始存档：locked=' + !!snapshot.locked + '，maxFixAttempts=' + (snapshot.maxFixAttempts || '-'));
console.log('复核 → locked=' + lockedNow() + '，当前工作流：' + build.allModes().map((m) => (build.getWorkflowConfig(m.mode).meta || {}).name).join('、'));

console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 全部通过（锁定语义：只防删，编辑不改状态）'));
