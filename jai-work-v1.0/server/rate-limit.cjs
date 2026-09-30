/**
 * JAI-work · 内存速率限制（零依赖，单机）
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

/** 取客户端 IP：优先 X-Forwarded-For（Nginx 反代场景），否则 socket 地址 */
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || (req.socket && req.socket.remoteAddress) || 'unknown';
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
