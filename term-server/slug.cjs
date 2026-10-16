/**
 * 实例对外 slug（2026-10-14 定案 · 设计说明 §4）
 *
 * 定案口径：
 *   · **随机 = 8 位 Base32 去歧义**：字符集 31 个（排除 0/1/i/l/o —— 口头传达、手抄、截图最易混淆的 5 个）
 *     → 31⁸ ≈ 8529 亿组合；比「10 位纯数字」（100 亿）短 2 位且强约 85 倍
 *   · **允许客户自定义**（`a-z0-9-`，4~32 位，过保留字校验）
 *   · **不设「用完升位」**：31⁸ 远未到容量上限，碰撞只需唯一性校验失败后重生成
 *   · ⚠️ **slug 不是安全边界**（会被转发/进历史/进工单）——安全由认证 + 未知子域 444 + 限流承担
 *
 * 与内部 id（`inst-0001` 递增）解耦：授权文件与 Agent 通道都绑内部 id，
 * 改 slug 只更新 nginx map，不动数据、不动授权。
 */

const crypto = require('node:crypto');

/** 随机字符集（顺序固定，勿随意调整——已生成的历史 slug 依赖它） */
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
/** 随机长度（定案 8 位固定，不随实例数增长而升位） */
const RANDOM_LEN = 8;
/** 自定义 slug 的长度边界 */
const CUSTOM_MIN = 4;
const CUSTOM_MAX = 32;

/** 保留字：与顶层路径/系统角色冲突，任何实例都不可用 */
const RESERVED = new Set([
  'super', 'www', 'api', 'admin', 'mail', 'ns1', 'ns2', 'cdn', 'static', 'assets',
  'app', 'console', 'jaios', 'term', 'login', 'health', 'docs', 'about', 'help',
  'status', 'monitor', 'ops', 'test', 'dev', 'staging', 'prod',
  // 2026-10-15（第三版对外地址方案）：`os` = 终端子域；`u` = 官网用户端入口路径。
  // 二者虽不与实例子域直接冲突，但保留可**防混淆**，并为将来「平台级 u. / admin.」留位。
  'os', 'u',
]);

/** 随机生成 8 位 slug（密码学安全随机） */
function randomSlug(len = RANDOM_LEN) {
  const out = [];
  for (let i = 0; i < len; i += 1) {
    out.push(ALPHABET[crypto.randomInt(ALPHABET.length)]);
  }
  return out.join('');
}

/**
 * 规范化「客户自定义」输入。
 * @returns {{ok:true, slug:string} | {ok:false, error:string}}
 */
function normalizeCustom(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return { ok: false, error: '请填写自定义地址码（留空则自动生成）' };
  if (s.length < CUSTOM_MIN || s.length > CUSTOM_MAX) {
    return { ok: false, error: `地址码长度需在 ${CUSTOM_MIN}~${CUSTOM_MAX} 位` };
  }
  if (!/^[a-z0-9-]+$/.test(s)) {
    return { ok: false, error: '地址码只能使用小写字母、数字与连字符' };
  }
  if (/^-|-$/.test(s)) {
    return { ok: false, error: '地址码不能以连字符开头或结尾' };
  }
  if (RESERVED.has(s)) {
    return { ok: false, error: `「${s}」是系统保留字，请换一个` };
  }
  return { ok: true, slug: s };
}

module.exports = {
  ALPHABET, RANDOM_LEN, CUSTOM_MIN, CUSTOM_MAX, RESERVED,
  randomSlug, normalizeCustom,
};
