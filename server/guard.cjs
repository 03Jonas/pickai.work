/**
 * pickai.work · 共享后端 · 鉴权 / 限流守卫（零依赖）
 *
 * 把「取用户 → 判失败 → 发响应」三步收敛成一次调用：原先 index.cjs 里有 53 处
 * 重复的两行样板，且错误码不统一（requireAuth 失败有的写 401、有的写 a.status）。
 *
 * 用法：
 *   const a = guard(req, res, 'auth');          // 任意登录用户
 *   if (!a.ok) return;                           // 失败响应已发出，直接返回
 *   a.user / a.payload                           // 成功
 *
 *   const a = guard(req, res, 'admin');          // 平台管理员
 *   const a = guard(req, res, 'menu:words');     // 指定菜单权限
 *
 *   if (!rateLimit(req, res, { bucket: 'login', limit: 10, windowMs: 60_000, label: '登录尝试' })) return;
 *
 * 注意：require 必须带 .cjs 后缀（项目硬规范）；改本文件后需重启 3101 才生效。
 */
const auth = require('./auth.cjs');
const admin = require('./admin-api.cjs');
const rl = require('./rate-limit.cjs');
const { sendJson } = require('./http-kit.cjs');

/**
 * 鉴权守卫。
 * @param {string} spec 'auth' | 'admin' | 'menu:<menuKey>'
 * @returns {{ok:true, user:object, payload?:object} | {ok:false}} 失败时响应已发出
 */
function guard(req, res, spec = 'auth') {
  let a;
  if (spec === 'auth') {
    a = auth.requireAuth(req);
  } else if (spec === 'admin') {
    a = admin.requireAdmin(req);
  } else if (typeof spec === 'string' && spec.startsWith('menu:')) {
    a = admin.requireMenu(req, spec.slice(5));
  } else {
    throw new Error(`[guard] 未知鉴权类型：${spec}`);
  }

  if (!a.ok) {
    sendJson(res, { error: a.error }, a.status || 401);
    return { ok: false };
  }
  // M-⑥（2026-10-11）token 滑动续期：`requireAuth` 在临近过期时会重签一个 token，
  // 这里统一用响应头下发（前端 shared/api 静默替换本地 token，用户无感）。
  // 放在 guard 里 = 所有受保护路由自动获得续期，无需逐路由改动。
  if (a.renewed) {
    try { res.setHeader('X-Renewed-Token', a.renewed); } catch { /* 响应头已发出等异常场景，忽略 */ }
  }
  return a;
}

/**
 * 限流守卫：超限则发 429 并返回 false。
 * @param {object} opts { bucket, key?, limit, windowMs, label? }
 *   bucket 限流桶名；key 默认取客户端 IP（已登录场景可传 user.id 按账号限流）
 * @returns {boolean} true = 放行
 */
function rateLimit(req, res, { bucket, key, limit, windowMs, label = '操作' }) {
  const id = key || rl.clientIp(req);
  const gate = rl.check(`${bucket}:${id}`, limit, windowMs);
  if (!gate.ok) {
    sendJson(res, { error: `${label}过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
    return false;
  }
  return true;
}

module.exports = { guard, rateLimit };
