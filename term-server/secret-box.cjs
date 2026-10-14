/**
 * 终端平台 · 秘密加解密（AES-256-GCM）
 *
 * 用途：实例的**初始管理员密码**需要在部署/重建时回传给实例（注入 JAI_ADMIN_PASS），
 * 因此必须在终端侧持久化——但不能明文落库。这里用与 v1.0 BYOK 同思路的做法：
 * 密钥来自 `data/.secret`（0600，与终端 token 签名同源文件），密文存 `instances.admin_password_enc`。
 *
 * ⚠️ 与 v1.0 的 keyvault 同一注意点：**`.secret` 一旦丢失，已存的密码不可解**（备份脚本已含它）。
 * 存储格式：`<iv>.<authTag>.<ciphertext>`（各段 base64url）。
 */
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('./db.cjs');

const SECRET_FILE = path.join(db.DATA_DIR, '.secret');

let KEY = null;

/** 密钥：sha256(secret 文件内容)。文件不存在则生成（同 auth.cjs 的 .secret 约定） */
function key() {
  if (KEY) return KEY;
  let s = '';
  try { s = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch { /* 首次启动 */ }
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    try { fs.writeFileSync(SECRET_FILE, s, { encoding: 'utf8', mode: 0o600 }); } catch { /* 只读环境退回进程内随机 */ }
  }
  KEY = crypto.createHash('sha256').update(s).digest();
  return KEY;
}

/** 加密：明文 → `<iv>.<tag>.<ct>`（空值返回 null，便于直接存列） */
function encrypt(plain) {
  const text = String(plain == null ? '' : plain);
  if (!text) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** 解密：任何异常（格式错 / 密钥变了 / 被篡改）一律返回 null，由调用方决定降级 */
function decrypt(blob) {
  try {
    const [ivS, tagS, ctS] = String(blob || '').split('.');
    if (!ivS || !tagS || !ctS) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(ivS, 'base64url'));
    d.setAuthTag(Buffer.from(tagS, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ctS, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * 实例的「初始管理员」环境变量（两个驱动共用）：
 * 解密密码 → `{ JAI_ADMIN_USER, JAI_ADMIN_PASS }`；任一缺失则返回 {}（实例侧会自行回落到随机口令）。
 * 实例侧播种逻辑见 v1.0 `server/auth.cjs:ensureAdminSeed()`——它只在账号表为空时创建，重启不覆盖。
 */
function adminEnvOf(inst) {
  const user = String((inst && inst.admin_username) || '').trim();
  const pass = inst && inst.admin_password_enc ? decrypt(inst.admin_password_enc) : null;
  if (!user || !pass) return {};
  return { JAI_ADMIN_USER: user, JAI_ADMIN_PASS: pass };
}

/**
 * M3 · 实例 Agent 的环境变量（部署时注入）：
 *   终端地址 + 实例 id + 通道密钥明文 —— 实例侧 `server/agent.cjs` 据此注册与心跳（出站）。
 * 任一缺失返回 {}（实例照常运行，只是不接入终端 —— 等价独立部署）。
 */
function agentEnvOf(inst) {
  const key = inst && inst.channel_key_enc ? decrypt(inst.channel_key_enc) : null;
  if (!inst || !inst.id || !key) return {};
  let base = '';
  try { base = require('./config.cjs').publicBaseUrl(); } catch { base = ''; }
  if (!base) return {};
  return {
    JAI_TERMINAL_URL: base,
    JAI_INSTANCE_ID: String(inst.id),
    JAI_CHANNEL_KEY: key,
  };
}

module.exports = { encrypt, decrypt, adminEnvOf, agentEnvOf, SECRET_FILE };
