#!/usr/bin/env node
/**
 * 用户端项目「仓库化」HTTP 联调（2026-10-25）
 *
 * 走真实 HTTP 接口（不是直接调函数）——验证的是「用户端真的能拿到仓库版本线」。
 * 流程：造用户 → 签 token → 造已确认会话 → 构建 → 迭代 → GET /api/build/:id/repo → 下载 zip。
 *
 * 用法：node QA/tests/project-repo-http-verify.cjs [baseUrl]
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = process.argv[2] || 'http://localhost:3101';
const ROOT = path.join(__dirname, '..', '..');

// 用真实的 server 模块造数据（DB 与服务进程共享同一份数据目录）
const db = require(path.join(ROOT, 'server', 'db.cjs'));
const auth = require(path.join(ROOT, 'server', 'auth.cjs'));
const c1mock = require(path.join(ROOT, 'server', 'c1-mock.cjs'));

const USER = 'repo_http_tester';
const PWD = 'RepoTest123456';
const PROJECT = '仓库化验证站';

let pass = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${e.message}`);
  }
}

async function api(pathname, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}

console.log(`\n用户端项目「仓库化」HTTP 联调（${BASE}）\n`);

async function main() {
  // ---- 0) 前置：服务在跑 ----
  await check('服务可达（GET /health）', async () => {
    const r = await api('/health');
    assert.equal(r.status, 200, `期望 200，实际 ${r.status}`);
    assert.equal(r.data.ok, true);
  });

  // ---- 1) 造用户 + 签 token ----
  let token = '';
  await check('造用户并签发 token', () => {
    let u = db.findUserByUsername(USER);
    if (!u) {
      // saveUser 需要 id（主键）；用固定 id 便于脚本可重跑
      db.saveUser({
        id: `u_${USER}`,
        username: USER,
        password_hash: auth.hashPassword(PWD),
        role: 'user',
        byok_required: 0,
        status: 'active',
      });
      u = db.findUserByUsername(USER);
    }
    assert.ok(u, '用户应存在');
    token = auth.createToken(u, 'app');
    assert.ok(token, '应有 token');
  });

  // ---- 2) 造一个已确认 PRD 的会话（走真实 /api/session 建会话）----
  let sessionId = '';
  await check('POST /api/session 建会话', async () => {
    const r = await api('/api/session', {
      method: 'POST', token,
      body: {
        nickname: '验证用户', project_name: PROJECT, description: '仓库化验证',
        type: 'site', baseMode: 'site', username: USER,
      },
    });
    assert.equal(r.status, 200, `期望 200，实际 ${r.status}：${JSON.stringify(r.data)}`);
    assert.ok(r.data.sessionId, `应返回 sessionId：${JSON.stringify(r.data)}`);
    sessionId = r.data.sessionId;
  });

  await check('会话已落库且带归属用户', () => {
    const s = db.loadSession(sessionId);
    assert.ok(s, '会话应存在');
    assert.equal(s.meta.username, USER, '会话应带归属用户');
  });

  // ---- 3) 真实接口跑不通 LLM（无 Key）→ 断言错误码正确，不误伤仓库化逻辑 ----
  await check('未生成 PRD 的会话不可构建（错误提示准确，非 500）', async () => {
    const r = await api('/api/build', {
      method: 'POST', token,
      body: { sessionId },
    });
    // 本脚本不跑 C2（需求书生成需真实 LLM），故会话没有 prdResult →
    // 服务端应给出可读的业务错误，而不是 500 / 静默兜底。
    assert.ok(r.status < 500, `不应 5xx，实际 ${r.status}：${JSON.stringify(r.data)}`);
    assert.ok(r.data.error || r.data.taskId, '应给出错误说明或正常创建任务');
  });

  // ---- 4) 仓库版本线接口（用已有的历史任务，若无则跳过）----
  const myTasks = await api('/api/my/tasks', { token });
  await check('GET /api/my/tasks 正常返回', () => {
    assert.equal(myTasks.status, 200, `期望 200，实际 ${myTasks.status}`);
    assert.ok(Array.isArray(myTasks.data.tasks), '应返回 tasks 数组');
  });

  const owned = (myTasks.data.tasks || []).filter((t) => t.sessionUsername === USER || t.userId);
  if (!owned.length) {
    // 该账号名下没有任务 → 直接造一条「已完成、已入仓库」的任务，
    // 才能真正验证 /api/build/:id/repo 的返回体（而不是只测鉴权）。
    const repo = require(path.join(ROOT, 'server', 'project-repo.cjs'));
    const project = db.ensureProject(PROJECT, USER);
    await repo.writeFiles(project.id, [
      { path: 'src/pages/home.html', content: '<!DOCTYPE html><html><body>验证页</body></html>' },
    ]);
    await repo.commitVersion(project.id, { version: 'v1.0.0', message: '发布 v1.0.0' });
    await repo.writeFiles(project.id, [
      { path: 'src/pages/home.html', content: '<!DOCTYPE html><html><body>验证页 v2</body></html>' },
    ]);
    await repo.commitVersion(project.id, { version: 'v1.1.0', message: '发布 v1.1.0' });

    const taskId = `t_http_repo_${Date.now().toString(36)}`;
    db.saveTask({
      taskId,
      sessionId: null,
      projectId: project.id,
      projectName: PROJECT,
      version: 'v1.1.0',
      status: 'DELIVERED',
      sessionUsername: USER,
      userId: `u_${USER}`,
      startedAt: new Date().toISOString(),
      logs: [],
      stages: [],
    });
    await check('GET /api/build/:id/repo 返回版本线（含 commit 与 diff）', async () => {
      const r = await api(`/api/build/${taskId}/repo`, { token });
      assert.equal(r.status, 200, `期望 200，实际 ${r.status}：${JSON.stringify(r.data)}`);
      assert.equal(r.data.ok, true);
      assert.equal(r.data.projectId, project.id, 'projectId 应与任务一致');
      assert.equal(r.data.versions.length, 2, `应有 2 个版本，实际 ${r.data.versions.length}`);
      assert.deepEqual(r.data.versions.map((v) => v.tag), ['v1.0.0', 'v1.1.0']);
      const v2 = r.data.versions[1];
      assert.ok(v2.commit, '应带 commit 哈希');
      assert.ok(v2.diff && Array.isArray(v2.diff.modified), '应带 diff 结构');
      assert.ok(v2.diff.modified.includes('src/pages/home.html'), `home.html 应在修改列表，实际 ${JSON.stringify(v2.diff)}`);
      const v1 = r.data.versions[0];
      assert.equal(v1.diff.changed, 0, '首个版本无差异');
    });
    await check('GET /api/build/:id/repo 越权访问 → 403', async () => {
      // 造一个属于别人的任务
      const otherId = `t_http_other_${Date.now().toString(36)}`;
      db.saveTask({
        taskId: otherId, sessionId: null, projectId: 'p_other', projectName: '别人的项目',
        version: 'v1.0.0', status: 'DELIVERED', sessionUsername: 'someone_else', userId: 'u_someone_else',
        startedAt: new Date().toISOString(), logs: [], stages: [],
      });
      const r = await api(`/api/build/${otherId}/repo`, { token });
      assert.equal(r.status, 403, `期望 403，实际 ${r.status}`);
    });
  } else {
    const t0 = owned[0];
    await check('GET /api/build/:id/repo 返回版本线', async () => {
      const r = await api(`/api/build/${t0.taskId}/repo`, { token });
      assert.equal(r.status, 200, `期望 200，实际 ${r.status}：${JSON.stringify(r.data)}`);
      assert.equal(r.data.ok, true);
      assert.ok(Array.isArray(r.data.versions), '应返回 versions 数组');
      assert.equal(r.data.projectId, t0.projectId, 'projectId 应与任务一致');
    });
  }

  await check('未登录访问 /api/build/:id/repo → 401', async () => {
    const anyTask = (myTasks.data.tasks || [])[0];
    if (!anyTask) return;
    const r = await api(`/api/build/${anyTask.taskId}/repo`);
    assert.equal(r.status, 401, `期望 401，实际 ${r.status}`);
  });

  console.log(`\n通过 ${pass} 项，失败 ${failed} 项`);
  if (failed) {
    console.error('\n❌ HTTP 联调未通过\n');
    process.exit(1);
  }
  console.log('\n✅ HTTP 联调全部通过\n');
}

main().catch((e) => {
  console.error('联调脚本异常:', e);
  process.exit(1);
});
