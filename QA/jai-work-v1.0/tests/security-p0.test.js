/**
 * JAI-work · 安全 P0 回归（2026-10-01）
 * 覆盖安全审计报告的三条最高危整改项：
 *   C-1  主线接口无鉴权 + 会话归属可伪造 → 盗用他人 BYOK Key
 *   C-2  构建任务接口无鉴权 → 泄露演示账号口令 + IDOR 停止/验收
 *   H-1  X-Forwarded-For 可伪造 → 全部限流可绕过
 *
 * 运行：node QA/jai-work-v1.0/tests/security-p0.test.js（自包含，server.listen(0) 随机端口）
 * 说明：测试自建 2 个临时用户 + 1 个临时会话 + 2 个临时任务，跑完自行清理。
 *       限流计数为进程内存，本文件独立进程运行，不影响其他测试。
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const SRV = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const db = require(path.join(SRV, 'db.cjs'));
const auth = require(path.join(SRV, 'auth.cjs'));
const rl = require(path.join(SRV, 'rate-limit.cjs'));
const { server } = require(path.join(SRV, 'index.cjs'));

const TS = Date.now().toString(36);
let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    pass++;
  } catch (e) {
    console.log(`  ❌ ${name}\n     ${e.message}`);
    fail++;
  }
}

function httpReq(method, port, p, { body, token, headers } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: `/api${p}`,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers || {}),
      },
    }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(buf); } catch { /* 非 JSON 响应 */ }
        resolve({ status: res.statusCode, data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  console.log(`— 安全 P0 回归（端口 ${port}）—\n`);

  // ---- 造两个互相独立的测试用户（A = 受害者，B = 攻击者）----
  const mkUser = (tag) => {
    const id = `u_sec_${TS}_${tag}`;
    db.saveUser({
      id, username: `sec_${TS}_${tag}`, email: `sec_${TS}_${tag}@sec.test`,
      password_hash: 'x', nickname: tag, role: 'user', status: 'active',
      created_at: new Date().toISOString(),
    });
    return db.findUserById(id);
  };
  const A = mkUser('a');
  const B = mkUser('b');
  const tokA = auth.createToken(A);
  const tokB = auth.createToken(B);

  const createdTasks = [];
  let sessA = null;

  // ================= C-1 =================
  console.log('== C-1 主线接口鉴权 + 会话归属 ==');

  await check('未登录 POST /api/session → 401', async () => {
    const r = await httpReq('POST', port, '/session', { body: { meta: { type: 'site' } } });
    assert.strictEqual(r.status, 401, JSON.stringify(r.data));
  });
  await check('未登录 POST /api/chat → 401', async () => {
    const r = await httpReq('POST', port, '/chat', { body: { sessionId: 's_x', answer: {} } });
    assert.strictEqual(r.status, 401, JSON.stringify(r.data));
  });
  await check('未登录 POST /api/prd → 401', async () => {
    const r = await httpReq('POST', port, '/prd', { body: { sessionId: 's_x' } });
    assert.strictEqual(r.status, 401, JSON.stringify(r.data));
  });
  await check('未登录 POST /api/build → 401', async () => {
    const r = await httpReq('POST', port, '/build', { body: { sessionId: 's_x' } });
    assert.strictEqual(r.status, 401, JSON.stringify(r.data));
  });
  await check('未登录 GET /api/build/:id → 401（原为无鉴权直出）', async () => {
    const r = await httpReq('GET', port, '/build/t_whatever');
    assert.strictEqual(r.status, 401, JSON.stringify(r.data));
  });

  await check('A 建会话时伪造 meta.username=B → 归属仍被服务端改写为 A', async () => {
    const r = await httpReq('POST', port, '/session', {
      token: tokA,
      body: { meta: { type: 'site', project_name: '安全测试项目', username: B.username } },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    sessA = r.data.sessionId;
    assert.ok(sessA, '应返回 sessionId');
    const s = db.loadSession(sessA);
    assert.strictEqual(String(s.meta.userId), String(A.id), '归属 userId 必须是 A（服务端从 token 写入）');
    assert.strictEqual(s.meta.username, A.username, 'username 必须被服务端覆盖为 A，忽略客户端传入值');
  });

  await check('A 可操作自己的会话（非 401/403）', async () => {
    const r = await httpReq('POST', port, '/chat', { token: tokA, body: { sessionId: sessA, answer: {} } });
    assert.ok(r.status !== 401 && r.status !== 403, `A 应可操作自己的会话，实际 ${r.status}`);
  });
  await check('B 操作 A 的会话 /api/chat → 403', async () => {
    const r = await httpReq('POST', port, '/chat', { token: tokB, body: { sessionId: sessA, answer: {} } });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('B 对 A 的会话 /api/prd → 403', async () => {
    const r = await httpReq('POST', port, '/prd', { token: tokB, body: { sessionId: sessA } });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('B 对 A 的会话 /api/build → 403', async () => {
    const r = await httpReq('POST', port, '/build', { token: tokB, body: { sessionId: sessA } });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('B 用 A 的会话 /api/chat/undo → 403', async () => {
    const r = await httpReq('POST', port, '/chat/undo', { token: tokB, body: { sessionId: sessA } });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });

  // ================= C-2 =================
  console.log('\n== C-2 构建任务接口鉴权 + 归属 + 裁剪 ==');

  const mkTask = (suffix, over) => {
    const taskId = `t_sec${TS}${suffix}`;
    db.saveTask({
      taskId,
      sessionId: sessA,
      userId: String(A.id),
      sessionUsername: A.username,
      projectName: '安全测试项目',
      status: 'READY_FOR_REVIEW',
      stages: [], currentStage: 0, logs: [],
      packagePath: '/opt/jai-work/server/data/packages/sec_test.zip',
      packageName: '安全测试项目 v1.0.0.zip',
      credentials: { username: 'admin', password: 'Ab3xY9zq' },
      startedAt: new Date().toISOString(),
      ...(over || {}),
    });
    createdTasks.push(taskId);
    return taskId;
  };
  const tOwner = mkTask('own');
  const tStop = mkTask('stp');

  await check('B 查 A 的任务 → 403', async () => {
    const r = await httpReq('GET', port, `/build/${tOwner}`, { token: tokB });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('A 查自己的任务 → 200，且对外不含 packagePath（绝对路径不外泄）', async () => {
    const r = await httpReq('GET', port, `/build/${tOwner}`, { token: tokA });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.task.packagePath, undefined, 'packagePath 不应对外返回');
    assert.strictEqual(r.data.task.packageName, '安全测试项目 v1.0.0.zip', '应保留文件名供前端展示');
    assert.ok(r.data.task.credentials, '任务所有者应能看到演示账号');
  });
  await check('B 停止 A 的任务 → 403（拒绝服务被阻断）', async () => {
    const r = await httpReq('POST', port, `/build/${tStop}/stop`, { token: tokB });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('B 验收 A 的任务 → 403（伪造验收被阻断）', async () => {
    const r = await httpReq('POST', port, `/build/${tOwner}/accept`, { token: tokB });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('A 验收自己的任务 → 200', async () => {
    const r = await httpReq('POST', port, `/build/${tOwner}/accept`, { token: tokA });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  });
  await check('B 按会话查任务 /api/build/session/:id → 403', async () => {
    const r = await httpReq('GET', port, `/build/session/${sessA}`, { token: tokB });
    assert.strictEqual(r.status, 403, JSON.stringify(r.data));
  });
  await check('新任务 taskId 随机位提升（≥ 12 位十六进制，抗枚举）', async () => {
    const buildMod = require(path.join(SRV, 'build-orchestrator.cjs'));
    const prd = { project: { name: 'X' }, meta: {} };
    const r = await buildMod.startBuild({ prd, answerJson: { meta: { type: 'site' } }, sessionUsername: A.username, sessionUserId: String(A.id) });
    assert.strictEqual(r.ok, true, r.error);
    createdTasks.push(r.taskId);
    const rand = String(r.taskId).slice(-12);
    assert.ok(/^[0-9a-f]{12}$/.test(rand), `末尾随机段应为 12 位 hex，实际 "${rand}"（taskId=${r.taskId}）`);
  });

  // ================= H-1 =================
  console.log('\n== H-1 限流 IP 取信 ==');

  await check('默认（未开 JAI_TRUST_PROXY）忽略 XFF，用 socket 地址', () => {
    delete process.env.JAI_TRUST_PROXY;
    const ip = rl.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '9.9.9.9' } });
    assert.strictEqual(ip, '9.9.9.9');
  });
  await check('信任代理时取 XFF 最后一段（而非攻击者可控的最左段）', () => {
    process.env.JAI_TRUST_PROXY = '1';
    try {
      const ip = rl.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '9.9.9.9' } });
      assert.strictEqual(ip, '5.6.7.8');
    } finally {
      delete process.env.JAI_TRUST_PROXY;
    }
  });
  await check('换 XFF 不改变限流键（伪造绕过失效）', () => {
    const a = rl.clientIp({ headers: { 'x-forwarded-for': '1.1.1.1' }, socket: { remoteAddress: '9.9.9.9' } });
    const b = rl.clientIp({ headers: { 'x-forwarded-for': '2.2.2.2' }, socket: { remoteAddress: '9.9.9.9' } });
    assert.strictEqual(a, b);
  });
  await check('端到端：带伪造 XFF 连续登录失败，第 11 次仍 429（限流未被绕过）', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const r = await httpReq('POST', port, '/auth/login', {
        headers: { 'X-Forwarded-For': `1.2.3.${i}` },
        body: { username: `no_such_${TS}`, password: 'wrong' },
      });
      last = r.status;
    }
    assert.strictEqual(last, 429, `第 11 次应为 429，实际 ${last}`);
  });

  // ---- 清理 ----
  try {
    for (const id of createdTasks) db.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (sessA) db.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessA);
    db.db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(A.id, B.id);
  } catch (e) {
    console.log(`  ⚠️ 清理告警：${e.message}`);
  }

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed`);
  server.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n❌ 测试异常：', e);
  process.exit(1);
});
