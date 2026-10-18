/**
 * pickai.work V2.2 · 终端平台 · 升级令牌（2026-10-18，用户定稿）
 *
 * 解决的问题：实施/运维人员手上没有终端登录账号，也不该拿到通道密钥。
 *   他们需要「从另一台服务器把某个实例升到某个版本」这一件事的授权。
 *
 * 与引导令牌（`bootstrap.cjs`）的分工：
 *   · 引导令牌：目标机**首次**接入，换完整身份（instanceId + 通道密钥 + 授权 + 公钥）——一次性、7 天、高危。
 *   · 升级令牌：实例**已运行**，只授权「升到**签发时锁定的那个版本**」——可重复、默认 48 小时、低危。
 *
 * 安全口径：
 *   · 明文令牌只在生成时返回**一次**，库中只存 `sha256` 哈希（`instances.upgrade_token_hash`）；
 *   · **版本锁定**（2026-10-18 用户拍板）：签发时就绑定目标版本 `upgrade_token_version`，
 *     令牌只能升这一个版本 —— 即使泄露，也不能把实例升到任意/更差的版本；
 *   · **可重复使用**：升级可能失败要重试，TTL 内允许再次触发（与引导令牌的一次性不同）；
 *   · 所有失败原因**返回同一文案**，且按**哈希反查**实例 → 不可用于枚举实例 id。
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');
const logger = require('./logger.cjs');

/** 默认有效期（小时）—— 2026-10-18 用户拍板：48 小时 */
const TTL_HOURS = 48;
const MAX_TTL_HOURS = 168;   // 7 天
const HOUR_MS = 3600 * 1000;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/** 32 字节随机 → base64url；`upg_` 前缀便于日志识别与泄露扫描 */
function newToken() {
  return `upg_${crypto.randomBytes(32).toString('base64url')}`;
}

/**
 * 生成 / 重置升级令牌（会覆盖旧令牌 → 旧令牌立即失效）。
 * ⚠️ 返回的 `token` 是**明文**，调用方必须立即展示给用户（此后无法再取回）。
 * @param {string} instanceId
 * @param {{version:string, ttlHours?:number}} opts version 必填（签发即锁定）
 */
function issue(instanceId, { version, ttlHours = TTL_HOURS } = {}) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (inst.status === 'deleted') return { ok: false, status: 400, error: '实例已删除（请先恢复再生成升级令牌）' };

  const v = String(version || '').trim();
  if (!v) return { ok: false, status: 400, error: '必须先选定目标版本' };
  // 先判"已在目标"再判包存在 —— 否则会给出误导性的"包不存在"
  if (inst.applied_pkg_version && String(inst.applied_pkg_version) === v) {
    return { ok: false, status: 400, error: `该实例已在 ${v}，无需升级` };
  }
  if (!db.findRelease('code', v)) return { ok: false, status: 400, error: `版本 ${v} 的发布包不存在` };

  const hours = Number(ttlHours);
  const useHours = Number.isFinite(hours) && hours > 0 && hours <= MAX_TTL_HOURS ? hours : TTL_HOURS;
  const token = newToken();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + useHours * HOUR_MS).toISOString();

  db.saveInstance({
    ...inst,
    upgrade_token_hash: sha256(token),
    upgrade_token_expires_at: expiresAt,
    upgrade_token_issued_at: nowIso,
    upgrade_token_version: v,
  });

  logger.info('已生成升级令牌', { instanceId: inst.id, version: v, expiresAt, ttlHours: useHours });
  return { ok: true, token, version: v, expiresAt, ttlHours: useHours };
}

/** 令牌状态（**不回显明文**，供终端界面展示「剩余有效期 / 锁定版本 / 是否过期」） */
function status(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const expiresAt = inst.upgrade_token_expires_at || null;
  const expMs = expiresAt ? new Date(expiresAt).getTime() : 0;
  const expired = !!expMs && expMs < Date.now();
  return {
    ok: true,
    hasToken: !!inst.upgrade_token_hash,
    version: inst.upgrade_token_version || null,
    issuedAt: inst.upgrade_token_issued_at || null,
    expiresAt,
    expired,
    usable: !!inst.upgrade_token_hash && !expired,
    hoursLeft: expMs ? Math.max(0, Math.ceil((expMs - Date.now()) / HOUR_MS)) : null,
  };
}

/** 主动吊销令牌 */
function revoke(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  db.saveInstance({
    ...inst,
    upgrade_token_hash: null,
    upgrade_token_expires_at: null,
    upgrade_token_issued_at: null,
    upgrade_token_version: null,
  });
  logger.info('已吊销升级令牌', { instanceId: inst.id });
  return { ok: true };
}

/** 统一的拒绝响应（**刻意不区分原因**，防枚举） */
function deny() {
  return { ok: false, status: 401, error: '升级令牌无效或已过期' };
}

/**
 * 校验令牌并**触发升级**（写 `target_version`；宿主 agent 下次心跳即执行）。
 * · **不消费**：TTL 内可重复调用（升级失败要能重试）
 * · **版本锁定**：只能升到签发时绑定的那个版本，请求里带别的版本一律拒绝
 * @param {string} token 明文令牌
 * @param {{version?:string}} opts 可选的 version 仅用于**交叉校验**（不一致则拒）
 */
function consume(token, opts = {}) {
  const raw = String(token || '').trim();
  if (!raw || raw.length < 20) return deny();

  const inst = db.findInstanceByUpgradeTokenHash(sha256(raw));
  if (!inst || inst.status === 'deleted') {
    logger.warn('升级令牌校验失败', { reason: inst ? 'deleted' : 'no-match' });
    return deny();
  }
  const expMs = inst.upgrade_token_expires_at ? new Date(inst.upgrade_token_expires_at).getTime() : 0;
  if (!expMs || expMs < Date.now()) {
    logger.warn('升级令牌已过期', { instanceId: inst.id, expiresAt: inst.upgrade_token_expires_at });
    return deny();
  }

  const locked = String(inst.upgrade_token_version || '');
  const asked = String((opts && opts.version) || '').trim();
  if (!locked) return deny();
  if (asked && asked !== locked) {
    logger.warn('升级令牌版本不匹配', { instanceId: inst.id, locked, asked });
    return { ok: false, status: 400, error: `该令牌只授权升级到 ${locked}` };
  }
  // 包可能已被清理（releases 里删了）
  if (!db.findRelease('code', locked)) {
    return { ok: false, status: 400, error: `版本 ${locked} 的发布包已不存在` };
  }
  if (inst.applied_pkg_version && String(inst.applied_pkg_version) === locked) {
    return { ok: false, status: 400, error: `该实例已在 ${locked}` };
  }

  const updated = db.saveInstance({ ...inst, target_version: locked });
  logger.info('升级令牌已触发升级', { instanceId: inst.id, version: locked, from: inst.applied_pkg_version });
  return {
    ok: true,
    instanceId: inst.id,
    from: inst.applied_pkg_version || null,
    to: locked,
    targetVersion: updated ? updated.target_version : locked,
  };
}

module.exports = { TTL_HOURS, MAX_TTL_HOURS, sha256, newToken, issue, status, revoke, consume };
