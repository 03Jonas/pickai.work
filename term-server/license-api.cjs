/**
 * pickai.work V2.0 · 终端平台 · 授权签发与续期（M4-02 / M4-09）
 *
 * 授权文件（设计说明 §3.3）：
 *   { v, instanceId, instanceName, issuedAt, expiresAt, graceDays, menus, adminTemplate, sig }
 *   · sig = Ed25519(规范化 JSON)（键序固定，见 license-keys.canonicalize）
 *   · **实例只持公钥** → 改一个字节即验签失败
 *
 * 续期语义：**新增一条 licenses 记录**（保留历史），心跳响应始终带「最新未吊销」的一条 →
 *   实例下次心跳取回 → 本地验签 → 立即恢复（无需重装、数据不动）。
 *
 * ⚠️ 本模块**不 require term-api.cjs**（避免拉起 drivers 探测）；必要的小工具自实现。
 */

const db = require('./db.cjs');
const keys = require('./license-keys.cjs');
const logger = require('./logger.cjs');

const DAY_MS = 24 * 3600 * 1000;
/** 临期阈值（设计说明 §5.2：距到期 ≤30 天进入「临期」） */
const EXPIRING_DAYS = 30;

function safeJsonArray(v) {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

function validExpiresAt(v) {
  if (!v) return null;
  const t = new Date(String(v)).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

/** 组装规范化载荷（签名覆盖的全部字段，不含 sig） */
function buildPayload(inst, { expiresAt, graceDays }) {
  return {
    v: 1,
    instanceId: inst.id,
    instanceName: inst.name,
    issuedAt: new Date().toISOString(),
    expiresAt,
    graceDays: Number.isFinite(graceDays) ? graceDays : (Number(inst.grace_days) || 7),
    menus: safeJsonArray(inst.menu_keys),
    adminTemplate: { username: inst.admin_username || 'admin', email: inst.admin_email || null },
  };
}

/**
 * 签发 / 续期（同一入口：续期 = 再签一次）。
 * @returns {{ok:true, license:object, file:object} | {ok:false, status:number, error:string}}
 */
function issue(instanceId, { expiresAt, graceDays, createdBy, note } = {}) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (inst.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };

  const exp = validExpiresAt(expiresAt) || validExpiresAt(inst.license_expires_at);
  if (!exp) return { ok: false, status: 400, error: '请指定有效的到期时间（ISO 日期）' };
  const gd = Number.isFinite(graceDays) ? Number(graceDays) : (Number(inst.grace_days) || 7);
  if (gd < 0 || gd > 365) return { ok: false, status: 400, error: '宽限天数需在 0~365 之间' };

  const payload = buildPayload(inst, { expiresAt: exp, graceDays: gd });
  let sig;
  try {
    sig = keys.sign(payload);
  } catch (err) {
    return { ok: false, status: 500, error: `签发失败：${String((err && err.message) || err)}` };
  }

  const rec = db.saveLicense({
    instance_id: inst.id,
    expires_at: exp,
    grace_days: gd,
    payload_json: JSON.stringify(payload),
    signature: sig,
    issued_at: payload.issuedAt,
    created_by: createdBy || null,
  });

  // 台账冗余字段（列表倒计时）+ 宽限天数
  db.saveInstance({ ...db.findInstance(inst.id), license_expires_at: exp, grace_days: gd });

  logger.info('已签发授权', { instanceId: inst.id, expiresAt: exp, graceDays: gd, note: note || undefined });
  return { ok: true, license: rec, file: { ...payload, sig } };
}

/** 吊销某条授权（记录 revoked_at；吊销后心跳会带下一条未吊销记录，没有则不下发） */
function revoke(licenseId, { createdBy } = {}) {
  const lic = db.findLicenseById(licenseId);
  if (!lic) return { ok: false, status: 404, error: '授权记录不存在' };
  if (lic.revoked_at) return { ok: false, status: 400, error: '该授权已吊销' };
  const saved = db.revokeLicense(licenseId);
  logger.warn('已吊销授权', { licenseId, instanceId: lic.instance_id, by: createdBy || undefined });
  return { ok: true, license: saved };
}

/** 心跳下发的授权文件（最新未吊销）；没有则返回 null（实例侧据此保持现状） */
function currentFile(inst) {
  const lic = db.latestLicense(inst.id);
  if (!lic) return null;
  let payload = null;
  try { payload = JSON.parse(lic.payload_json); } catch { return null; }
  return { ...payload, sig: lic.signature };
}

/** 单实例授权概览（终端前端展示 / 通知判定共用） */
function overview(inst, now = Date.now()) {
  const lic = db.latestLicense(inst.id);
  if (!lic) {
    return { hasLicense: false, status: 'none', expiresAt: null, graceDays: inst.grace_days || 0, daysLeft: null, issuedAt: null, licenseId: null };
  }
  let payload = {};
  try { payload = JSON.parse(lic.payload_json); } catch { /* 损坏按无载荷 */ }
  const expMs = new Date(lic.expires_at).getTime();
  const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - now) / DAY_MS) : null;
  const gd = Number(lic.grace_days) || 0;
  let status = 'valid';
  if (Number.isFinite(daysLeft)) {
    if (daysLeft < 0) status = (Math.abs(daysLeft) <= gd) ? 'grace' : 'locked';
    else if (daysLeft <= EXPIRING_DAYS) status = 'expiring';
  }
  return {
    hasLicense: true,
    status,
    expiresAt: lic.expires_at,
    graceDays: gd,
    daysLeft,
    issuedAt: lic.issued_at,
    licenseId: lic.id,
    revokedAt: lic.revoked_at || null,
    menus: payload.menus || [],
    // 授权签名是否自洽（终端自检：发现不一致说明库被改过或密钥已轮换）
    signatureOk: keys.verify(payload, lic.signature),
  };
}

/** 临界状态清单（供通知与列表） */
function statusOf(inst, now) {
  return overview(inst, now);
}

module.exports = {
  EXPIRING_DAYS, DAY_MS, issue, revoke, currentFile, overview, statusOf, buildPayload,
};
