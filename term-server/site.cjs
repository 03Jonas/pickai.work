/**
 * pickai.work V2.2 · 终端 · 平台官网配置（**终端独占**）
 *
 * 职责：官网「设计」的 存 / 取 / 启用 / 复制 / 删除 + **公开只读投影**。
 * 设计文档：docs/02-技术方案/28-平台官网配置模块（终端）设计.md
 *
 * 边界（刻意为之）：
 *   · **不做字段级 schema 校验** —— 那是前端 `shared/site/site-schema.js` 的职责（唯一权威源）。
 *     `term-server` 必须**自包含**（不 require v1.0 / shared 的模块），否则发布包要额外带 shared、
 *     且形成跨模块系统耦合（V2.1 发布包只打 term-server + terminal + tools）。
 *   · 服务端只做**安全兜底**：体积上限 + 递归剥离危险 HTML（脚本容器 / 事件属性 / 危险协议）。
 *
 * 业务规则：
 *   · **同一时刻只有一套设计启用**（唯一 active，见 db.activateSiteConfig）
 *   · **启用中的设计不可删**（先启用别的）→ 避免线上官网突然空白
 *   · **保存不改启用状态**（草稿编辑不会误换线上）
 *   · 公开接口只输出 active 那套的 config
 */
const db = require('./db.cjs');
const logger = require('./logger.cjs');

/** 单份 config 的体积上限（单页官网，512KB 足够） */
const MAX_CONFIG_BYTES = 512 * 1024;
/** 设计名长度上限 */
const MAX_NAME = 60;
/** 单个字符串字段长度上限 */
const MAX_STR = 40000;

// ---------------------------------------------------------------------------
// 安全兜底：递归剥离危险 HTML
// ---------------------------------------------------------------------------
const PAIR_RE = /<\s*(script|style|iframe|object|embed|form)\b[\s\S]*?<\s*\/\s*\1\s*>/gi;
const TAG_RE = /<\s*\/?\s*(script|style|iframe|object|embed|form|link|meta|base)\b[^>]*?>/gi;
const ANY_TAG_RE = /<[^>]*>/g;
const EVENT_RE = /\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const PROTO_RE = /\b(href|src|xlink:href)\s*=\s*("|')?\s*(?:javascript|vbscript)\s*:[^"'>\s]*/gi;

/** 剥离危险内容（普通文本不受影响） */
function stripDanger(str) {
  return String(str)
    .replace(PAIR_RE, '')
    .replace(TAG_RE, '')
    .replace(ANY_TAG_RE, (tag) => tag.replace(EVENT_RE, '').replace(PROTO_RE, '$1="#removed"'));
}

/** 递归清理任意 JSON 值（数组结构保持不变；超深层级截断） */
function sanitize(v, depth = 0) {
  if (typeof v === 'string') return stripDanger(v.length > MAX_STR ? v.slice(0, MAX_STR) : v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 12) return null;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => sanitize(x, depth + 1));
  const out = {};
  for (const k of Object.keys(v).slice(0, 80)) out[k] = sanitize(v[k], depth + 1);
  return out;
}

/** config 体检 + 清理；返回 { ok, config } | { ok:false, status, error } */
function safeConfig(raw) {
  if (raw === undefined || raw === null) return { ok: true, config: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, status: 400, error: 'config 必须是对象' };
  }
  const clean = sanitize(raw);
  let json;
  try { json = JSON.stringify(clean); } catch { return { ok: false, status: 400, error: 'config 无法序列化' }; }
  if (json.length > MAX_CONFIG_BYTES) {
    return { ok: false, status: 413, error: `官网配置过大（上限 ${Math.round(MAX_CONFIG_BYTES / 1024)}KB）` };
  }
  return { ok: true, config: clean };
}

// ---------------------------------------------------------------------------
// 管理侧
// ---------------------------------------------------------------------------

/** 设计列表（不含 config 本体） */
/** 页面列表（不含 config 本体） */
function listSites() {
  return { ok: true, sites: db.listSiteConfigs() };
}

/** 单个设计（含 config） */
function getSite(id) {
  const s = db.getSiteConfig(id);
  if (!s) return { ok: false, status: 404, error: '设计不存在' };
  return { ok: true, site: s };
}

/** 新建 / 保存 */
function saveSite(body) {
  const b = body && typeof body === 'object' ? body : {};
  const name = String(b.name || '').trim().slice(0, MAX_NAME);
  if (!name) return { ok: false, status: 400, error: '请填写设计名称' };
  if (b.id && !db.getSiteConfig(b.id)) return { ok: false, status: 404, error: '设计不存在' };

  const c = safeConfig(b.config);
  if (!c.ok) return c;

  const site = db.saveSiteConfig({ id: b.id, name, config: c.config });
  logger.info('官网设计已保存', { id: site.id, name, home: site.isActive });
  return { ok: true, site };
}

/** 设为**首页**（唯一 active）：事务内先清全部再置该条 */
function activateSite(id) {
  const s = db.activateSiteConfig(id);
  if (!s) return { ok: false, status: 404, error: '设计不存在' };
  logger.info('官网页面已设为首页', { id: s.id, name: s.name });
  return { ok: true, site: s };
}

/** 删除（⚠️ 启用中的不可删） */
function removeSite(id) {
  const s = db.getSiteConfig(id);
  if (!s) return { ok: false, status: 404, error: '页面不存在' };
  // ⚠️ is_active 在 V2.2 起语义 = **首页**：首页不能删（删了官网根路径就没内容了）
  if (s.isActive) {
    return { ok: false, status: 409, error: '这是当前首页，请先把别的页面设为首页再删除' };
  }
  db.deleteSiteConfig(id);
  logger.info('官网设计已删除', { id });
  return { ok: true };
}

/** 复制（副本不启用） */
function duplicateSite(id) {
  const s = db.duplicateSiteConfig(id);
  if (!s) return { ok: false, status: 404, error: '设计不存在' };
  return { ok: true, site: s };
}

// ---------------------------------------------------------------------------
// 公开侧（未登录可读 —— 平台官网静态站用）
// ---------------------------------------------------------------------------

/**
 * 当前启用的官网配置。
 * ⚠️ 只输出「启用那套」的 config；没有任何启用设计 → `config: null`（静态站自行兜底/占位）。
 * ⚠️ 不复述内部元信息（创建时间 / 其他设计数量等一律不出现在公开响应里）。
 */
/** 官网首页（is_active = 1 那一页）；没有 → config: null（静态站自行兜底/占位） */
function publicSite() {
  const s = db.getActiveSiteConfig();
  if (!s) return { ok: true, name: '', config: null, updatedAt: null };
  return { ok: true, name: s.name, config: s.config, updatedAt: s.updatedAt };
}

/** 按设计 id 取某一页（官网 `?p=<id>` 用；一套设计 = 一个单页）；不存在 → config: null */
function publicSiteById(id) {
  const s = db.getSiteConfig(id);
  if (!s) return { ok: true, id: '', name: '', config: null, updatedAt: null };
  return { ok: true, id: s.id, name: s.name, config: s.config, updatedAt: s.updatedAt };
}

module.exports = {
  listSites, getSite, saveSite, activateSite, removeSite, duplicateSite,
  publicSite, publicSiteById,
  // 便于单测
  stripDanger, safeConfig, MAX_CONFIG_BYTES,
};
