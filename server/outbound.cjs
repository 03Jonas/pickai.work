/**
 * pickai.work · 出站地址守卫（安全 P0 · H-4，零依赖）
 *
 * 背景：用户可自填 BYOK 的 apiBase（「自定义 OpenAI 兼容网关」）。若不校验，
 * 攻击者能拿平台当跳板探测内网服务、云元数据（169.254.169.254）等 → SSRF。
 *
 * 规则：只放行 http/https 且主机为**公网地址**的 URL；拒绝
 *   localhost / 回环 / 私有网段 / 链路本地 / CGNAT / 组播保留 / 内网域名后缀。
 * 做法：字面量 IP 直接判定；域名先 DNS 解析，再逐个校验解析结果（防域名指向内网）。
 *
 * 边界：
 *   - 仅校验「发起请求前」的地址；调用方不应跟随重定向到未校验地址；
 *   - 解析失败一律拒绝（宁严勿松）；
 *   - 自建内网网关的合法场景可设 JAI_ALLOW_PRIVATE_LLM=1 关闭本守卫。
 */
const dns = require('node:dns').promises;
const net = require('node:net');

/** IPv4 是否属于内网/保留网段（非法格式也按不安全处理） */
function isPrivateIPv4(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  if (a === 0) return true;                             // 0.0.0.0/8
  if (a === 10) return true;                            // 10.0.0.0/8
  if (a === 127) return true;                           // 回环
  if (a === 169 && b === 254) return true;              // 链路本地（含云元数据 169.254.169.254）
  if (a === 172 && b >= 16 && b <= 31) return true;     // 172.16.0.0/12
  if (a === 192 && b === 168) return true;              // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true;    // CGNAT 100.64.0.0/10
  if (a >= 224) return true;                            // 组播 / 保留
  return false;
}

/** IPv6 是否属于内网/保留网段 */
function isPrivateIPv6(ip) {
  const s = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (s === '::1' || s === '::') return true;
  if (s.startsWith('fe80')) return true;                // 链路本地
  if (/^f[cd]/.test(s)) return true;                    // fc00::/7 唯一本地
  if (s.startsWith('::ffff:')) return isPrivateIPv4(s.slice(7)); // IPv4 映射地址
  return false;
}

/** 内网/本机域名后缀（不给 DNS 机会） */
const BLOCKED_SUFFIX = ['.local', '.internal', '.localhost', '.home.arpa', '.lan', '.corp'];

/** 是否允许私网（自建内网网关的合法场景；默认关闭） */
function privateAllowed() {
  return process.env.JAI_ALLOW_PRIVATE_LLM === '1';
}

/**
 * 校验用户可控的出站地址。
 * @param {string} raw
 * @returns {Promise<{ok:true,url:string}|{ok:false,error:string}>}
 */
async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return { ok: false, error: 'API 地址格式不正确' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'API 地址仅支持 http/https 协议' };
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return { ok: false, error: 'API 地址缺少主机名' };
  if (privateAllowed()) return { ok: true, url: u.toString() };

  if (host === 'localhost' || BLOCKED_SUFFIX.some((s) => host.endsWith(s))) {
    return { ok: false, error: '不允许使用本机或内网域名作为 API 地址' };
  }
  if (net.isIP(host)) {
    const bad = net.isIPv4(host) ? isPrivateIPv4(host) : isPrivateIPv6(host);
    return bad
      ? { ok: false, error: '不允许使用内网 / 保留地址作为 API 地址（防内网探测）' }
      : { ok: true, url: u.toString() };
  }
  let addrs;
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    return { ok: false, error: '无法解析该 API 地址的域名，请检查是否正确' };
  }
  if (!addrs.length) return { ok: false, error: '无法解析该 API 地址的域名' };
  for (const a of addrs) {
    const bad = a.family === 4 ? isPrivateIPv4(a.address) : isPrivateIPv6(a.address);
    if (bad) return { ok: false, error: '该 API 地址解析到内网 / 保留地址，已拒绝（防内网探测）' };
  }
  return { ok: true, url: u.toString() };
}

/**
 * 同步版快速校验：只看字面量（协议 / localhost / 内网域名后缀 / 字面量 IP），不做 DNS 解析。
 * 用于「每次 LLM 调用」这类高频同步路径；绑定入口请用 async 的 assertPublicUrl（含 DNS 解析）。
 * @returns {boolean} true = 应拒绝
 */
function isBlockedUrlSync(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return true;
    if (host === 'localhost' || BLOCKED_SUFFIX.some((s) => host.endsWith(s))) return true;
    if (net.isIP(host)) return net.isIPv4(host) ? isPrivateIPv4(host) : isPrivateIPv6(host);
    return false;
  } catch { return true; }
}

module.exports = { assertPublicUrl, isBlockedUrlSync, isPrivateIPv4, isPrivateIPv6, privateAllowed };
