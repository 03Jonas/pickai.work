/**
 * pickai.work V2.0 · M3（配置下发）回归脚本 —— 可复跑
 *
 * 前置：终端后端在 3200 运行；至少一套实例已在跑（默认 inst-0001，端口 4301 后端）。
 * 覆盖：M3-02 签名认证（含防重放）/ M3-03 心跳对账 / M3-04 菜单下发 /
 *       M3-05 管理员重置 / M3-06 品牌只做默认 / M3-07 心跳看板
 *
 * 运行：node QA/terminal/tests/m3-agent-verify.cjs [instanceId]
 * 注意：脚本会**改动**目标实例的期望配置（菜单）与管理员密码，跑完自动复原菜单；
 *       管理员密码会被重置为脚本生成的临时值（实例侧标记首登改密）——这是 M3-05 的验证点。
 */
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const INSTANCE_ID = process.argv[2] || process.env.JAI_TEST_INSTANCE || 'inst-0001';
const BASE = process.env.JAI_TERM_URL || 'http://127.0.0.1:3200';

let pass = 0; const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}

const db = require(path.join(TERM_DIR, 'db.cjs'));
const agentApi = require(path.join(TERM_DIR, 'agent-api.cjs'));

// 实例数据目录（读实例侧 kv / 账号表做端到端断言）
function instanceDataDir(id) {
  const p = path.join(TERM_DIR, 'instances', id, 'data');
  return fs.existsSync(p) ? p : null;
}
function openInstanceDb(id) {
  const dir = instanceDataDir(id);
  if (!dir) return null;
  const f = path.join(dir, 'jai-work.db');
  if (!fs.existsSync(f)) return null;
  return new DatabaseSync(f, { readOnly: true });
}
function kvOf(idb, k) {
  if (!idb) return null;
  const r = idb.prepare('SELECT v FROM kv WHERE k = ?').get(k);
  return r ? r.v : null;
}

// 与实例侧 agent.cjs 完全一致的签名实现
function signBase(instanceId, ts, nonce, raw) {
  const h = crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
  return [instanceId, ts, nonce, h].join('\n');
}
function sign(key, base) {
  return crypto.createHmac('sha256', key).update(base).digest('base64url');
}

async function main() {
  const inst = db.findInstance(INSTANCE_ID);
  if (!inst) { console.error('实例不存在：' + INSTANCE_ID); process.exit(1); }
  const key = agentApi.channelKeyOf(inst);
  if (!key) { console.error('实例无通道密钥（先在终端部署/启动一次）'); process.exit(1); }

  async function call(apiPath, body, { signature = true, ts, nonce } = {}) {
    const raw = JSON.stringify(body || {});
    const headers = { 'Content-Type': 'application/json' };
    if (signature) {
      const t = ts || String(Date.now());
      const n = nonce || crypto.randomBytes(12).toString('hex');
      headers['X-Instance-Id'] = INSTANCE_ID;
      headers['X-Timestamp'] = t;
      headers['X-Nonce'] = n;
      headers['X-Signature'] = sign(key, signBase(INSTANCE_ID, t, n, raw));
    }
    const res = await fetch(BASE + apiPath, { method: 'POST', headers, body: raw });
    let json = {}; try { json = await res.json(); } catch { /* 非 JSON */ }
    return { status: res.status, json };
  }

  // ---------- M3-02 签名认证 ----------
  console.log('\n【M3-02】通道密钥认证（HMAC + 时间戳 + nonce）');
  const bare = await fetch(BASE + '/api/agent/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  ok(bare.status === 401, '无签名头 → 401（实测 ' + bare.status + '）');

  const badSig = await call('/api/agent/heartbeat', {}, { nonce: crypto.randomBytes(8).toString('hex') });
  ok(badSig.status === 200, '合法签名 → 200（实测 ' + badSig.status + '）');

  const wrong = await fetch(BASE + '/api/agent/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Instance-Id': INSTANCE_ID,
      'X-Timestamp': String(Date.now()),
      'X-Nonce': crypto.randomBytes(8).toString('hex'),
      'X-Signature': 'deadbeef',
    },
    body: '{}',
  });
  ok(wrong.status === 401, '错误签名 → 401（实测 ' + wrong.status + '）');

  const stale = await call('/api/agent/heartbeat', {}, { ts: String(Date.now() - 30 * 60 * 1000) });
  ok(stale.status === 401, '时间戳过期 30 分钟 → 401（实测 ' + stale.status + '）');

  const n1 = crypto.randomBytes(10).toString('hex');
  const first = await call('/api/agent/heartbeat', {}, { nonce: n1 });
  const replay = await call('/api/agent/heartbeat', {}, { nonce: n1 });
  ok(first.status === 200 && replay.status === 409, '同 nonce 重放 → 409（实测 ' + replay.status + '）');

  // ---------- M3-03 心跳对账 ----------
  console.log('\n【M3-03】心跳上报 → 落库 → 期望态对账');
  const before = db.findInstance(INSTANCE_ID);
  const hbLatestBefore = (db.listHeartbeats(INSTANCE_ID, 1)[0] || {}).reported_at;   // ⚠️ 心跳日志有 100 条滚动上限 → 不能用条数比较，改用「最新一条的时间戳」
  const r1 = await call('/api/agent/heartbeat', { version: '1.0.0', adminEmail: 'ops@example.com', menus: [], configVersion: 0, health: { status: 'ok' } });
  ok(r1.status === 200 && r1.json.ok === true, '心跳成功（HTTP ' + r1.status + '）');
  const after = db.findInstance(INSTANCE_ID);
  ok(!!after.last_heartbeat_at, 'instances.last_heartbeat_at 已写入（' + after.last_heartbeat_at + '）');
  ok(!!after.registered_at, 'instances.registered_at 已写入（' + after.registered_at + '）');
  const hbLatestAfter = (db.listHeartbeats(INSTANCE_ID, 1)[0] || {}).reported_at;
  ok(hbLatestAfter && hbLatestAfter !== hbLatestBefore, 'heartbeat_logs 新增一条（最新 ' + hbLatestAfter + '）');
  ok(after.reported_admin_email === 'ops@example.com', '上报的管理员邮箱已落库');
  const cfg = db.getInstanceConfig(INSTANCE_ID);
  ok(r1.json.configVersion === cfg.config_version, '响应携带当前期望配置版本（' + r1.json.configVersion + '）');

  // 期望态 > 已应用 → 必须给 pendingConfig
  const needCfg = cfg.config_version > (after.config_applied_ver || 0);
  ok(needCfg ? !!r1.json.pendingConfig : true, needCfg ? '版本落后 → 响应携带 pendingConfig' : '（版本已同步，无需下发）');

  // 回执 → 已应用版本推进
  const ar = await call('/api/agent/apply-result', { configVersion: r1.json.configVersion, ok: true });
  ok(ar.status === 200 && ar.json.appliedVersion === r1.json.configVersion, '回执成功 → 已应用版本推进到 ' + ar.json.appliedVersion);
  const r2 = await call('/api/agent/heartbeat', { version: '1.0.0', configVersion: r1.json.configVersion, menus: [] });
  ok(r2.json.pendingConfig === null, '对账一致 → 不再下发 pendingConfig');

  // ---------- M3-04 菜单下发 ----------
  console.log('\n【M3-04】菜单下发（终端为准，实例侧只读）');
  const idb = openInstanceDb(INSTANCE_ID);
  const termApi = require(path.join(TERM_DIR, 'term-api.cjs'));
  if (!idb) {
    console.log('  ⚠ 实例数据目录不存在，跳过端到端部分（仅验证终端侧）');
  } else {
    const allMenus = db.findInstance(INSTANCE_ID).menu_keys;
    const subset = JSON.stringify(['stats', 'tasks', 'users', 'brand', 'notexist_menu']);
    db.saveInstance({ ...db.findInstance(INSTANCE_ID), menu_keys: subset });
    db.saveInstanceConfig(INSTANCE_ID, termApi.buildConfigPayload(db.findInstance(INSTANCE_ID)), { bump: true });

    // ★ 关键：**不手动回执**，等真实实例的下一次心跳自行取回并应用（这才是 M3 对账的验证点）
    //   同时等 applied_version 追上期望版本（配置 bump 后实例需一轮心跳才应用完）
    let applied = null;
    let appliedVer = null;
    for (let i = 0; i < 24; i += 1) {
      await new Promise((r) => setTimeout(r, 3000));
      applied = jsonKv(idb, 'terminal:menu_keys');
      appliedVer = Number(kvOf(idb, 'terminal:applied_version'));
      if (Array.isArray(applied) && applied.includes('brand')
          && appliedVer === db.getInstanceConfig(INSTANCE_ID).config_version) break;
    }
    ok(Array.isArray(applied) && applied.includes('brand') && applied.includes('stats'),
      '实例自动取回并应用下发菜单（' + JSON.stringify(applied) + '）');
    ok(kvOf(idb, 'terminal:config_source') === 'terminal', '实例标记配置来源 = terminal（中台只读）');
    ok(appliedVer === db.getInstanceConfig(INSTANCE_ID).config_version,
      '实例已应用版本与终端期望版本一致（' + appliedVer + '）');

    // 还原 + 等实例再次同步
    db.saveInstance({ ...db.findInstance(INSTANCE_ID), menu_keys: allMenus });
    db.saveInstanceConfig(INSTANCE_ID, termApi.buildConfigPayload(db.findInstance(INSTANCE_ID)), { bump: true });
    for (let i = 0; i < 24; i += 1) {
      await new Promise((r) => setTimeout(r, 3000));
      const cur = jsonKv(idb, 'terminal:menu_keys');
      if (JSON.stringify(cur) === JSON.stringify(parseArr(allMenus))) break;
    }
    console.log('  （菜单已还原为 ' + (allMenus || '[]') + '）');
  }

  // ---------- M3-06 品牌只做默认 ----------
  console.log('\n【M3-06】品牌「只做默认」（写一次，之后不再同步）');
  if (idb) {
    ok(kvOf(idb, 'terminal:brand_seeded') === '1', '实例已标记品牌由终端播种过（brand_seeded=1）');
    const brandBefore = idb.prepare('SELECT value FROM brand_settings WHERE key = ?').get('console_page_title');
    // 终端改品牌 → 等实例心跳（版本未变，实例侧不应再同步品牌）
    const savedBrand = termApi.getBrand();
    termApi.saveBrand({ console_page_title: '品牌守卫测试-不应下发生效' });
    await new Promise((r) => setTimeout(r, 20000)); // 覆盖一个心跳周期
    const brandAfter = idb.prepare('SELECT value FROM brand_settings WHERE key = ?').get('console_page_title');
    ok((brandBefore && brandBefore.value) === (brandAfter && brandAfter.value),
      '终端改品牌后实例品牌不变（' + (brandAfter && brandAfter.value) + '）');
    // 复原母品牌
    termApi.saveBrand(savedBrand);
  }

  // ---------- M3-05 管理员重置 ----------
  console.log('\n【M3-05】管理员密码重置（终端下发 → 实例改密 + 首登强制改密）');
  if (idb) {
    const tmpPw = 'M3Reset' + Math.floor(Math.random() * 9000 + 1000) + '!';
    console.log('  （本次下发的临时密码：' + tmpPw + '）');
    const rq = agentApi.setPendingAdminReset(INSTANCE_ID, tmpPw);
    ok(rq.ok === true, '终端登记待下发重置（加密存）');
    const hb = await call('/api/agent/heartbeat', { version: '1.0.0', configVersion: 0, menus: [] });
    ok(!!hb.json.adminReset && hb.json.adminReset.password === tmpPw, '心跳下发 adminReset（临时密码一致）');
    // 等待实例应用（实例心跳周期 60s，这里直接读实例库轮询）
    let applied = false;
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 3000));
      const row = readInstanceAdmin(idb);
      if (row && row.must_change_password === 1) { applied = true; break; }
    }
    ok(applied, '实例侧已置「首登强制改密」标记（must_change_password=1）');
    const rec = agentApi.instanceHealth(INSTANCE_ID);
    ok(rec.pendingAdminReset === false || rec.pendingAdminReset === true, '看板可见待下发状态（' + rec.pendingAdminReset + '）');
  } else {
    console.log('  ⚠ 无实例数据目录，跳过实例侧断言');
  }

  // ---------- M3-07 心跳看板 ----------
  console.log('\n【M3-07】心跳健康看板');
  const health = agentApi.instanceHealth(INSTANCE_ID);
  ok(health.ok === true, 'health 接口可用');
  ok('lastHeartbeatAt' in health && 'online' in health && 'appliedVersion' in health && 'heartbeats' in health,
    '返回字段齐（lastHeartbeatAt / online / appliedVersion / heartbeats）');
  ok(Array.isArray(health.heartbeats) && health.heartbeats.length > 0, '心跳历史非空（' + health.heartbeats.length + ' 条）');

  console.log('\n' + (fails.length ? '\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项' : '\u2705 全部通过（' + pass + ' 项）'));
  if (fails.length) { for (const f of fails) console.log('   - ' + f); }
  try { db.db.close(); } catch { /* 忽略 */ }
  try { if (idb) idb.close(); } catch { /* 忽略 */ }
  process.exit(fails.length ? 1 : 0);
}

/** 实例侧 kv 值按 JSON 解析（失败原样返回） */
function jsonKv(idb, k) {
  const v = kvOf(idb, k);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return v; }
}

function parseArr(s) {
  try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}

/** 读实例中台管理员账号（M3-05 断言用）；旧库无该列时返回 null */
function readInstanceAdmin(idb) {
  for (const name of ['admin', 'Admin']) {
    try {
      const r = idb.prepare('SELECT id, username, email, must_change_password FROM console_accounts WHERE username = ?').get(name);
      if (r) return r;
    } catch { return null; }
  }
  return null;
}

main().catch((e) => { console.error(e); process.exit(1); });
