/**
 * JAI-work V2.0 · 终端管理平台 · 实例 Agent 接入层（M3 · 配置下发）
 *
 * 实例侧 `server/agent.cjs` **出站**访问本模块（设计说明 §6.2：无需实例开入站端口、不穿 NAT）。
 * 三个接口（**免登录**，用通道密钥自认证）：
 *   POST /api/agent/register      首次注册：instanceId + 通道密钥明文 → 身份确认
 *   POST /api/agent/heartbeat     心跳：上报实际态 → 响应携带 pendingConfig（期望态有差异时）
 *   POST /api/agent/apply-result  回执：期望态应用结果（成功 → 标记已应用版本 / 清掉待下发）
 *
 * 认证口径（M3-02）：
 *   · 通道密钥：每实例一把（32 字节 hex），终端只存 **AES-256-GCM 密文**（secret-box.cjs）；
 *   · 请求签名：HMAC-SHA256(key=通道密钥, msg = `instanceId\ntimestamp\nnonce\nsha256(rawBody)`)，base64url；
 *   · 防重放：时间戳偏差 ≤ 5 分钟 + nonce 单次有效（内存 TTL 10 分钟）。
 *   · 密钥泄露只影响单实例（每实例独立密钥）。
 *
 * ⚠️ 签名对象是**原始请求体**——两端必须逐字节一致（先用 readRaw，再 parseJson）。
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');
const box = require('./secret-box.cjs');
const cfg = require('./config.cjs');
const logger = require('./logger.cjs');
// M4：授权文件随心跳下发（latestIssue）；通知在心跳后异步触发（不阻塞响应）
const licenseApi = require('./license-api.cjs');
const licenseKeys = require('./license-keys.cjs');
const notify = require('./notify.cjs');

const TS_SKEW_MS = 5 * 60 * 1000;
const NONCE_TTL_MS = 10 * 60 * 1000;
const seenNonces = new Map(); // `${instanceId}|${nonce}` → 首次见到的时间戳

/** 实例通道密钥明文（解密失败 = 密钥文件变了 / 密文损坏 → 返回 null） */
function channelKeyOf(inst) {
  if (!inst || !inst.channel_key_enc) return null;
  return box.decrypt(inst.channel_key_enc);
}

/** 恒定时间字符串比较（长度不同直接 false，避免 timingSafeEqual 抛错） */
function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? '' : a));
  const y = Buffer.from(String(b == null ? '' : b));
  if (x.length !== y.length || x.length === 0) return false;
  try { return crypto.timingSafeEqual(x, y); } catch { return false; }
}

function bodyHash(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}
/** 待签名串（两端唯一约定；改动即双方必须同步升级） */
function signBase(instanceId, ts, nonce, raw) {
  return [String(instanceId), String(ts), String(nonce), bodyHash(raw)].join('\n');
}
function sign(key, base) {
  return crypto.createHmac('sha256', String(key)).update(base).digest('base64url');
}

/** nonce 表惰性清理（超过 500 条才扫一遍，避免每次请求都遍历） */
function sweepNonces(now) {
  if (seenNonces.size < 500) return;
  for (const [k, t] of seenNonces) if (now - t > NONCE_TTL_MS) seenNonces.delete(k);
}

/**
 * 校验 Agent 请求（HMAC + 时间戳 + nonce）。
 * @returns {{ok:true, instance:object} | {ok:false, status:number, error:string}}
 */
function authAgent(req, raw) {
  const id = String(req.headers['x-instance-id'] || '').trim();
  const ts = String(req.headers['x-timestamp'] || '').trim();
  const nonce = String(req.headers['x-nonce'] || '').trim();
  const sig = String(req.headers['x-signature'] || '').trim();
  if (!id || !ts || !nonce || !sig) {
    return { ok: false, status: 401, error: '缺少签名头（X-Instance-Id / X-Timestamp / X-Nonce / X-Signature）' };
  }

  const inst = db.findInstance(id);
  if (!inst || inst.status === 'deleted') return { ok: false, status: 404, error: '实例不存在或已删除' };

  const key = channelKeyOf(inst);
  if (!key) return { ok: false, status: 403, error: '该实例未分配通道密钥（请在终端重建通道后重新部署）' };

  const t = Number(ts);
  if (!Number.isFinite(t)) return { ok: false, status: 401, error: '时间戳非法' };
  if (Math.abs(Date.now() - t) > TS_SKEW_MS) {
    return { ok: false, status: 401, error: '请求时间与终端偏差过大（请校准实例服务器时钟）' };
  }

  const now = Date.now();
  sweepNonces(now);
  const nk = `${id}|${nonce}`;
  if (seenNonces.has(nk)) return { ok: false, status: 409, error: '重复请求（nonce 已使用）' };

  if (!safeEqual(sign(key, signBase(id, ts, nonce, raw)), sig)) {
    return { ok: false, status: 401, error: '签名校验失败' };
  }

  seenNonces.set(nk, now);
  return { ok: true, instance: inst };
}

function safeParse(s) {
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}

/** 期望态快照（instance_configs）：{ configVersion, payload } */
function pendingOf(inst) {
  const row = db.getInstanceConfig(inst.id);
  if (!row) return { configVersion: 0, payload: null };
  return { configVersion: Number(row.config_version) || 0, payload: safeParse(row.payload_json) };
}

/** 待下发的管理员重置口令（有则解密返回；**清空要等 apply-result 回执**） */
function takeAdminReset(inst) {
  if (!inst || !inst.pending_admin_reset) return null;
  const pw = box.decrypt(inst.pending_admin_reset);
  return pw ? { password: pw } : null;
}

/** 授权下发包：最新未吊销的授权文件 + 当前公钥（密钥轮换时实例会据此更新） */
function licenseBundle(inst) {
  let file = null;
  let pub = null;
  try { file = licenseApi.currentFile(inst); } catch { file = null; }
  try { pub = licenseKeys.publicKeyPem(); } catch { pub = null; }
  return { license: file, licensePubKey: pub };
}

// ---------------------------------------------------------------------------
// 接口实现
// ---------------------------------------------------------------------------

/** 首次注册：instanceId + 通道密钥明文 → 身份确认，返回完整期望态 */
function register(body = {}) {
  const id = String(body.instanceId || '').trim();
  const key = String(body.channelKey || '');
  if (!id || !key) return { ok: false, status: 400, error: '缺少 instanceId 或 channelKey' };

  const inst = db.findInstance(id);
  if (!inst || inst.status === 'deleted') return { ok: false, status: 404, error: '实例不存在或已删除' };

  const expect = channelKeyOf(inst);
  if (!expect) return { ok: false, status: 403, error: '该实例未分配通道密钥' };
  if (!safeEqual(expect, key)) {
    logger.warn('实例注册被拒：通道密钥不正确', { instanceId: id });
    return { ok: false, status: 401, error: '通道密钥不正确' };
  }

  const now = new Date().toISOString();
  db.saveInstance({
    ...inst,
    registered_at: inst.registered_at || now,
    last_heartbeat_at: now,
    version: body.version || inst.version || null,
  });

  const p = pendingOf(inst);
  logger.info('实例首次注册成功', { instanceId: id, name: inst.name });
  return {
    ok: true,
    instanceId: id,
    instanceName: inst.name,
    terminalUrl: cfg.publicBaseUrl(),
    registeredAt: now,
    configVersion: p.configVersion,
    config: p.payload,
    adminReset: takeAdminReset(inst),
    ...licenseBundle(inst),
  };
}

/** 心跳：上报实际态 → 落台账 / 流水 → 计算 pendingConfig */
function heartbeat(inst, body = {}) {
  const now = new Date().toISOString();
  const report = {
    version: body.version ? String(body.version) : null,
    adminEmail: body.adminEmail ? String(body.adminEmail) : null,
    menus: Array.isArray(body.menus) ? body.menus : [],
    health: body.health && typeof body.health === 'object' ? body.health : null,
    configVersion: Number(body.configVersion) || 0,
    applyResult: body.applyResult ? String(body.applyResult) : null,
  };
  const appliedVersion = report.configVersion || Number(inst.config_applied_ver) || 0;
  const p = pendingOf(inst);

  db.saveInstance({
    ...inst,
    last_heartbeat_at: now,
    registered_at: inst.registered_at || now,
    last_report_json: JSON.stringify(report),
    reported_admin_email: report.adminEmail || inst.reported_admin_email || null,
    version: report.version || inst.version || null,
  });

  db.saveHeartbeat({
    instanceId: inst.id,
    reportedAt: now,
    version: report.version,
    adminEmail: report.adminEmail,
    menusJson: JSON.stringify(report.menus),
    applyResult: report.applyResult,
    healthJson: report.health ? JSON.stringify(report.health) : null,
  });

  const pendingConfig = (p.configVersion > appliedVersion && p.payload)
    ? { configVersion: p.configVersion, payload: p.payload }
    : null;

  // M4-08：到期通知按状态迁移触发（旁路，不阻塞响应；出错只记日志）
  const fresh = db.findInstance(inst.id) || inst;
  notify.notifyInstance(fresh).catch((e) => {
    logger.warn('到期通知检查失败（不影响心跳）', { instanceId: inst.id, err: String((e && e.message) || e) });
  });

  return {
    ok: true,
    serverTime: now,
    instanceName: inst.name,
    configVersion: p.configVersion,
    appliedVersion,
    pendingConfig,
    adminReset: takeAdminReset(inst),
    ...licenseBundle(inst),
  };
}

/** 回执：期望态应用结果（成功 → 标记已应用版本；若本次含管理员重置则清掉待下发） */
function applyResult(inst, body = {}) {
  // ⚠️ 重读最新行：saveInstance 是**整行 upsert**，用请求开始时的旧快照会把
  //    heartbeat 刚写入的 last_heartbeat_at / registered_at 覆盖回旧值
  const fresh = db.findInstance(inst.id) || inst;
  const version = Number(body.configVersion) || 0;
  const succeeded = body.ok !== false;
  const patch = { ...fresh };

  if (succeeded && version) {
    db.markConfigApplied(inst.id, version);
    patch.config_applied_ver = version;
  }
  if (succeeded && body.adminResetDone) patch.pending_admin_reset = null;

  db.saveInstance(patch);
  if (!succeeded) {
    logger.warn('实例应用期望态失败', { instanceId: inst.id, version, error: body.error ? String(body.error).slice(0, 300) : '' });
  }
  return {
    ok: true,
    appliedVersion: Number(patch.config_applied_ver) || Number(fresh.config_applied_ver) || 0,
  };
}

/** 终端侧：登记一次「重置管理员密码」待下发（加密存；实例回执成功后自动清空） */
function setPendingAdminReset(instanceId, password) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (inst.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };
  const pw = String(password || '');
  if (pw.length < 8) return { ok: false, status: 400, error: '临时密码至少 8 位' };
  if (!channelKeyOf(inst)) {
    return { ok: false, status: 400, error: '该实例尚未建立 Agent 通道（请先部署一次，实例启动后会自动注册）' };
  }
  db.saveInstance({ ...inst, pending_admin_reset: box.encrypt(pw) });
  return { ok: true, queued: true, pending: true };
}

/** 终端侧：单实例健康摘要（看板用） */
function instanceHealth(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const hbs = db.listHeartbeats(instanceId, 20).map((h) => ({
    reportedAt: h.reported_at,
    version: h.version,
    adminEmail: h.admin_email,
    menus: safeParse(h.menus_json || '[]'),
    applyResult: h.apply_result,
    health: h.health_json ? safeParse(h.health_json) : null,
  }));
  const last = inst.last_heartbeat_at || null;
  const online = !!last && (Date.now() - new Date(last).getTime() < 3 * 60 * 1000);
  return {
    ok: true,
    lastHeartbeatAt: last,
    online,
    registeredAt: inst.registered_at || null,
    reportedAdminEmail: inst.reported_admin_email || null,
    appliedVersion: inst.config_applied_ver || 0,
    lastReport: inst.last_report_json ? safeParse(inst.last_report_json) : null,
    pendingAdminReset: !!inst.pending_admin_reset,
    heartbeats: hbs,
  };
}

module.exports = {
  authAgent, register, heartbeat, applyResult,
  setPendingAdminReset, instanceHealth, channelKeyOf, signBase, sign,
};
