#!/usr/bin/env node
/**
 * 一次性回归验证：中台「类型」列 = 任务**自身的工作流 mode**（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/task-type-version-verify.cjs
 *
 * 口径（admin-api.taskTypeOf）：类型列**只认任务自身 mode**，不再按「版本序号」改写成「继续迭代」。
 *   · 「继续迭代」只在任务真的是 `iterate` 工作流时出现；
 *   · **重试**（就地重启同一任务，mode 不变）/ **同项目重名再建** / 问答型·单次任务型的**新建版本**，
 *     都显示**原工作流的模式名称**（用户 2026-10-11 反馈）。
 *
 * 手法：纯模块级（不起服务）—— 造临时任务落库，调 admin.listTasks() / admin.taskDetail() 断言，
 *      结束删除临时数据（零残留）。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));

const TS = Date.now().toString(36);
const U = `t_typev_u_${TS}`;
const UID = `u_typev_${TS}`;
const PROJ = (n) => `T类型验证-${n}-${TS}`;
const ids = [];

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 造一条任务（同项目名同用户，时间递增 → 第一条为首版） */
function mk(key, projectName, mode, flow, minute, version) {
  const id = `t_typev_${key}_${TS}`;
  const at = new Date(Date.UTC(2026, 0, 1, 0, minute, 0)).toISOString();
  db.saveTask({
    taskId: id, sessionId: null, projectName, mode, flow, version,
    status: 'DELIVERED', sessionUsername: U, userId: UID,
    startedAt: at, createdAt: at,
  });
  ids.push(id);
  return id;
}

function cleanup() {
  for (const id of ids) {
    try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(id); } catch { /* ignore */ }
  }
  try { db.db.prepare('DELETE FROM users WHERE username = ?').run(U); } catch { /* ignore */ }
}

(() => {
  db.saveUser({
    id: UID, username: U, email: `${U}@test.local`,
    password_hash: auth.hashPassword('Passw0rd123'), role: 'user', status: 'active',
    created_at: new Date().toISOString(), group_id: 'ug_uncategorized',
  });

  // 项目型（full）
  const fullV1 = mk('full1', PROJ('full'), 'site', 'full', 1, 'v1.0.0');        // 首版
  const fullIter = mk('full2', PROJ('full'), 'iterate', 'full', 2, 'v1.1.0');   // 「继续迭代」产生的版本（mode=iterate）
  const fullRetry = mk('full3', PROJ('full'), 'site', 'full', 3, 'v1.2.0');     // 重试/重名产生的非首版（mode 仍是原工作流）
  // 问答型（answer）：v2 = 开启新一轮对话
  const qaV1 = mk('qa1', PROJ('qa'), 'plat-ops-cs', 'answer', 4, 'v1.0.0');
  const qaV2 = mk('qa2', PROJ('qa'), 'plat-ops-cs', 'answer', 5, 'v1.1.0');
  // 单次任务型（result）：v2 = 重新提交输入
  const rsV1 = mk('rs1', PROJ('rs'), 'knowledge-extract', 'result', 6, 'v1.0.0');
  const rsV2 = mk('rs2', PROJ('rs'), 'knowledge-extract', 'result', 7, 'v1.1.0');

  const rows = admin.listTasks();
  const typeOf = (id) => (rows.find((r) => r.taskId === id) || {}).projectType;

  check('① 项目型首版 → 自身工作流', typeOf(fullV1) === 'site', typeOf(fullV1));
  check('② 「继续迭代」产生的版本（mode=iterate）→ 继续迭代', typeOf(fullIter) === 'iterate', typeOf(fullIter));
  check('★ ③ 项目型**非首版但非迭代**（重试/重名）→ 显示**原来的模式名称**', typeOf(fullRetry) === 'site', typeOf(fullRetry));
  check('④ 问答型首版 → 自身工作流', typeOf(qaV1) === 'plat-ops-cs', typeOf(qaV1));
  check('★ ⑤ 问答型新版本 → 沿用原版本类型（不是继续迭代）', typeOf(qaV2) === 'plat-ops-cs', typeOf(qaV2));
  check('⑥ 单次任务型首版 → 自身工作流', typeOf(rsV1) === 'knowledge-extract', typeOf(rsV1));
  check('★ ⑦ 单次任务型新版本 → 沿用原版本类型（不是继续迭代）', typeOf(rsV2) === 'knowledge-extract', typeOf(rsV2));

  // 详情页与列表同口径
  const dRetry = admin.taskDetail(fullRetry) || {};
  check('⑧ 详情页口径一致（非迭代的非首版 = 原模式）', dRetry.projectType === 'site', dRetry.projectType);
  const dQa = admin.taskDetail(qaV2) || {};
  check('⑨ 详情页口径一致（问答型新版本 = 原类型）', dQa.projectType === 'plat-ops-cs', dQa.projectType);
  const dIter = admin.taskDetail(fullIter) || {};
  check('⑩ 详情页口径一致（真迭代 = 继续迭代）', dIter.projectType === 'iterate', dIter.projectType);

  cleanup();
  console.log(`\n中台类型列（= 任务自身工作流 mode）：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
