/**
 * pickai.work · 实例侧授权（V2.0 M4-03 / M4-04）
 *
 * 职责：
 *   · 接收终端随心跳下发的授权文件（Ed25519 签名）→ 落**双份**：kv（快速读取）+ 文件（灾备 / 离线校验）
 *   · **本地验签 + 四态判定**（有效 / 临期 / 宽限 / 锁定）——断网也能判定，不依赖联网
 *   · **防时钟回拨**：本地「见过的最大时间」只增不减；系统时间早于记录值 → 按记录值判定
 *
 * 授权文件（与终端 `license-keys.canonicalize` **逐字同构**，改一处必须同时改另一处）：
 *   { v, instanceId, instanceName, issuedAt, expiresAt, graceDays, menus, adminTemplate, sig }
 *
 * ⚠️ 无授权文件（如未接入终端的独立部署）→ 判定为「不受限」，保证 v1.0 既有部署行为零变化。
 * ⚠️ 有文件但**验签失败** → 直接锁定（防篡改）。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const logger = require('./logger.cjs');
const { DATA_DIR } = require('./paths.cjs');

const LICENSE_FILE = path.join(DATA_DIR, 'license.json');
const PUBKEY_FILE = path.join(DATA_DIR, 'license.pub');

const K_LICENSE = 'terminal:license';       // kv：授权文件 JSON
const K_MAX_SEEN = 'license:max_seen_ts';   // kv：见过的最大时间戳（防回拨，只增不减）

const DAY_MS = 24 * 3600 * 1000;
const EXPIRING_DAYS = 30;      // 距到期 ≤30 天 → 临期
const MAX_SEEN_WRITE_GAP = 60000; // 最多每 60s 落一次 max_seen（避免每次调用都写库）

/** 签名覆盖的字段与**固定键序**（必须与终端 license-keys.cjs 完全一致） */
const PAYLOAD_KEYS = ['v', 'instanceId', 'instanceName', 'issuedAt', 'expiresAt', 'graceDays', 'menus', 'adminTemplate'];

function canonicalize(payload = {}) {
  const out = {};
  for (const k of PAYLOAD_KEYS) {
    if (payload[k] === undefined) continue;
    if (k === 'adminTemplate') {
      const t = payload[k] || {};
      out[k] = { username: t.username === undefined ? null : t.username, email: t.email === undefined ? null : t.email };
    } else {
      out[k] = payload[k];
    }
  }
  return JSON.stringify(out);
}

// ---------------------------------------------------------------------------
// 授权文件读写
// ---------------------------------------------------------------------------

/** 保存授权文件（心跳下发时调用）：kv + 文件双写 */
function saveLicense(file) {
  if (!file || !file.sig) return false;
  const json = JSON.stringify(file);
  try { db.kvSet(K_LICENSE, json); } catch (e) { logger.warn('[license] 授权写入 kv 失败', { err: String(e.message || e) }); }
  try { fs.writeFileSync(LICENSE_FILE, json, { encoding: 'utf8' }); } catch { /* 只读盘等，kv 仍可用 */ }
  return true;
}

/** 读取授权文件（kv 优先，文件兜底） */
function loadLicense() {
  let raw = null;
  try { raw = db.kvGet(K_LICENSE); } catch { raw = null; }
  if (!raw) {
    try { raw = fs.readFileSync(LICENSE_FILE, 'utf8'); } catch { raw = null; }
  }
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** 公钥：文件（心跳下发写入）优先，环境变量兜底（`\n` 转义形式） */
function publicKeyPem() {
  try {
    const pem = fs.readFileSync(PUBKEY_FILE, 'utf8').trim();
    if (pem) return pem.replace(/\\n/g, '\n');
  } catch { /* 无文件 */ }
  const env = String(process.env.JAI_LICENSE_PUBKEY || '').trim();
  return env ? env.replace(/\\n/g, '\n') : null;
}

/** 保存公钥（心跳下发 `licensePubKey` 时调用；密钥轮换即自动更新） */
function savePublicKey(pem) {
  const s = String(pem || '').trim();
  if (!s || !/BEGIN PUBLIC KEY/.test(s)) return false;
  const cur = publicKeyPem();
  if (cur === s) return false;
  try {
    fs.writeFileSync(PUBKEY_FILE, s, { encoding: 'utf8' });
    logger.info('[license] 已更新授权公钥（密钥轮换或首次下发）');
    return true;
  } catch (e) {
    logger.warn('[license] 公钥写入失败', { err: String(e.message || e) });
    return false;
  }
}

/** 验签：签名覆盖「除 sig 外的规范化载荷」 */
function verifySignature(file) {
  const pem = publicKeyPem();
  if (!pem || !file || !file.sig) return false;
  try {
    const payload = { ...file };
    delete payload.sig;
    return crypto.verify(
      null,
      Buffer.from(canonicalize(payload), 'utf8'),
      crypto.createPublicKey(pem),
      Buffer.from(String(file.sig), 'base64'),
    );
  } catch {
    return false;
  }
}

function fmtDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------------------------------------------------------------------------
// 状态判定（四态 + 防回拨）
// ---------------------------------------------------------------------------

/**
 * 当前授权状态。
 * @param {number} [nowMs] 仅供测试注入（默认 Date.now()）
 * @returns {{state:'valid'|'expiring'|'grace'|'locked', hasLicense:boolean, expiresAt:?string,
 *            graceDays:number, daysLeft:?number, lockedReason:?string, message:?string}}
 */
function status(nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const file = loadLicense();

  // ① 无授权文件 → 不受限（兼容未接入终端的独立部署）
  if (!file) {
    return { state: 'valid', hasLicense: false, expiresAt: null, graceDays: 0, daysLeft: null, lockedReason: null, message: null };
  }

  // ② 防时钟回拨：见过的最大时间只增不减；系统时间更早 → 以记录值为准
  let maxSeen = 0;
  try { maxSeen = Number(db.kvGet(K_MAX_SEEN)) || 0; } catch { maxSeen = 0; }
  const effective = Math.max(now, maxSeen);
  if (now >= maxSeen && now - maxSeen > MAX_SEEN_WRITE_GAP) {
    try { db.kvSet(K_MAX_SEEN, String(now)); } catch { /* 写失败不阻断判定 */ }
  }

  // ③ 验签失败 → 锁定（防篡改）
  if (!verifySignature(file)) {
    return {
      state: 'locked', hasLicense: true, expiresAt: file.expiresAt || null,
      graceDays: Number(file.graceDays) || 0, daysLeft: null,
      lockedReason: 'signature_invalid',
      message: '授权文件校验失败（内容可能被篡改），请联系管理员重新签发',
    };
  }

  const expMs = new Date(file.expiresAt).getTime();
  if (!Number.isFinite(expMs)) {
    return {
      state: 'locked', hasLicense: true, expiresAt: file.expiresAt || null,
      graceDays: Number(file.graceDays) || 0, daysLeft: null,
      lockedReason: 'bad_expires_at', message: '授权文件缺少有效到期时间，请联系管理员重新签发',
    };
  }

  const graceDays = Number(file.graceDays) || 0;
  const daysLeft = Math.ceil((expMs - effective) / DAY_MS);

  let state = 'valid';
  if (daysLeft < 0) state = (Math.abs(daysLeft) <= graceDays) ? 'grace' : 'locked';
  else if (daysLeft <= EXPIRING_DAYS) state = 'expiring';

  const message = state === 'expiring' ? `授权将于 ${fmtDate(expMs)} 到期（剩余 ${daysLeft} 天）`
    : state === 'grace' ? `授权已于 ${fmtDate(expMs)} 到期，当前为宽限期（可登录查看，不能新建 / 生成）`
      : state === 'locked' ? `授权已于 ${fmtDate(expMs)} 到期，请联系管理员续期`
        : null;

  return {
    state, hasLicense: true,
    expiresAt: file.expiresAt,
    graceDays, daysLeft,
    expiresAtText: fmtDate(expMs),
    lockedReason: state === 'locked' ? 'expired' : null,
    message,
    // 防回拨痕迹（前端/排障可见）
    clockRollback: now < maxSeen,
  };
}

/** 便捷判定：是否锁定 / 是否宽限（供登录守卫与写接口门禁） */
function isLocked() { return status().state === 'locked'; }
function isGrace() { return status().state === 'grace'; }

/** 供 /api/license/status 下发（含实例名等展示信息） */
function publicStatus() {
  const st = status();
  return {
    ...st,
    expiresAtText: st.expiresAtText || null,
    now: new Date().toISOString(),
  };
}

module.exports = {
  EXPIRING_DAYS, PAYLOAD_KEYS, LICENSE_FILE, PUBKEY_FILE,
  canonicalize, saveLicense, loadLicense, savePublicKey, publicKeyPem, verifySignature,
  status, publicStatus, isLocked, isGrace,
};
