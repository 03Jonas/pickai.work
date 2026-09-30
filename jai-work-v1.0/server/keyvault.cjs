/**
 * JAI-work · 凭证加解密（零依赖，node:crypto）
 *
 * 用途：users.api_key（用户 BYOK）落库前加密，读取时解密，避免明文存储。
 * 算法：AES-256-GCM；密钥由 server/data/.secret 派生（与 auth.cjs 同源文件，重启不失效）。
 * 兼容：存量明文（无 'enc:v1:' 前缀）读取时原样返回 → 下次写入自动加密，灰度迁移无需停机。
 * 边界：密钥在磁盘 .secret（root 可读）；如需更强隔离，生产可改为环境变量 JAI_ENCRYPT_KEY。
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = 'enc:v1:';
const SECRET_FILE = path.join(__dirname, 'data', '.secret');

function loadSecret() {
  try {
    const s = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (s) return s;
  } catch { /* 不存在则创建 */ }
  const s = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
    fs.writeFileSync(SECRET_FILE, s, { encoding: 'utf8' });
  } catch { /* 只读环境退回进程内随机 */ }
  return s;
}

const KEY = crypto.scryptSync(loadSecret(), 'jai-keyvault-v1', 32);

function isEncrypted(v) {
  return typeof v === 'string' && v.startsWith(PREFIX);
}

/** 明文 → 'enc:v1:<iv>:<tag>:<ct>'；空值原样返回；已是密文不二次加密 */
function encrypt(plain) {
  if (plain == null) return null;
  const s = String(plain);
  if (!s) return '';
  if (isEncrypted(s)) return s;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ct = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + iv.toString('hex') + ':' + tag.toString('hex') + ':' + ct.toString('hex');
}

/** 密文 → 明文；非密文（存量明文）原样返回；解密失败返回 null（视为无效凭证） */
function decrypt(stored) {
  if (stored == null) return null;
  const s = String(stored);
  if (!s) return '';
  if (!isEncrypted(s)) return s;
  try {
    const parts = s.split(':'); // ['enc','v1', iv, tag, ct]
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(parts[2], 'hex'));
    decipher.setAuthTag(Buffer.from(parts[3], 'hex'));
    const pt = Buffer.concat([decipher.update(Buffer.from(parts[4], 'hex')), decipher.final()]);
    return pt.toString('utf8');
  } catch {
    return null;
  }
}

module.exports = { encrypt, decrypt, isEncrypted };
