/**
 * JAI-work V2.0 · 终端平台 · 授权签名密钥（Ed25519）· M4-01
 *
 * 硬约束（设计说明 §10）：
 *   · 主私钥**不进库、不进 git、不进镜像**；权限 600；**独立离线备份**（与数据库分开存）。
 *   · 实例侧只持有**公钥**（部署时注入 `JAI_LICENSE_PUBKEY` 或写入实例 data/license.pub）→ 无法伪造。
 *
 * 文件布局：
 *   keys/license_ed25519.key  私钥（PKCS8 PEM，0600）
 *   keys/license_ed25519.pub  公钥（SPKI PEM，0644）
 * 可用 `JAI_TERM_KEYS_DIR` 覆盖目录（生产建议放库外、单独备份）。
 *
 * 轮换预案（M4-01 定稿，实操步骤见 docs/jai-work-v2.0/01-设计说明 §5.1 附注）：
 *   1) 停终端 → 备份旧 keys/ 目录（离线，与 term.db 分开）
 *   2) 删除/改名 license_ed25519.key（下次启动自动生成新对）
 *   3) 重新签发所有在线实例的授权文件（`POST /api/term/instances/:id/license/issue`）
 *   4) 各实例下次心跳取回新授权 → 本地用**旧公钥验新签名会失败** → 必须同时更新实例公钥：
 *      终端在心跳响应里带上 `licensePubKey`，实例比对不一致即更新（一次性、随新授权一并落地）
 *   ⚠️ 轮换意味着**所有实例需在线至少一次**；长期离线的实例会在换钥后进入锁定态（属预期）。
 *
 * ⚠️ keys/ 一旦丢失且无备份 → 所有已签发授权无法续签（只能按流程 3~4 重签并重推公钥）。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KEYS_DIR = process.env.JAI_TERM_KEYS_DIR
  ? path.resolve(process.env.JAI_TERM_KEYS_DIR)
  : path.join(__dirname, 'keys');
const PRIV_FILE = path.join(KEYS_DIR, 'license_ed25519.key');
const PUB_FILE = path.join(KEYS_DIR, 'license_ed25519.pub');

/** 签名覆盖的字段与**固定键序**（两端必须逐字一致；改动即需双方同步升级） */
const PAYLOAD_KEYS = ['v', 'instanceId', 'instanceName', 'issuedAt', 'expiresAt', 'graceDays', 'menus', 'adminTemplate'];

/** 规范化载荷：键序固定 + adminTemplate 键序固定 → 同样的内容永远得到同样的字节 */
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

let cachedPriv = null;

/** 确保密钥存在（首次启动生成）；返回 { created } */
function ensureKeys() {
  fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
  if (fs.existsSync(PRIV_FILE) && fs.existsSync(PUB_FILE)) return { created: false };
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(PRIV_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(PUB_FILE, publicKey.export({ type: 'spki', format: 'pem' }), { encoding: 'utf8', mode: 0o644 });
  cachedPriv = null;
  return { created: true };
}

function privateKeyObject() {
  if (cachedPriv) return cachedPriv;
  ensureKeys();
  cachedPriv = crypto.createPrivateKey(fs.readFileSync(PRIV_FILE, 'utf8'));
  return cachedPriv;
}

/** 公钥 PEM（随授权下发给实例；实例侧用它验签） */
function publicKeyPem() {
  ensureKeys();
  return fs.readFileSync(PUB_FILE, 'utf8');
}

/** 签发：规范化载荷 → Ed25519 签名（base64） */
function sign(payload) {
  return crypto.sign(null, Buffer.from(canonicalize(payload), 'utf8'), privateKeyObject()).toString('base64');
}

/** 验签（终端自检 / 测试用；实例侧有自己的同构实现） */
function verify(payload, signature) {
  try {
    return crypto.verify(
      null,
      Buffer.from(canonicalize(payload), 'utf8'),
      crypto.createPublicKey(publicKeyPem()),
      Buffer.from(String(signature || ''), 'base64'),
    );
  } catch {
    return false;
  }
}

/** 密钥信息（指纹 = 公钥 DER 的 sha256 前 16 位；前端展示 + 轮换核对用） */
function keyInfo() {
  ensureKeys();
  const pem = publicKeyPem();
  const der = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
  let createdAt = null;
  try { createdAt = fs.statSync(PRIV_FILE).mtime.toISOString(); } catch { /* 忽略 */ }
  return {
    fingerprint: crypto.createHash('sha256').update(der).digest('hex').slice(0, 16),
    createdAt,
    dir: KEYS_DIR,
    publicKeyPem: pem,
    privateKeyOutsideRepo: true,
  };
}

module.exports = {
  KEYS_DIR, PRIV_FILE, PUB_FILE, PAYLOAD_KEYS,
  canonicalize, ensureKeys, sign, verify, publicKeyPem, keyInfo,
};
