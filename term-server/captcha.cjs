/**
 * 终端管理平台 · 图形验证码（零依赖，**与 v1.0 `server/captcha.cjs` 同构**）
 *
 * 生成：随机 4 位字符 → 内联 SVG（逐字符随机旋转/偏移/配色 + 干扰线 + 噪点）；
 * 校验：一次性消费，5 分钟有效；内存 Map 存储，生成时顺带惰性清理过期项。
 *
 * ⚠️ 为什么在 term-server 内自带一份而不是 require v1.0：
 *    term-server **必须自包含**（独立交付/部署时 v1.0 目录不存在）——
 *    与 `mail.cjs`（零依赖 SMTP）同一个理由。
 *
 * 用途（2026-10-14 起）：终端登录接口强制校验 —— 配合 `auth.cjs` 的失败锁定（同 IP+账号 5 次锁 10 分钟）。
 * ⚠️ 终端是**控制平面**，故**只加图形验证码**，不提供邮箱验证码登录 / 忘记密码
 *    （那会让「邮箱安全性 = 平台安全上限」）。
 */
const crypto = require('node:crypto');

const TTL_MS = 5 * 60 * 1000;
// 去掉易混淆字符（0/O、1/I/L）
const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const COLORS = ['#334155', '#B91C1C', '#1D4ED8', '#047857', '#7C3AED', '#B45309'];

/** @type {Map<string, {text: string, expires: number}>} */
const store = new Map();

function sweep() {
  const now = Date.now();
  for (const [k, v] of store) {
    if (now > v.expires) store.delete(k);
  }
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function buildSvg(text) {
  const W = 128;
  const H = 44;
  const chars = text.split('');
  const step = (W - 24) / chars.length;
  const glyphs = chars.map((ch, i) => {
    const x = 12 + step * i + step / 2 + rand(-2, 2);
    const y = H / 2 + 8 + rand(-3, 3);
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const size = rand(24, 29).toFixed(1);
    const rot = rand(-24, 24).toFixed(1);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" font-weight="700" `
      + `font-family="Georgia, 'Times New Roman', serif" fill="${color}" `
      + `text-anchor="middle" transform="rotate(${rot} ${x.toFixed(1)} ${y.toFixed(1)})">${ch}</text>`;
  }).join('');
  // 干扰线：两条折线 + 六个噪点
  const line = (n) => {
    let d = `M ${rand(0, 20).toFixed(0)} ${rand(6, H - 6).toFixed(0)}`;
    for (let i = 0; i < n; i += 1) d += ` L ${rand(20 + (i * (W - 40)) / n, 20 + ((i + 1) * (W - 40)) / n).toFixed(0)} ${rand(6, H - 6).toFixed(0)}`;
    return `<path d="${d}" fill="none" stroke="${COLORS[Math.floor(Math.random() * COLORS.length)]}" stroke-width="1" opacity="0.45"/>`;
  };
  const dots = Array.from({ length: 6 }, () => (
    `<circle cx="${rand(4, W - 4).toFixed(0)}" cy="${rand(4, H - 4).toFixed(0)}" r="${rand(0.8, 1.6).toFixed(1)}" `
    + `fill="${COLORS[Math.floor(Math.random() * COLORS.length)]}" opacity="0.5"/>`
  )).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<rect width="${W}" height="${H}" rx="8" fill="#EEF1F5"/>`
    + line(3) + line(3) + dots + glyphs + '</svg>';
}

/** 生成新验证码：返回 { id, svg, text }（text 仅供测试钩子/开发模式，HTTP 层决定是否下发） */
function generate() {
  sweep();
  let text = '';
  for (let i = 0; i < 4; i += 1) text += CHARS[Math.floor(Math.random() * CHARS.length)];
  const id = crypto.randomBytes(16).toString('hex');
  store.set(id, { text, expires: Date.now() + TTL_MS });
  return { id, svg: buildSvg(text), text };
}

/** 校验并消费（一次性）：正确 → { ok:true }；否则 { ok:false, error } */
function verify(id, text) {
  const key = String(id || '');
  const rec = store.get(key);
  if (!rec) return { ok: false, error: '图形验证码已失效，请点击图片刷新后重试' };
  store.delete(key); // 无论对错一次性作废
  if (Date.now() > rec.expires) return { ok: false, error: '图形验证码已过期，请刷新后重试' };
  if (String(text || '').trim().toUpperCase() !== rec.text) {
    return { ok: false, error: '图形验证码不正确' };
  }
  return { ok: true };
}

/** 仅测试用：窥视未消费验证码的文本 / 直取存储（模拟过期等） */
function _peek(id) {
  return store.get(String(id))?.text || null;
}

module.exports = { generate, verify, _peek, _store: store };
