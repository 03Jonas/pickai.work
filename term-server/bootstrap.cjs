/**
 * pickai.work V2.1 · 终端平台 · 引导令牌（远程部署换身份）· V2-S1-01
 *
 * 解决的问题：目标机不是本机，而终端**不持有**（也**不该**持有）目标机的 SSH 凭据。
 * 做法：终端生成**一次性引导令牌** → 客户/实施人员在目标机执行安装命令 → 目标机**出站**
 *   调 `POST /api/agent/bootstrap` 用令牌换身份（instanceId + 通道密钥 + 授权 + 公钥）→
 *   此后走 V2.0 既有的 Agent 心跳通道。
 *
 * 安全口径（设计说明 §1.2 / §4）：
 *   · 明文令牌**只在生成时返回一次**，库中**只存 sha256 哈希**（`instances.bootstrap_hash`）；
 *   · **7 天**有效期（`bootstrap_expires_at`）；
 *   · **一次性**：成功换身份即写 `bootstrap_used_at`，再次使用一律拒绝；
 *   · 重新生成即覆盖旧哈希 → 旧令牌**立即失效**；
 *   · 所有失败原因**返回同一文案**，且按**哈希反查**实例 → 不可用于枚举实例 id。
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');
const cfg = require('./config.cjs');
const logger = require('./logger.cjs');

/** 默认有效期（天）—— 2026-10-15 用户拍板：7 天 */
const TTL_DAYS = 7;
const MAX_TTL_DAYS = 30;

const DAY_MS = 24 * 3600 * 1000;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/** 32 字节随机 → base64url（43 字符，无 + / = 便于 URL 传参） */
function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * 生成 / 重置令牌。
 * ⚠️ 返回的 `token` 是**明文**，调用方必须立即展示给用户（此后无法再取回）。
 * @returns {{ok:true, token:string, expiresAt:string, ttlDays:number} | {ok:false, status:number, error:string}}
 */
function issue(instanceId, { ttlDays = TTL_DAYS } = {}) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (inst.status === 'deleted') return { ok: false, status: 400, error: '实例已删除（请先恢复再生成引导令牌）' };

  const days = Number(ttlDays);
  const useDays = Number.isFinite(days) && days > 0 && days <= MAX_TTL_DAYS ? days : TTL_DAYS;
  const token = newToken();
  const expiresAt = new Date(Date.now() + useDays * DAY_MS).toISOString();

  db.saveInstance({
    ...inst,
    bootstrap_hash: sha256(token),   // 只存哈希
    bootstrap_expires_at: expiresAt,
    bootstrap_used_at: null,         // 重置即视为全新令牌（旧的立即失效）
  });

  logger.info('已生成引导令牌', { instanceId: inst.id, expiresAt, ttlDays: useDays });
  return { ok: true, token, expiresAt, ttlDays: useDays };
}

/** 令牌状态（**不回显明文**，供终端界面展示「剩余有效期 / 是否已用」） */
function status(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const expiresAt = inst.bootstrap_expires_at || null;
  const expMs = expiresAt ? new Date(expiresAt).getTime() : 0;
  const expired = !!expMs && expMs < Date.now();
  const usedAt = inst.bootstrap_used_at || null;
  return {
    ok: true,
    hasToken: !!inst.bootstrap_hash,
    expiresAt,
    expired,
    usedAt,
    // 还能用吗（有令牌 + 没过期 + 没用过）
    usable: !!inst.bootstrap_hash && !expired && !usedAt,
    daysLeft: expMs ? Math.max(0, Math.ceil((expMs - Date.now()) / DAY_MS)) : null,
  };
}

/** 主动撤销令牌（清空哈希与有效期；已用记录保留在日志里） */
function revoke(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  db.saveInstance({ ...inst, bootstrap_hash: null, bootstrap_expires_at: null, bootstrap_used_at: null });
  logger.info('已撤销引导令牌', { instanceId: inst.id });
  return { ok: true };
}

/** 统一的拒绝响应（**刻意不区分原因**，防枚举） */
function deny() {
  return { ok: false, status: 401, error: '引导令牌无效或已过期' };
}

/**
 * 校验并**消费**令牌（换身份）。
 * @param {string} token 明文令牌
 * @param {object} meta  目标机信息（hostname / ip / os / docker 版本…）——落 host_info_json
 * @returns {{ok:true, instance:object} | {ok:false, status:number, error:string}}
 */
function consume(token, meta = {}) {
  const raw = String(token || '').trim();
  if (!raw || raw.length < 16) return deny();

  const inst = db.findInstanceByBootstrapHash(sha256(raw));
  if (!inst || inst.status === 'deleted') {
    logger.warn('引导令牌校验失败', { reason: inst ? 'deleted' : 'no-match' });
    return deny();
  }
  if (inst.bootstrap_used_at) {
    logger.warn('引导令牌重复使用被拒', { instanceId: inst.id });
    return deny();
  }
  const expMs = inst.bootstrap_expires_at ? new Date(inst.bootstrap_expires_at).getTime() : 0;
  if (!expMs || expMs < Date.now()) {
    logger.warn('引导令牌已过期', { instanceId: inst.id, expiresAt: inst.bootstrap_expires_at });
    return deny();
  }

  // 消费：标记已用 + 记目标机信息 + 转为「远程」形态
  const now = new Date().toISOString();
  db.saveInstance({
    ...inst,
    bootstrap_used_at: now,
    deploy_mode: 'remote',
    host_info_json: JSON.stringify(meta && typeof meta === 'object' ? meta : {}),
    // draft → deploying（后续由心跳/部署结果推进到 running）
    status: inst.status === 'draft' ? 'deploying' : inst.status,
  });

  logger.info('引导令牌已消费（目标机换身份成功）', {
    instanceId: inst.id,
    host: meta && meta.hostname ? String(meta.hostname) : undefined,
  });
  return { ok: true, instance: db.findInstance(inst.id) };
}

/**
 * 目标机安装命令（含令牌明文）—— 只在生成令牌时展示一次。
 * 本机开发（终端地址是回环 http）与生产（https 域名）都适用。
 */
function installCommand(token, { terminalUrl } = {}) {
  const base = String(terminalUrl || cfg.publicBaseUrl() || '').replace(/\/+$/, '');
  const t = String(token || '');
  return `curl -fsSL ${base}/install.sh | sudo bash -s -- --terminal ${base} --token ${t}`;
}

module.exports = {
  TTL_DAYS, MAX_TTL_DAYS,
  sha256, newToken, issue, status, revoke, consume, installCommand,
};
