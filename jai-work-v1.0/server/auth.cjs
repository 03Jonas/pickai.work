/**
 * JAI-work · 鉴权模块（零依赖，node:crypto）
 * 职责：
 *   hashPassword / verifyPassword —— scrypt 哈希
 *   createToken / verifyToken —— 无状态 token（HMAC 签名，server 持有密钥）
 *   requireAuth(req) —— 从 Authorization: Bearer <token> 解析出用户
 * 边界：MVP 单机版，token 不过期管理（刷新=重登）；密钥进程内生成，重启后旧 token 失效
 *       （可接受——SaaS 化时换正式会话存储）
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');

// 进程内密钥（重启即变 → 旧 token 失效，MVP 可接受）
const SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 7 * 24 * 3600 * 1000; // 7 天

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [salt, hash] = String(stored).split(':');
    const calc = crypto.scryptSync(String(password), salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

function createToken(userRow) {
  const payload = {
    uid: userRow.id,
    username: userRow.username,
    role: userRow.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  try {
    const [body, sig] = String(token).split('.');
    const calc = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(calc))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** 从请求头取用户：req.headers.authorization: Bearer xxx → { ok, user, error } */
function requireAuth(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = verifyToken(token);
  if (!payload) return { ok: false, error: '未登录或登录已过期' };
  const user = db.findUserById(payload.uid);
  if (!user) return { ok: false, error: '用户不存在' };
  if (user.status !== 'active') return { ok: false, error: '账号已停用' };
  return { ok: true, user, payload };
}

/**
 * 种子管理员（仅当 users 表为空时创建）。
 * 口令可用环境变量覆盖（生产部署务必设置）：JAI_ADMIN_USER / JAI_ADMIN_PASS，
 * 默认 admin/<weak-default-pwd> 仅用于本地开发。
 */
function ensureAdminSeed() {
  if (db.listUsers().length > 0) return;
  const username = process.env.JAI_ADMIN_USER || 'admin';
  const password = process.env.JAI_ADMIN_PASS || '<weak-default-pwd>';
  db.saveUser({
    id: `u_${Date.now().toString(36)}`,
    username,
    password_hash: hashPassword(password),
    nickname: '平台管理员',
    role: 'admin',
    status: 'active',
    created_at: new Date().toISOString(),
  });
  const hint = process.env.JAI_ADMIN_PASS ? '' : '（默认密码，请尽快在中台修改或设 JAI_ADMIN_PASS）';
  console.log(`[auth] 已创建种子管理员 ${username}${hint}`);
}

module.exports = {
  hashPassword, verifyPassword, createToken, verifyToken,
  requireAuth, ensureAdminSeed, db,
};
