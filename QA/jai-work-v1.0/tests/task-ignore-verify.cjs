#!/usr/bin/env node
/**
 * 一次性回归验证：任务「忽略」（2026-10-09）
 * 运行：node QA/jai-work-v1.0/tests/task-ignore-verify.cjs
 *
 * 规则：中台任务总览的「忽略」只把任务从列表**隐藏**，**不改任务状态**（仍为失败/已停止）。
 * 手法：临时端口起新代码实例 + admin token；造一个 FAILED 测试任务 → 忽略 → 断言列表不含、状态仍 FAILED；自动清场。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3199);
const API = `http://127.0.0.1:${PORT}/api`;
const TID = 't_ignoretest_1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(TID); } catch { /* 忽略 */ }
}

(async () => {
  // 造一个失败任务（最小字段）
  db.saveTask({ taskId: TID, sessionId: null, status: 'FAILED', projectName: '忽略验证', error: 'test', startedAt: new Date().toISOString() });

  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { cleanup(); console.log(`\n任务忽略验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  const token = auth.createToken(db.listConsoleAccounts()[0]);
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const listIds = async () => {
    const r = await (await fetch(`${API}/admin/tasks`, { headers: H })).json().catch(() => ({}));
    return (r.tasks || []).map((t) => t.taskId);
  };

  check('忽略前：任务出现在总览', (await listIds()).includes(TID));

  // 忽略前：「最近失败」提醒里有它
  const monBefore = await (await fetch(`${API}/admin/monitor`, { headers: H })).json().catch(() => ({}));
  const failedBefore = (monBefore.monitor?.failedRecent || []).map((x) => x.taskId);
  check('忽略前：任务在「最近失败」提醒里', failedBefore.includes(TID), failedBefore.join(','));

  const res = await fetch(`${API}/admin/tasks/${TID}/ignore`, { method: 'POST', headers: H, body: '{}' });
  check('忽略接口 → 200', res.status === 200, String(res.status));

  // ★ 忽略的语义（2026-10-10 用户澄清）：任务**仍留在总览列表**，只是不再计入「最近失败」提醒
  const listAfter = await (await fetch(`${API}/admin/tasks`, { headers: H })).json().catch(() => ({}));
  const rowAfter = (listAfter.tasks || []).find((x) => x.taskId === TID);
  check('★ 忽略后：任务仍在总览列表', !!rowAfter, (listAfter.tasks || []).map((x) => x.taskId).join(','));
  check('★ 列表下发 ignored=true（前端据此隐藏「忽略」按钮）', rowAfter?.ignored === true, String(rowAfter?.ignored));
  const monAfter = await (await fetch(`${API}/admin/monitor`, { headers: H })).json().catch(() => ({}));
  const failedAfter = (monAfter.monitor?.failedRecent || []).map((x) => x.taskId);
  check('★ 忽略后：不在「最近失败」提醒里', !failedAfter.includes(TID), failedAfter.join(','));
  check('任务状态仍为 FAILED（未被改动）', db.loadTask(TID)?.status === 'FAILED', db.loadTask(TID)?.status);

  const res404 = await fetch(`${API}/admin/tasks/t_not_exist_xyz/ignore`, { method: 'POST', headers: H, body: '{}' });
  check('忽略不存在的任务 → 404', res404.status === 404, String(res404.status));

  cleanup();
  const left = !!db.loadTask(TID);
  check('测试任务已清理', !left);
  console.log(`\n任务忽略验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
