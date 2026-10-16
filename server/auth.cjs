/**
 * pickai.work · 鉴权模块（零依赖，node:crypto）
 * 职责：
 *   hashPassword / verifyPassword —— scrypt 哈希
 *   createToken / verifyToken —— 无状态 token（HMAC 签名，server 持有密钥）
 *   requireAuth(req) —— 从 Authorization: Bearer <token> 解析出用户
 * 边界：MVP 单机版，token 不过期管理（刷新=重登）；密钥持久化在 server/data/.secret，重启不失效
 *       （可接受——SaaS 化时换正式会话存储）
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const emailCode = require('./email-code.cjs');

// 密钥持久化：首次生成写入 server/data/.secret，重启复用 → 旧 token 不失效
// （09-30 踩坑：进程内随机 SECRET，每次重启 server 全员登录态失效，中台页面报「未登录或登录已过期」空白）
// 写入失败（只读盘等）退回进程内随机，行为与旧版一致
const SECRET_FILE = path.join(__dirname, 'data', '.secret');
let SECRET;
try {
  SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  if (!SECRET) throw new Error('empty');
} catch {
  SECRET = crypto.randomBytes(32).toString('hex');
  // L-②：首次创建即收紧为 0600（`mode` 仅对**新建**文件生效；已存在的老文件由 harden.cjs 启动时收紧）
  try { fs.writeFileSync(SECRET_FILE, SECRET, { encoding: 'utf8', mode: 0o600 }); } catch { /* 只读环境退回进程内随机 */ }
}
// M-⑥（2026-10-11）：7 天 → **24 小时** + **滑动续期**（活跃会话自动续，闲置 24h 才失效）。
// 缩短窗口的理由：token 无服务端撤销列表，泄露后的有效窗口即「最长 TTL」；
// 续期阈值取一半（剩余 < 12h 时重签），保证每天活跃一次的用户永不掉线。
const TOKEN_TTL_MS = 24 * 3600 * 1000;              // 24 小时
const TOKEN_RENEW_AFTER_MS = TOKEN_TTL_MS / 2;      // 剩余不足一半 → 滑动续期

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

/**
 * 口令指纹（M-⑥）：由 `password_hash` 派生，**改密后自动变化** → 旧 token 立即失效。
 * 用它当「token 版本」，无需新增 DB 列、无需数据迁移。
 */
function pwFingerprint(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);
}

/**
 * 签发 token（2026-10-15 · 三端账号独立管理）：
 * payload 带 `scope`（'console' 中台 / 'app' 用户端）→ requireAuth 按端寻址，
 * 中台 token 与用户端 token 彻底隔离（同名账号在两端各自存在、互不顶下线）。
 * @param {object} userRow 用户行（users 或 console_accounts；decConsole 已补 role='admin'）
 * @param {string} [scope] 'console' | 'app'（缺省按 userRow.role 推断：admin=console）
 */
function createToken(userRow, scope) {
  const sc = scope || (userRow && userRow.role === 'admin' ? 'console' : 'app');
  const payload = {
    uid: userRow.id,
    username: userRow.username,
    role: userRow.role,
    scope: sc,
    pv: pwFingerprint(userRow.password_hash), // M-⑥：口令指纹（改密即失效）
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
  // 按端寻址（2026-10-15）：token 带 scope → 只查本端表；旧 token 无 scope → 跨表兼容（24h 内自然淘汰）
  let user = null;
  if (payload.scope === 'console') {
    user = db.findConsoleAccount(payload.uid);
  } else if (payload.scope === 'app') {
    user = db.findEndUser(payload.uid);
  } else {
    user = db.findUserById(payload.uid);
  }
  if (!user) return { ok: false, error: '用户不存在' };
  if (user.status !== 'active') return { ok: false, error: '账号已停用' };
  // M-⑥：改密后旧 token 立即失效（payload.pv 与当前口令指纹不一致）。
  // 兼容：本次改造前签发的 token 无 pv → 放行（7 天内自然淘汰）；此后签发的均带 pv。
  if (payload.pv && payload.pv !== pwFingerprint(user.password_hash)) {
    return { ok: false, error: '登录状态已失效，请重新登录' };
  }
  const out = { ok: true, user, payload };
  // M-⑥ 滑动续期：剩余有效期不足一半 → 重新签发（由 guard.cjs 以 `X-Renewed-Token` 响应头下发，
  // 前端 shared/api 静默替换本地 token）。这样 TTL 可以短，而活跃用户不会被动掉线。
  if (payload.exp - Date.now() < TOKEN_RENEW_AFTER_MS) {
    try { out.renewed = createToken(user); } catch { /* 续期失败不影响本次请求 */ }
  }
  return out;
}

/**
 * 种子管理员（仅当 users 表为空时创建）。
 * 口令可用环境变量覆盖（生产部署务必设置）：JAI_ADMIN_USER / JAI_ADMIN_PASS，
 * 默认 admin/<weak-default-pwd> 仅用于本地开发。
 */
/**
 * 出厂占位符口令（部署模板 `jai-work-server.service` 的默认值）。
 * 这些值「非空」但显然不是真实口令 —— 必须当作**未设置**处理，
 * 否则运维漏改时管理员口令就是一个写在仓库里、公开已知的值（安全 P0 · H-6 残留）。
 */
const PLACEHOLDER_PASSWORD_RE = /^(change[_-]?me|placeholder|todo|your[_-]?password|__.+__|<.+>)/i;

function isPlaceholderPassword(v) {
  const s = String(v || '').trim();
  if (!s) return false;
  return PLACEHOLDER_PASSWORD_RE.test(s) || /CHANGE_ME/i.test(s);
}

/**
 * 解析种子管理员口令（安全 P0 · H-6）。
 * 生产环境（NODE_ENV=production / JAI_PROD=1）**绝不回落**到 <weak-default-pwd>：
 * 未设 JAI_ADMIN_PASS、或设的是**占位符**（如 CHANGE_ME_STRONG_PASSWORD）→ 随机生成 20 位强口令；
 * 开发环境保留 <weak-default-pwd> 便于本地联调。
 * 抽成纯函数便于测试。
 * @param {{isProd?:boolean, envPass?:string}} args
 * @returns {{password:string, generated:boolean, placeholder:boolean}}
 */
function resolveSeedPassword({ isProd = false, envPass = '' } = {}) {
  const given = String(envPass || '');
  const placeholder = isPlaceholderPassword(given);
  // ① 显式设置了**非占位符**口令 → 用它
  if (given && !placeholder) return { password: given, generated: false, placeholder: false };
  // ② **占位符**（如部署模板的 `CHANGE_ME_STRONG_PASSWORD`）→ **一律随机生成**，绝不回落 <weak-default-pwd>。
  //    安全复审 2026-10-11 H-A：原实现把占位符当作「未设置」后走 `isProd ? 随机 : <weak-default-pwd>`，
  //    而部署模板**并未设置** `NODE_ENV`/`JAI_PROD` → isProd=false → 生产首次上线即 `admin/<weak-default-pwd>`
  //    （仓库里公开已知的口令）。现在「占位符」不再依赖环境变量判定，任何环境都随机。
  if (placeholder) return { password: crypto.randomBytes(15).toString('base64url'), generated: true, placeholder: true };
  // ③ 完全未设置 → 生产随机；开发保留 <weak-default-pwd>（本地联调便利，且本机不对外）
  if (isProd) return { password: crypto.randomBytes(15).toString('base64url'), generated: true, placeholder: false };
  return { password: '<weak-default-pwd>', generated: false, placeholder: false };
}

function ensureAdminSeed() {
  // 三端账号独立：用户端 users 与中台 console_accounts 都空 → 才建种子中台管理员
  if (db.listEndUsers().length > 0 || db.listConsoleAccounts().length > 0) return;
  const username = process.env.JAI_ADMIN_USER || 'admin';
  const isProd = process.env.NODE_ENV === 'production' || process.env.JAI_PROD === '1';
  const { password, generated, placeholder } = resolveSeedPassword({ isProd, envPass: process.env.JAI_ADMIN_PASS });
  db.saveConsoleAccount({
    id: `u_${Date.now().toString(36)}`,
    username,
    email: process.env.JAI_ADMIN_EMAIL || 'admin@example.com', // 默认邮箱：解锁双重验证 / 任务通知依赖
    password_hash: hashPassword(password),
    nickname: '平台管理员',
    role: 'admin',
    status: 'active',
    created_at: new Date().toISOString(),
  });
  if (generated) {
    console.log('[auth] ============================================================');
    if (placeholder) {
      console.log('[auth] ⚠️ JAI_ADMIN_PASS 是部署模板占位符（如 CHANGE_ME_STRONG_PASSWORD），已按「未设置」处理。');
    }
    console.log('[auth] ⚠️ 生产模式未设置有效 JAI_ADMIN_PASS，已生成随机管理员口令：');
    console.log(`[auth]      账号：${username}`);
    console.log(`[auth]      密码：${password}`);
    console.log('[auth]    请立即登录中台修改，或在下次启动前设置 JAI_ADMIN_PASS。');
    console.log('[auth] ============================================================');
  } else if (!process.env.JAI_ADMIN_PASS) {
    console.log(`[auth] 已创建种子管理员 ${username}（开发默认密码 <weak-default-pwd>，生产务必设 JAI_ADMIN_PASS）`);
  } else {
    console.log(`[auth] 已创建种子管理员 ${username}`);
  }
}

/**
 * 存量库补填：主管理员（admin）邮箱为空 → 填默认 admin@example.com。
 * 幂等：只在为空时填充，管理员此后可自行改绑（改绑走验证码流程）。
 */
function ensureAdminEmail() {
  const admin = db.findConsoleAccountByUsername(process.env.JAI_ADMIN_USER || 'admin');
  if (admin && !String(admin.email || '').trim()) {
    db.saveConsoleAccount({ ...admin, email: process.env.JAI_ADMIN_EMAIL || 'admin@example.com' });
    console.log('[auth] 已为主管理员补填默认邮箱 admin@example.com（可在账号管理中改绑）');
  }
}

/**
 * 用户自助注册（邀请码制 + 邮箱验证码，S1.4-BYOK）。
 * 必填：用户名 / 邮箱 / 邮箱验证码 / 密码 / 邀请码。
 * 新注册用户 byok_required=1 —— 登录后必须绑定并验证自己的 API Key 才能使用；
 * 中台代开账号同样打标（2026-10-03 修正：用户端 AI 只走 BYOK，无 Key 即不可用，
 * 不打标会导致账号既不弹绑定门禁、又调不通模型）；仅中台账号（admin）不打标。
 * 顺序：预检邀请码 → 建用户 → 消费邀请码（竞态窗口极小，MVP 接受）。
 */
function registerUser({ username, email, code, password, inviteCode }) {
  const name = String(username || '').trim();
  const mail = String(email || '').trim().toLowerCase();
  const pwd = String(password || '');
  const vcode = String(code || '').trim();
  const code0 = String(inviteCode || '').trim();
  if (!name || name.length < 2 || name.length > 24) {
    return { ok: false, status: 400, error: '用户名必填（2-24 个字符）' };
  }
  if (!/^[\w\u4e00-\u9fa5-]+$/.test(name)) {
    return { ok: false, status: 400, error: '用户名仅支持中文、字母、数字、下划线和连字符' };
  }
  if (!emailCode.EMAIL_RE.test(mail)) {
    return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  }
  // L-①（2026-10-07）：注册口令与「改密 / 重置」**统一口径**（≥8 位且含字母和数字）。
  // 原先注册只要求 ≥6 位（可纯数字），比改密更松 → 等于给爆破留门，且同一平台两套规则易困惑。
  const strong = checkPasswordStrength(pwd);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (!vcode) {
    return { ok: false, status: 400, error: '请填写邮箱验证码' };
  }
  if (!code0) {
    return { ok: false, status: 400, error: '请填写邀请码（向平台或管理员获取）' };
  }
  if (db.findUserByUsername(name)) {
    return { ok: false, status: 409, error: '用户名已存在，请换一个' };
  }
  if (db.findUserByEmail(mail)) {
    return { ok: false, status: 409, error: '该邮箱已注册过账号' };
  }
  // 顺序：便宜的检查全部通过后再消费一次性验证码（预检邀请码不消费）
  const pre = db.consumeInvitePrecheck(code0);
  if (!pre.ok) return { ok: false, status: 400, error: pre.error };
  const vc = emailCode.verifyCode(mail, vcode);
  if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
  const user = {
    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    username: name,
    email: mail,
    password_hash: hashPassword(pwd),
    role: 'user',
    status: 'active',
    created_at: new Date().toISOString(),
    byok_required: 1,
    last_login_at: new Date().toISOString(), // 注册即登录，算首次登录
    // 分组：跟随所用邀请码绑定的分组；邀请码未绑定（或绑定的组已被删除）→ 归系统「未分组」组
    group_id: db.resolveUserGroupId(pre.groupId),
  };
  db.saveUser(user);
  db.consumeInvite(code0, name);
  return { ok: true, user: db.findUserByUsername(name) };
}

/** 密码强度：至少 8 位，且同时包含字母和数字 */
function checkPasswordStrength(pwd) {
  const s = String(pwd || '');
  if (s.length < 8 || !/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) {
    return { ok: false, error: '密码需至少 8 位，且同时包含字母和数字' };
  }
  return { ok: true };
}

/**
 * 登录用户自助修改密码：校验原密码 + 新密码强度，成功后返回更新后的用户行。
 * @param {string} scope 'console' 中台账号 | 'app' 用户端用户（按端查表、按端写回）
 */
function changePassword(userId, oldPassword, newPassword, scope = 'app') {
  const isConsole = scope === 'console';
  const user = isConsole ? db.findConsoleAccount(String(userId)) : db.findEndUser(String(userId));
  if (!user) return { ok: false, status: 404, error: '用户不存在' };
  if (!verifyPassword(oldPassword, user.password_hash)) {
    return { ok: false, status: 400, error: '原密码不正确，请重新输入' };
  }
  const strong = checkPasswordStrength(newPassword);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (verifyPassword(newPassword, user.password_hash)) {
    return { ok: false, status: 400, error: '新密码不能与原密码相同' };
  }
  const next = { ...user, password_hash: hashPassword(newPassword) };
  if (isConsole) db.saveConsoleAccount(next); else db.saveUser(next);
  return { ok: true, user: isConsole ? db.findConsoleAccount(String(userId)) : db.findEndUser(String(userId)) };
}

/**
 * 忘记密码（未登录场景）：邮箱 + 验证码 + 新密码。
 * 顺序遵循「便宜且非破坏性的检查全部通过，再消费一次性验证码」——
 *   邮箱格式 → 查用户（不存在明确报错）→ 状态 → 新密码强度 → 与原密码不同 → **最后验码**。
 * 强度与「修改密码」同口径（≥8 位且含字母+数字），避免同一平台两套密码规则。
 * @param {string} scope 'console' 中台 | 'app' 用户端（三端独立：同邮箱可两端各自重置）
 */
function resetPasswordByEmail(email, code, newPassword, scope = 'app') {
  const mail = String(email || '').trim().toLowerCase();
  if (!emailCode.EMAIL_RE.test(mail)) {
    return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  }
  const isConsole = scope === 'console';
  const user = isConsole ? db.findConsoleAccountByEmail(mail) : db.findUserByEmail(mail);
  if (!user) return { ok: false, status: 404, error: '该邮箱未注册' };
  if (user.status !== 'active') return { ok: false, status: 403, error: '账号已停用，请联系管理员' };
  const strong = checkPasswordStrength(newPassword);
  if (!strong.ok) return { ok: false, status: 400, error: strong.error };
  if (verifyPassword(newPassword, user.password_hash)) {
    return { ok: false, status: 400, error: '新密码不能与原密码相同' };
  }
  const vc = emailCode.verifyCode(mail, code, 'reset');
  if (!vc.ok) return { ok: false, status: vc.status || 400, error: vc.error };
  const next = { ...user, password_hash: hashPassword(newPassword) };
  if (isConsole) db.saveConsoleAccount(next); else db.saveUser(next);
  return { ok: true };
}

/** 可选鉴权：解析到用户就返回，否则 null（用于按用户过滤的公开接口，如 /api/meta） */
function optionalUser(req) {
  const a = requireAuth(req);
  return a.ok ? a.user : null;
}

module.exports = {
  hashPassword, verifyPassword, createToken, verifyToken, pwFingerprint,
  requireAuth, optionalUser, ensureAdminSeed, ensureAdminEmail, resolveSeedPassword, isPlaceholderPassword,
  registerUser, checkPasswordStrength, changePassword, resetPasswordByEmail, db,
};
