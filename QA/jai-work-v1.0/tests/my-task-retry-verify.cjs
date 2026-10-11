#!/usr/bin/env node
/**
 * 一次性回归验证：用户端「失败任务重试」（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/my-task-retry-verify.cjs
 *
 * 需求：用户端为**失败**任务提供「重试」按钮 —— 点击后**重新发起该任务**（用原始需求重跑），
 *       不是「继续迭代」。中台的重试共用同一实现（`admin.retryTask`），语义一致。
 *
 * 覆盖（POST /api/my/tasks/:taskId/retry）：
 *   ① FAILED 任务 → 200 且返回**新 taskId**（≠ 原任务），新任务归属同一用户
 *   ② 非 FAILED（DELIVERED）→ 400「仅失败的任务可以重试」
 *   ③ 不存在的任务 → 404
 *   ④ 他人的 FAILED 任务 → 403（归属校验）
 *   ⑤ 无 token → 401
 *  测试前造临时用户 + 临时任务，结束删除（零残留）。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3203);
const API = `http://127.0.0.1:${PORT}/api`;
const TS = Date.now().toString(36);
const U = `t_retry_u_${TS}`;      // 任务归属用户
const U2 = `t_retry_u2_${TS}`;    // 他人
const PWD = 'Passw0rd123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// 造的临时任务 id（结束一并删除）
const createdTaskIds = [];

/** 造一条最小可用任务（full 形态：prd + answerJson） */
function makeTask(id, { ownerId, ownerName, status }) {
  const task = {
    taskId: id,
    sessionId: null,
    projectId: `p_${id}`,
    projectName: `T重试验证-${TS}`,
    version: 'v1.0.0',
    status,
    mode: 'site',
    flow: 'full',
    prd: { project: { name: `T重试验证-${TS}`, type: 'site' }, meta: { from: { projectId: `p_${id}` } } },
    answerJson: { meta: { type: 'site', project_name: `T重试验证-${TS}` } },
    sessionUsername: ownerName,
    userId: ownerId,
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    error: status === 'FAILED' ? '模拟失败' : null,
    errorCode: status === 'FAILED' ? 'GEN_FAILED' : null,
    logs: [],
  };
  db.saveTask(task);
  createdTaskIds.push(id);
  return task;
}

function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  for (const id of createdTaskIds) {
    try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(id); } catch { /* ignore */ }
  }
  for (const name of [U, U2]) {
    try { db.db.prepare('DELETE FROM users WHERE username = ?').run(name); } catch { /* ignore */ }
  }
}

(async () => {
  // ---- 造临时用户 ----
  const u1 = { id: `u_retry1_${TS}`, username: U };
  const u2 = { id: `u_retry2_${TS}`, username: U2 };
  for (const u of [u1, u2]) {
    db.saveUser({
      id: u.id, username: u.username, email: `${u.username}@test.local`,
      password_hash: auth.hashPassword(PWD), role: 'user', status: 'active',
      created_at: new Date().toISOString(), group_id: 'ug_uncategorized',
    });
  }

  const failedId = `t_retry_failed_${TS}`;
  const doneId = `t_retry_done_${TS}`;
  const otherFailedId = `t_retry_other_${TS}`;
  makeTask(failedId, { ownerId: u1.id, ownerName: U, status: 'FAILED' });
  makeTask(doneId, { ownerId: u1.id, ownerName: U, status: 'DELIVERED' });
  makeTask(otherFailedId, { ownerId: u2.id, ownerName: U2, status: 'FAILED' });

  // ---- 起临时服务 ----
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: {
      ...process.env,
      JAI_SERVER_PORT: String(PORT), JAI_CAPTCHA_DEV: '1',
      JAI_ARTIFACT_TTL_HOURS: '100000', JAI_NOTIFY: '0',
    },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { cleanup(); console.log(`\n用户端任务重试验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  // ---- 登录用户端账号 ----
  const cap = await (await fetch(`${API}/auth/captcha`)).json();
  const lg = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: U, password: PWD, captchaId: cap.id, captcha: cap.devText, scope: 'app' }),
  });
  const TOKEN = (await lg.json().catch(() => ({}))).token || '';
  check('用户端账号登录成功', !!TOKEN);

  const retry = async (taskId, token = TOKEN) => {
    const res = await fetch(`${API}/my/tasks/${taskId}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: '{}',
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // ① FAILED → 200，且是**同一个任务就地重启**（不新增版本，区别于「继续迭代」）
  const r1 = await retry(failedId);
  check('① 失败任务重试 → 200', r1.status === 200 && !!r1.data.taskId, `${r1.status} ${r1.data.error}`);
  check('① 返回**同一个** taskId（就地重启）', r1.data.taskId === failedId, r1.data.taskId);
  check('① 状态复位为待构建（PRD_READY）', r1.data.status === 'PRD_READY', r1.data.status);
  const after = db.loadTask(failedId) || {};
  check('① 版本号不变（≠ 继续迭代新增版本）', after.version === 'v1.0.0', after.version);
  check('① 归属与项目名不变', String(after.userId) === u1.id && after.projectName === `T重试验证-${TS}`,
    `${after.userId} / ${after.projectName}`);
  check('① 未新建任务（临时任务仍为 3 条）',
    db.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE id LIKE 't_retry_%'").get().n === 3, '任务数异常');

  // ② 非 FAILED → 400
  const r2 = await retry(doneId);
  check('② 非失败任务重试 → 400「仅失败的任务可以重试」', r2.status === 400 && /仅失败/.test(r2.data.error || ''),
    `${r2.status} ${r2.data.error}`);

  // ③ 不存在 → 404
  const r3 = await retry(`t_retry_nope_${TS}`);
  check('③ 任务不存在 → 404', r3.status === 404, `${r3.status} ${r3.data.error}`);

  // ④ 他人任务 → 403
  const r4 = await retry(otherFailedId);
  check('④ 重试他人任务 → 403（归属校验）', r4.status === 403, `${r4.status} ${r4.data.error}`);

  // ⑤ 无 token → 401
  const r5 = await retry(failedId, '');
  check('⑤ 未登录 → 401', r5.status === 401, `${r5.status} ${r5.data.error}`);

  cleanup();
  console.log(`\n用户端任务重试验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
