/**
 * pickai.work · 凭证加解密（零依赖，node:crypto）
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
const { DATA_DIR } = require('./paths.cjs');
const SECRET_FILE = path.join(DATA_DIR, '.secret');

function loadSecret() {
  try {
    const s = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (s) return s;
  } catch { /* 不存在则创建 */ }
  const s = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
    // L-②：首次创建即 0600（mode 仅对新建文件生效；老文件由 harden.cjs 启动时收紧）
    fs.writeFileSync(SECRET_FILE, s, { encoding: 'utf8', mode: 0o600 });
  } catch { /* 只读环境退回进程内随机 */ }
  return s;
}

const KEY = crypto.scryptSync(loadSecret(), 'jai-keyvault-v1', 32);
// URL 签名密钥（与加密密钥做域分离，避免同一密钥跨用途）
const SIGN_KEY = crypto.scryptSync(loadSecret(), 'jai-url-sign-v1', 32);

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

/**
 * 为「不可枚举资源名」生成签名（HMAC-SHA256 → base64url 前 32 字符）。
 *
 * 用途（安全 N-1）：工单附件与品牌图片共用公开静态目录 `/api/uploads`，无法整体加鉴权
 * （前端以 `<a href>` / `<img src>` 直链引用，带不了 Authorization 头）。改为「签名放行」：
 * 服务端签发 URL 时附 `?sig=`，读取时校验 —— 未持有签名者（含未登录枚举文件名）一律拒绝。
 * 签名与时间无关（长期有效）：分享完整 URL 即等同分享该文件，符合工单附件语义。
 */
function signName(name) {
  return crypto.createHmac('sha256', SIGN_KEY).update(String(name)).digest('base64url').slice(0, 32);
}

/** 恒定时间校验签名（长度不符直接 false，避免 timingSafeEqual 抛错） */
function verifyName(name, sig) {
  const expect = signName(name);
  const got = String(sig || '');
  if (got.length !== expect.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(got)); } catch { return false; }
}

module.exports = { encrypt, decrypt, isEncrypted, signName, verifyName };
