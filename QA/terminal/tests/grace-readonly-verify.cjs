#!/usr/bin/env node
/**
 * pickai.work V2.0 · V2-M4-12（宽限只读覆盖补全）回归脚本 —— 可复跑
 *
 * 覆盖（设计说明 §5.4.1 的两处缺口）：
 *   gap 1 · **中台侧宽限只读**：宽限期内中台保留查看（GET 放行），拦截全部 POST / DELETE；
 *           ⚠️ 但 `/admin/agent/*` 必须放行 —— 它是终端下发配置与授权的**恢复链路**，
 *              拦了会导致「续期后无法恢复」（宽限期死锁）
 *   gap 2 · `POST /api/qa/project`（问答型创建项目）补拦截
 *   另验证：宽限期**不锁登录**（与「能登录、能看」口径一致）；锁定态行为不变；复原后恢复可写
 *
 * 用法：node QA/terminal/tests/grace-readonly-verify.cjs [instanceId] [backendPort]
 *      默认 inst-0001 / 4301
 *
 * 前置：终端后端 3200 运行；目标实例在跑。
 * ⚠️ 脚本会**临时改写**实例的授权（kv `terminal:license`）并在结束时**自动复原**为有效状态，
 *    不触碰实例业务数据（宽限期会 403，不会真的写入）。
 */
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const INSTANCE_ID = process.argv[2] || process.env.JAI_TEST_INSTANCE || 'inst-0001';
const PORT = Number(process.argv[3] || 4301);
const BASE = `http://localhost:${PORT}`;
const DAY = 24 * 3600 * 1000;

// 终端侧模块（term.db）
const licApi = require(path.join(TERM_DIR, 'license-api.cjs'));
const keys = require(path.join(TERM_DIR, 'license-keys.cjs'));

// 实例侧模块（必须在设置 JAI_DATA_DIR **之后** require）
const INST_DATA = path.join(TERM_DIR, 'instances', INSTANCE_ID, 'data');
process.env.JAI_DATA_DIR = INST_DATA;
const instLicense = require(path.join(ROOT, 'server', 'license.cjs'));
const idb = require(path.join(ROOT, 'server', 'db.cjs'));
const iauth = require(path.join(ROOT, 'server', 'auth.cjs'));

let pass = 0;
const fails = [];
const ok = (cond, msg) => {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
};

/* ---------- 实例 kv 读写（授权就存在这里） ---------- */
function withDb(fn) {
  const db = new DatabaseSync(path.join(INST_DATA, 'jai-work.db'));
  try { return fn(db); } finally { db.close(); }
}
function instKv(key, val) {
  withDb((db) => db.prepare(
    'INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
  ).run(String(key), String(val)));
}
function instKvGet(key) {
  return withDb((db) => {
    const r = db.prepare('SELECT v FROM kv WHERE k = ?').get(String(key));
    return r ? r.v : null;
  });
}
function instKvDel(key) {
  withDb((db) => db.prepare('DELETE FROM kv WHERE k = ?').run(String(key)));
}

/* ---------- HTTP ---------- */
async function req(method, p, body) {
  const admin = idb.listConsoleAccounts()[0];
  const token = admin ? iauth.createToken(admin) : '';
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const postJson = (p, body) => req('POST', p, body);

/* ---------- 授权状态注入 ---------- */
function injectLicense(offsetDays) {
  const issued = licApi.issue(INSTANCE_ID, {
    expiresAt: new Date(Date.now() + 365 * DAY).toISOString(),
    graceDays: 7,
  });
  const payload = { ...issued.file };
  payload.issuedAt = new Date().toISOString();
  payload.expiresAt = new Date(Date.now() + offsetDays * DAY).toISOString();
  payload.sig = keys.sign(payload);
  instKv('terminal:license', JSON.stringify(payload));
  instKv('license:max_seen_ts', String(Date.now()));
  return payload;
}

(async () => {
  console.log('【准备】目标实例 ' + INSTANCE_ID + '（后端 :' + PORT + '）');
  const bakLicense = instKvGet('terminal:license');
  const bakSeen = instKvGet('license:max_seen_ts');

  try {
    // ---------------------------------------------------------------- ① 宽限期
    console.log('\n【① 宽限期 · 中台只读】');
    injectLicense(-2); // 过期 2 天（宽限 7 天内）
    ok(instLicense.status().state === 'grace', '实例状态 = grace（实测 ' + instLicense.status().state + '）');

    const gList = await req('GET', '/api/admin/console-accounts');
    ok(gList.status === 200, '中台 GET（查看）→ 放行（HTTP ' + gList.status + '）');

    const gCreate = await postJson('/api/admin/console-accounts', {
      username: 'qa_grace_probe', password: 'QaPass12345',
    });
    ok(gCreate.status === 403 && gCreate.json.code === 'LICENSE_GRACE_READONLY',
      '中台 POST（新建账号）→ 403/GRACE_READONLY（实测 ' + gCreate.status + '/' + gCreate.json.code + '）');

    const gDel = await req('DELETE', '/api/admin/knowledge/1');
    ok(gDel.status === 403 && gDel.json.code === 'LICENSE_GRACE_READONLY',
      '中台 DELETE → 403/GRACE_READONLY（实测 ' + gDel.status + '/' + gDel.json.code + '）');

    console.log('\n【② 宽限期 · 恢复链路必须放行】');
    const agentGet = await req('GET', '/api/admin/agent/status');
    ok(agentGet.status === 200, 'GET /api/admin/agent/status → 放行（HTTP ' + agentGet.status + '）');
    const agentSync = await postJson('/api/admin/agent/sync', {});
    ok(agentSync.json.code !== 'LICENSE_GRACE_READONLY',
      'POST /api/admin/agent/sync（Agent 通道）→ **不被宽限拦截**（实测 code=' + (agentSync.json.code || '—') + '）');
    ok(agentSync.json.code !== 'LICENSE_LOCKED', 'Agent 通道同样不被锁定拦截');

    console.log('\n【③ 宽限期 · 用户端补拦 + 不锁登录】');
    // ⚠️ 上一节的 `POST /api/admin/agent/sync` 会**主动拉回终端库里的授权**（有效）→ 覆盖本地 grace。
    //    因此这里重新注入一次，保证本节在 grace 状态下验证。
    injectLicense(-2);
    const qaProj = await postJson('/api/qa/project', { name: 'grace-probe', mode: 'qa' });
    ok(qaProj.status === 403 && qaProj.json.code === 'LICENSE_GRACE_READONLY',
      'POST /api/qa/project → 403/GRACE_READONLY（实测 ' + qaProj.status + '/' + qaProj.json.code
      + ' error=' + (qaProj.json.error || '—') + '）');
    const sess = await postJson('/api/session', {});
    ok(sess.status === 403 && sess.json.code === 'LICENSE_GRACE_READONLY',
      'POST /api/session → 仍被拦（实测 ' + sess.status + '/' + sess.json.code
      + ' error=' + (sess.json.error || '—') + '）');
    const login = await postJson('/api/auth/login', { username: 'admin', password: 'x' });
    ok(login.json.code !== 'LICENSE_LOCKED',
      '宽限期**允许登录**（未被授权锁下，实测 code=' + (login.json.code || '—') + '）');

    // ---------------------------------------------------------------- ④ 锁定态（回归，行为不变）
    console.log('\n【④ 锁定态 · 行为不变】');
    injectLicense(-30); // 过期 30 天（超宽限）
    ok(instLicense.status().state === 'locked', '实例状态 = locked（实测 ' + instLicense.status().state + '）');
    const lockLogin = await postJson('/api/auth/login', { username: 'admin', password: 'x' });
    ok(lockLogin.status === 403 && lockLogin.json.code === 'LICENSE_LOCKED',
      '锁定态登录 → 403/LICENSE_LOCKED（实测 ' + lockLogin.status + '/' + lockLogin.json.code + '）');

    // ---------------------------------------------------------------- ⑤ 复原
    console.log('\n【⑤ 复原】');
    injectLicense(365);
    ok(instLicense.status().state === 'valid', '复原为有效（实测 ' + instLicense.status().state + '）');
    const backCreate = await postJson('/api/admin/console-accounts', {
      username: 'qa_grace_probe2', password: 'QaPass12345',
    });
    ok(backCreate.json.code !== 'LICENSE_GRACE_READONLY',
      '复原后中台可写（实测 code=' + (backCreate.json.code || '—') + '）');
    if (backCreate.status === 200 && backCreate.json.account && backCreate.json.account.id) {
      await req('DELETE', '/api/admin/console-accounts/' + backCreate.json.account.id);
      console.log('  （已清理验证用账号 qa_grace_probe2）');
    }
  } finally {
    if (bakLicense === null) instKvDel('terminal:license'); else instKv('terminal:license', bakLicense);
    if (bakSeen !== null) instKv('license:max_seen_ts', bakSeen);
    console.log('\n【复原】授权已恢复为脚本运行前的状态');
  }

  console.log('');
  if (fails.length) {
    console.log('\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项');
    for (const f of fails) console.log('   - ' + f);
    process.exitCode = 1;
  } else {
    console.log('\u2705 全部通过（' + pass + ' 项）');
  }
})();
