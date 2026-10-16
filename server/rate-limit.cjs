/**
 * pickai.work · 内存速率限制（零依赖，单机）
 *
 * 用途：登录 / 注册 / 发码 / 绑定 Key / 触发构建 等端点防爆破与刷量。
 * 算法：滑动窗口（每 key 保留命中时间戳），超限返回 retryAfterMs。
 * 边界：进程内存，重启清零；多实例部署需换 Redis（当前单机生产够用）。
 */
const store = new Map(); // key -> number[]

/**
 * 记录一次命中并判断是否超限。
 * @param {string} key - 限流键（如 `login:1.2.3.4`）
 * @param {number} limit - 窗口内允许的最大次数
 * @param {number} windowMs - 窗口长度（毫秒）
 * @returns {{ok:boolean, remaining:number, retryAfterMs:number}}
 */
function check(key, limit, windowMs) {
  const t = Date.now();
  let list = store.get(key);
  if (!list) { list = []; store.set(key, list); }
  // 丢弃窗口外的时间戳
  let i = 0;
  while (i < list.length && t - list[i] >= windowMs) i++;
  if (i) list.splice(0, i);
  if (list.length >= limit) {
    return { ok: false, remaining: 0, retryAfterMs: Math.max(0, windowMs - (t - list[0])) };
  }
  list.push(t);
  return { ok: true, remaining: limit - list.length, retryAfterMs: 0 };
}

/**
 * 取客户端 IP（安全 P0 · H-1）
 *
 * ⚠️ X-Forwarded-For 是**客户端可以自行设置**的请求头。直接采信它 = 限流可被绕过：
 *    攻击者每次请求换一个假 IP，限流键永不累积 → 登录可无限爆破、发码可无限轰炸。
 *
 * 因此：
 *  - 默认（未显式开 JAI_TRUST_PROXY）**完全忽略**代理头，一律用 socket 真实地址；
 *  - 仅当确实部署在可信反代（Nginx）之后并设置 `JAI_TRUST_PROXY=1` 时才采信代理头，
 *    且取 **最后一段**（可信代理追加的那段），而不是最左（攻击者可控）那一段。
 *  - 优先 `X-Real-IP`：Nginx 用 `proxy_set_header X-Real-IP $remote_addr` 会**覆盖**客户端值，
 *    比 XFF 更不易被伪造（即使 Nginx 仍用 $proxy_add_x_forwarded_for 也不受影响）。
 */
function clientIp(req) {
  const sock = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (process.env.JAI_TRUST_PROXY !== '1') return sock;
  const real = String(req.headers['x-real-ip'] || '').trim();
  if (real) return real;
  const parts = String(req.headers['x-forwarded-for'] || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : sock;
}

// 定期清理过期桶，防内存泄漏（unref 不阻塞进程退出）
const timer = setInterval(() => {
  const t = Date.now();
  for (const [k, list] of store) {
    let i = 0;
    while (i < list.length && t - list[i] >= 10 * 60_000) i++;
    if (i) list.splice(0, i);
    if (!list.length) store.delete(k);
  }
}, 60_000);
if (timer.unref) timer.unref();

module.exports = { check, clientIp };
