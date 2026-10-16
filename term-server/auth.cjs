/**
 * pickai.work V2.0 · 终端管理平台 · 鉴权（零依赖，node:crypto）
 *
 * 与 v1.0 `server/auth.cjs` **同一套安全口径**（scrypt 哈希 / HMAC 无状态 token / 口令指纹 /
 * 24h TTL + 滑动续期 / 生产不回落弱口令），但**独立实现**——终端平台要能独立部署。
 *
 * 差异：终端平台**不分角色**（用户已定盘：单管理员），故 token 不带 role；
 *       它持有授权签发私钥，因此「必须登录」这条比 v1.0 更硬。
 *
 * 密钥：data/.secret（首次生成写入，权限 0600；重启复用 → 旧 token 不失效）
 * ⚠️ .secret 与 keys/（签发私钥）都必须备份；改本文件后需重启终端后端。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const logger = require('./logger.cjs');

// ---- 服务端签名密钥（持久化，避免重启后全员掉线）----
const SECRET_FILE = path.join(db.DATA_DIR, '.secret');
let SECRET;
try {
  SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  if (!SECRET) throw new Error('empty');
} catch {
  SECRET = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(SECRET_FILE, SECRET, { encoding: 'utf8', mode: 0o600 }); } catch { /* 只读环境退回进程内随机 */ }
}

// token：24 小时 TTL + 滑动续期（剩余不足一半时重签，活跃用户永不掉线）
const TOKEN_TTL_MS = 24 * 3600 * 1000;
const TOKEN_RENEW_AFTER_MS = TOKEN_TTL_MS / 2;

// ---- 口令哈希（scrypt）----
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

/** 口令指纹：由 password_hash 派生 → **改密后旧 token 立即失效**（无需新增列） */
function pwFingerprint(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);
}

/** 密码强度：至少 8 位，且同时包含字母和数字（与 v1.0 同口径） */
function checkPasswordStrength(pwd) {
  const s = String(pwd || '');
  if (s.length < 8 || !/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) {
    return { ok: false, error: '密码需至少 8 位，且同时包含字母和数字' };
  }
  return { ok: true };
}

// ---- token ----
function createToken(account) {
  const payload = {
    uid: account.id,
    username: account.username,
    pv: pwFingerprint(account.password_hash),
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

/** 从请求头解析登录态：→ { ok, user?, payload?, renewed?, error? } */
function requireAuth(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = verifyToken(token);
  if (!payload) return { ok: false, error: '未登录或登录已过期' };
  const account = db.findTerminalAccountById(payload.uid);
  if (!account) return { ok: false, error: '账号不存在' };
  if (account.status !== 'active') return { ok: false, error: '账号已停用' };
  if (payload.pv && payload.pv !== pwFingerprint(account.password_hash)) {
    return { ok: false, error: '登录状态已失效，请重新登录' };
  }
  const out = { ok: true, user: publicAccount(account), payload };
  if (payload.exp - Date.now() < TOKEN_RENEW_AFTER_MS) {
    try { out.renewed = createToken(account); } catch { /* 续期失败不影响本次请求 */ }
  }
  return out;
}

/** 对外输出：绝不带 password_hash */
function publicAccount(a) {
  if (!a) return null;
  return {
    id: a.id, username: a.username, nickname: a.nickname || null,
    email: a.email || null, status: a.status, last_login_at: a.last_login_at || null,
    created_at: a.created_at,
  };
}

// ---- 登录限流（内存桶：按 IP + 用户名，防爆破）----
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const loginFails = new Map(); // key -> { n, until }

/**
 * 客户端 IP（登录 / 注册限流的计数键）。
 *
 * ⚠️ 安全审计 2026-10-14 · M-3：**只在「请求来自本机回环（即经 nginx 反代）」或显式
 *    `JAI_TRUST_PROXY=1` 时才采信 `X-Forwarded-For`**。否则直连终端后端（绕过 nginx）的
 *    客户端可自带伪造 XFF 头 → 每次换一个假 IP → 限流形同虚设。
 *    v1.0 的 `rate-limit.cjs` 早已有此开关，此处补齐同类防护。
 */
function clientIp(req) {
  const direct = String((req.socket && req.socket.remoteAddress) || '');
  const isLoopback = direct === '127.0.0.1' || direct === '::1' || direct === '::ffff:127.0.0.1';
  if (process.env.JAI_TRUST_PROXY === '1' || isLoopback) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return direct || 'unknown';
}

function loginBlocked(ip, username) {
  const key = `${ip}|${String(username || '').toLowerCase()}`;
  const rec = loginFails.get(key);
  if (!rec) return { blocked: false };
  if (Date.now() > rec.until) { loginFails.delete(key); return { blocked: false }; }
  if (rec.n >= LOGIN_MAX_FAILS) {
    const mins = Math.max(1, Math.ceil((rec.until - Date.now()) / 60000));
    return { blocked: true, error: `失败次数过多，请 ${mins} 分钟后再试` };
  }
  return { blocked: false };
}

function noteLoginFail(ip, username) {
  const key = `${ip}|${String(username || '').toLowerCase()}`;
  const rec = loginFails.get(key) || { n: 0, until: 0 };
  rec.n += 1;
  rec.until = Date.now() + LOGIN_WINDOW_MS;
  loginFails.set(key, rec);
}

function clearLoginFails(ip, username) {
  loginFails.delete(`${ip}|${String(username || '').toLowerCase()}`);
}

/** 登录：校验用户名 + 密码 → 签发 token */
function login({ username, password, ip }) {
  const name = String(username || '').trim();
  const pwd = String(password || '');
  if (!name || !pwd) return { ok: false, status: 400, error: '请填写账号和密码' };

  const blocked = loginBlocked(ip, name);
  if (blocked.blocked) return { ok: false, status: 429, error: blocked.error };

  const account = db.findTerminalAccountByUsername(name);
  // 账号不存在与密码错误返回同一句话（不泄露账号是否存在）
  if (!account || !verifyPassword(pwd, account.password_hash)) {
    noteLoginFail(ip, name);
    return { ok: false, status: 401, error: '账号或密码不正确' };
  }
  if (account.status !== 'active') return { ok: false, status: 403, error: '账号已停用' };

  clearLoginFails(ip, name);
  const saved = db.saveTerminalAccount({ ...account, last_login_at: new Date().toISOString() });
  return { ok: true, token: createToken(saved), user: publicAccount(saved) };
}

/** 自助改密：校验原密码 + 强度 → 新哈希（旧 token 随之失效） */
function changePassword(userId, oldPassword, newPassword) {
  const account = db.findTerminalAccountById(userId);
  if (!account) return { ok: false, status: 404, error: '账号不存在' };
  if (!verifyPassword(oldPassword, account.password_hash)) {
    return { ok: false, status: 400, error: '原密码不正确' };
  }
  const strong = checkPasswordStrength(newPassword);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (verifyPassword(newPassword, account.password_hash)) {
    return { ok: false, status: 400, error: '新密码不能与原密码相同' };
  }
  const saved = db.saveTerminalAccount({ ...account, password_hash: hashPassword(newPassword) });
  return { ok: true, user: publicAccount(saved), token: createToken(saved) };
}

// ---- 账号管理（终端平台多管理员；2026-10-14）----
// 终端账号**不分角色**（单管理员体系→多管理员）：所有账号权限相同，仅区分启用 / 停用。
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9_-]{3,32}$/;

/** 账号列表（对外裁剪，不含 password_hash） */
function listAccounts() {
  return db.listTerminalAccounts().map(publicAccount);
}

/** 新增账号 */
function createAccount({ username, password, nickname, email } = {}) {
  const name = String(username || '').trim();
  if (!USERNAME_RE.test(name)) {
    return { ok: false, status: 400, error: '账号需 3~32 位字母 / 数字 / 下划线 / 连字符' };
  }
  if (db.findTerminalAccountByUsername(name)) return { ok: false, status: 409, error: '该账号已存在' };
  const strong = checkPasswordStrength(password);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  const mail = String(email || '').trim();
  if (mail && !EMAIL_RE.test(mail)) return { ok: false, status: 400, error: '邮箱格式不正确' };

  const saved = db.saveTerminalAccount({
    id: `ta_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    username: name,
    password_hash: hashPassword(String(password)),
    nickname: String(nickname || '').trim() || null,
    email: mail || null,
    status: 'active',
    last_login_at: null,
    created_at: new Date().toISOString(),
  });
  logger.info('已新增终端账号', { username: name });
  return { ok: true, account: publicAccount(saved) };
}

/** 编辑账号（昵称 / 邮箱；**用户名不可改**——它是登录凭据与审计主体） */
function updateAccount(id, { nickname, email } = {}) {
  const cur = db.findTerminalAccountById(id);
  if (!cur) return { ok: false, status: 404, error: '账号不存在' };
  const mail = email === undefined ? cur.email : (String(email || '').trim() || null);
  if (mail && !EMAIL_RE.test(mail)) return { ok: false, status: 400, error: '邮箱格式不正确' };
  const saved = db.saveTerminalAccount({
    ...cur,
    nickname: nickname === undefined ? cur.nickname : (String(nickname || '').trim() || null),
    email: mail,
  });
  return { ok: true, account: publicAccount(saved) };
}

/**
 * 启用 / 停用。两条保护：
 *   ① 不能停用**当前登录**的账号（否则立刻把自己锁在外面）
 *   ② 不能把所有账号都停用（至少保留一个启用账号，避免彻底失联）
 */
function setAccountStatus(id, status, { operatorId } = {}) {
  const cur = db.findTerminalAccountById(id);
  if (!cur) return { ok: false, status: 404, error: '账号不存在' };
  const next = status === 'disabled' ? 'disabled' : 'active';
  if (next === cur.status) return { ok: true, account: publicAccount(cur) };

  if (next === 'disabled') {
    if (operatorId && String(operatorId) === String(id)) {
      return { ok: false, status: 400, error: '不能停用当前登录的账号' };
    }
    const actives = db.listTerminalAccounts().filter((a) => a.status === 'active');
    if (actives.length <= 1) {
      return { ok: false, status: 400, error: '至少需要保留一个启用状态的账号' };
    }
  }
  const saved = db.saveTerminalAccount({ ...cur, status: next });
  logger.warn('终端账号状态变更', { username: cur.username, status: next, by: operatorId || null });
  return { ok: true, account: publicAccount(saved) };
}

/** 重置他人密码（终端是可信管理环境，无需原密码；旧 token 因口令指纹变化自动失效） */
function resetAccountPassword(id, newPassword) {
  const cur = db.findTerminalAccountById(id);
  if (!cur) return { ok: false, status: 404, error: '账号不存在' };
  const strong = checkPasswordStrength(newPassword);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (verifyPassword(newPassword, cur.password_hash)) {
    return { ok: false, status: 400, error: '新密码不能与原密码相同' };
  }
  db.saveTerminalAccount({ ...cur, password_hash: hashPassword(String(newPassword)) });
  logger.warn('终端账号密码已被重置', { username: cur.username });
  return { ok: true };
}

// ---- 播种管理员（仅当表为空）----
/** 出厂占位符口令（部署模板里的默认值）必须当作「未设置」处理 */
const PLACEHOLDER_PASSWORD_RE = /^(change[_-]?me|placeholder|todo|your[_-]?password|__.+__|<.+>)/i;
function isPlaceholderPassword(v) {
  const s = String(v || '').trim();
  if (!s) return false;
  return PLACEHOLDER_PASSWORD_RE.test(s) || /CHANGE_ME/i.test(s);
}

/**
 * 解析种子口令（沿用 v1.0 H-6 口径）：
 *   非占位符的环境变量 → 用它；占位符 → 一律随机；完全未设 → 生产随机 / 开发 <weak-default-pwd>。
 */
function resolveSeedPassword({ isProd = false, envPass = '' } = {}) {
  const given = String(envPass || '');
  const placeholder = isPlaceholderPassword(given);
  if (given && !placeholder) return { password: given, generated: false, placeholder: false };
  if (placeholder) return { password: crypto.randomBytes(15).toString('base64url'), generated: true, placeholder: true };
  if (isProd) return { password: crypto.randomBytes(15).toString('base64url'), generated: true, placeholder: false };
  return { password: '<weak-default-pwd>', generated: false, placeholder: false };
}

function ensureAdminSeed() {
  if (db.listTerminalAccounts().length > 0) return;
  const username = process.env.JAI_TERM_ADMIN_USER || 'admin';
  const isProd = process.env.NODE_ENV === 'production' || process.env.JAI_PROD === '1';
  const { password, generated, placeholder } = resolveSeedPassword({
    isProd, envPass: process.env.JAI_TERM_ADMIN_PASS,
  });
  db.saveTerminalAccount({
    id: `ta_${Date.now().toString(36)}`,
    username,
    password_hash: hashPassword(password),
    nickname: '终端管理员',
    email: process.env.JAI_TERM_ADMIN_EMAIL || null,
    status: 'active',
    last_login_at: null,
    created_at: new Date().toISOString(),
  });
  if (generated) {
    logger.warn('============================================================');
    if (placeholder) logger.warn('JAI_TERM_ADMIN_PASS 是部署模板占位符，已按「未设置」处理');
    logger.warn('已生成随机终端管理员口令（请立即登录修改）：');
    logger.warn(`  账号：${username}`);
    logger.warn(`  密码：${password}`);
    logger.warn('============================================================');
  } else if (!process.env.JAI_TERM_ADMIN_PASS) {
    logger.info(`已创建终端管理员 ${username}（开发默认密码 <weak-default-pwd>，生产务必设 JAI_TERM_ADMIN_PASS）`);
  } else {
    logger.info(`已创建终端管理员 ${username}`);
  }
}

module.exports = {
  hashPassword, verifyPassword, pwFingerprint, checkPasswordStrength,
  createToken, verifyToken, requireAuth, publicAccount,
  login, changePassword, clientIp,
  ensureAdminSeed, resolveSeedPassword, isPlaceholderPassword,
  // 账号管理（2026-10-14）
  listAccounts, createAccount, updateAccount, setAccountStatus, resetAccountPassword,
};
