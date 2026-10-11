#!/usr/bin/env node
/**
 * 回归验证：僵尸任务自检（T62，2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/stalled-sweep-verify.cjs
 *
 * 背景（用户反馈）：3101 被重启后留下 BUILDING 孤儿任务，DB 里状态永远停在 BUILDING →
 *   用户端「删不掉」（后端运行态拦截）、中台「不能重试」（重试仅 FAILED 显示）= 死锁。
 *
 * T62 做法：服务启动时把「超过阈值仍无进展」的**运行态**任务标为 FAILED + errorCode 'STALLED'。
 *
 * 覆盖：
 *   ① 超时 BUILDING / TESTING / PACKAGING → FAILED 且 errorCode = STALLED
 *   ② 近期 BUILDING → **不动**（防误杀重启前刚发起的正常任务）
 *   ③ 超时 READY_FOR_REVIEW → **不动**（待验收，用户可能几小时后才验收）
 *   ④ hours=0 → 自检关闭
 *   ⑤ onlyOrphan=true + 内存有管线 → 不动
 *   ⑥ 测试任务零残留
 *
 * ⚠️ 副作用说明：`sweepStalledTasks` 会遍历 tasks **全表**，因此会把库里真实存在的僵尸任务
 *    一并标记为 FAILED(STALLED) —— 这与服务启动自检的行为完全一致（属预期，不是脏数据）。
 *    脚本会打印「顺带清理的真实任务」清单，便于核对。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));

const TS = Date.now().toString(36);
const created = [];
let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const idOf = (suffix) => `t_stall_${TS}_${suffix}`;
/** 造一个指定状态、指定「陈旧程度」的任务（updatedAt 回拨 ageHours 小时） */
const mk = (suffix, status, ageHours) => {
  const id = idOf(suffix);
  const at = new Date(Date.now() - ageHours * 3600e3).toISOString();
  db.saveTask({
    taskId: id, status, projectName: `T僵尸自检-${suffix}`, version: 'v1.0.0',
    stages: [], logs: [], createdAt: at, updatedAt: at,
  });
  created.push(id);
  return id;
};
const statusOf = (id) => (db.loadTask(id) || {}).status;
const codeOf = (id) => (db.loadTask(id) || {}).errorCode;

(async () => {
  console.log('僵尸任务自检（T62）· 回归');

  // 造样本：3 个超时运行态（应被清理）+ 2 个不该被清理的
  mk('old', 'BUILDING', 5);            // 超时 5h
  mk('test', 'TESTING', 4);            // 超时 4h
  mk('pkg', 'PACKAGING', 3);           // 超时 3h
  mk('new', 'BUILDING', 0.2);          // 才 12 分钟 → 不动
  mk('rev', 'READY_FOR_REVIEW', 10);   // 待验收 → 不动（即便超时 10h）
  // 无时间戳的运行态任务（用户那个卡 10+ 小时、连 updatedAt 都没有的 BUILDING 就是这类）
  const noTsId = idOf('nots');
  db.saveTask({ taskId: noTsId, status: 'BUILDING', projectName: 'T僵尸自检-nots', version: 'v1.0.0', stages: [], logs: [] });
  created.push(noTsId);

  const real0 = db.db.prepare("SELECT COUNT(*) n FROM tasks WHERE id NOT LIKE 't_stall_%'").get().n;
  const r = await build.sweepStalledTasks({ hours: 2 });

  check('① 超时 BUILDING → FAILED', statusOf(idOf('old')) === 'FAILED', statusOf(idOf('old')));
  check('① 错误码 = STALLED', codeOf(idOf('old')) === 'STALLED', String(codeOf(idOf('old'))));
  check('① 超时 TESTING → FAILED', statusOf(idOf('test')) === 'FAILED', statusOf(idOf('test')));
  check('① 超时 PACKAGING → FAILED', statusOf(idOf('pkg')) === 'FAILED', statusOf(idOf('pkg')));
  check('② 近期 BUILDING 保持不动（防误杀）', statusOf(idOf('new')) === 'BUILDING', statusOf(idOf('new')));
  check('③ 超时 READY_FOR_REVIEW 保持不动（待验收不纳入）',
    statusOf(idOf('rev')) === 'READY_FOR_REVIEW', statusOf(idOf('rev')));
  check('① **无时间戳**的 BUILDING → FAILED（最典型僵尸任务，不得被跳过）',
    statusOf(noTsId) === 'FAILED', statusOf(noTsId));
  check('① swept 计数 ≥ 4（我造的 4 个运行态）', r.swept >= 4, `swept=${r.swept}`);
  check('自检未误删任何任务（数量不变）',
    db.db.prepare("SELECT COUNT(*) n FROM tasks WHERE id NOT LIKE 't_stall_%'").get().n === real0);

  // ④ hours=0 → 关闭自检
  mk('off', 'BUILDING', 9);
  const rOff = await build.sweepStalledTasks({ hours: 0 });
  check('④ hours=0 → 自检关闭，任务不动',
    statusOf(idOf('off')) === 'BUILDING' && rOff.skipped === 'disabled', `${statusOf(idOf('off'))} / ${rOff.skipped}`);

  // ⑤ onlyOrphan：内存里还有管线 → 不动
  const memId = mk('mem', 'BUILDING', 9);
  const memTask = db.loadTask(memId);
  build.tasks.set(String(memTask.taskId), memTask); // 模拟「内存里有管线在跑」
  await build.sweepStalledTasks({ hours: 2, onlyOrphan: true });
  check('⑤ onlyOrphan：内存有管线 → 不动', statusOf(memId) === 'BUILDING', statusOf(memId));
  build.tasks.delete(String(memTask.taskId));

  // 顺带清理的真实任务（与启动自检同行为，属预期）
  const sweptReal = (r.items || []).filter((x) => !String(x.taskId || '').startsWith(`t_stall_${TS}`));
  if (sweptReal.length) {
    console.log(`  ℹ️  顺带标记为 FAILED(STALLED) 的真实任务 ${sweptReal.length} 个：`);
    for (const x of sweptReal.slice(0, 10)) console.log(`      - ${x.projectName}${x.version ? ` ${x.version}` : ''}`);
  } else {
    console.log('  ℹ️  库内没有其它僵尸任务（真实任务无需清理）');
  }

  // ⑥ 清理测试任务
  for (const id of created) { try { db.deleteTask(id); } catch { /* ignore */ } }
  const left = db.db.prepare('SELECT COUNT(*) n FROM tasks WHERE id LIKE ?').get(`t_stall_${TS}_%`).n;
  check('⑥ 测试任务零残留', left === 0, `left=${left}`);

  console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}`);
  process.exit(fail ? 1 : 0);
})();
