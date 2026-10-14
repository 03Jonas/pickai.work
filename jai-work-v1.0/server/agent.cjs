/**
 * JAI-work · 实例侧 Agent（V2.0 M3 · 配置下发通道）
 *
 * 职责（**全部出站**，实例不开任何入站端口）：
 *   1) 首次注册   POST /api/agent/register    instanceId + 通道密钥明文 → 身份确认
 *   2) 周期心跳   POST /api/agent/heartbeat   上报实际态 → 响应携带 pendingConfig（期望态有差异时）
 *   3) 应用期望态 菜单（只读同步）/ 品牌（只做默认，写一次）/ admin 模板（首建一次）/ 管理员重置
 *   4) 回执       POST /api/agent/apply-result 成功 → 终端标记「已应用版本」
 *
 * ⚠️ 独立部署（未接终端平台）时**不启动**：只有设置了 `JAI_TERMINAL_URL` 才启用。
 *    这样 v1.0 的既有部署（含生产）行为零变化。
 *
 * 环境变量：
 *   JAI_TERMINAL_URL     终端平台地址（如 https://term.example.com）；未设 = 不启用
 *   JAI_INSTANCE_ID      实例 id（终端注入）
 *   JAI_CHANNEL_KEY      通道密钥（终端注入；HS256 签名用）
 *   JAI_AGENT_INTERVAL_MS 心跳间隔（默认 60000，最小 15000）
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const logger = require('./logger.cjs');
const auth = require('./auth.cjs');
const license = require('./license.cjs'); // M4：授权文件落盘 + 状态上报

const TERMINAL_URL = String(process.env.JAI_TERMINAL_URL || '').trim().replace(/\/+$/, '');
const INTERVAL_MS = Math.max(15000, Number(process.env.JAI_AGENT_INTERVAL_MS) || 60000);
const TIMEOUT_MS = Math.max(3000, Number(process.env.JAI_AGENT_TIMEOUT_MS) || 10000);

// kv 键（实例本地状态；key 前缀 terminal: 便于排查）
const K_IDENTITY = 'terminal:identity';       // 终端地址 + 实例身份（env 缺省时的兜底）
const K_REGISTERED = 'terminal:registered_at';
const K_MENU_KEYS = 'terminal:menu_keys';     // 终端下发的启用菜单（JSON 数组）——套餐的「菜单开关」
const K_FEATURES = 'terminal:menu_features';  // 套餐下发的单功能按钮 { menu: ['optimize', ...] }（无此项 = 未接套餐，不限制）
const K_QUOTAS = 'terminal:quotas';           // 套餐下发的四类配额（maxUsers/maxInvites/maxWorkflows/maxConsoleAccounts；0 = 不限）
const K_PKG = 'terminal:package_id';          // 当前生效的套餐 id（仅用于展示）
const K_SOURCE = 'terminal:config_source';    // 'terminal' = 配置由终端接管（中台侧只读展示）
const K_BRAND_SEEDED = 'terminal:brand_seeded';         // 品牌「只做默认」：写一次即打标
const K_ADMIN_TPL = 'terminal:admin_template_applied';  // admin 模板：写一次即打标
const K_APPLIED = 'terminal:applied_version';           // 已应用的期望配置版本

let started = false;
let timer = null;
let busy = false;
let lastError = null;

/** 实例版本（instance 台账 / 心跳上报用） */
function instanceVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

/** 实例身份：env 优先，其次本地 kv（首次 register 成功后落库） */
function identity() {
  const inst = {
    url: TERMINAL_URL,
    instanceId: String(process.env.JAI_INSTANCE_ID || '').trim(),
    channelKey: String(process.env.JAI_CHANNEL_KEY || '').trim(),
  };
  if (!inst.instanceId || !inst.channelKey) {
    try {
      const raw = db.kvGet(K_IDENTITY);
      if (raw) {
        const saved = JSON.parse(raw) || {};
        inst.instanceId = inst.instanceId || String(saved.instanceId || '');
        inst.channelKey = inst.channelKey || String(saved.channelKey || '');
        inst.url = inst.url || String(saved.url || '');
      }
    } catch { /* 损坏按未保存处理 */ }
  }
  return inst;
}

// ---- 签名（与终端 `agent-api.cjs` 逐字节一致：instanceId\nts\nnonce\nsha256(raw)）----
function bodyHash(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}
function signBase(instanceId, ts, nonce, raw) {
  return [String(instanceId), String(ts), String(nonce), bodyHash(raw)].join('\n');
}

/** 出站请求：{ signed } 决定是否带签名头（register 用明文密钥，不签名） */
async function call(apiPath, bodyObj, { signed = true } = {}) {
  const id = identity();
  if (!id.url) return { status: 0, json: {}, error: '未配置 JAI_TERMINAL_URL' };
  const raw = JSON.stringify(bodyObj || {});
  const headers = { 'Content-Type': 'application/json' };
  if (signed) {
    if (!id.instanceId || !id.channelKey) return { status: 0, json: {}, error: '缺少实例身份（instanceId / channelKey）' };
    const ts = String(Date.now());
    const nonce = crypto.randomBytes(12).toString('hex');
    headers['X-Instance-Id'] = id.instanceId;
    headers['X-Timestamp'] = ts;
    headers['X-Nonce'] = nonce;
    headers['X-Signature'] = crypto.createHmac('sha256', id.channelKey)
      .update(signBase(id.instanceId, ts, nonce, raw)).digest('base64url');
  }
  const ctrl = new AbortController();
  const timerRef = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(id.url + apiPath, { method: 'POST', headers, body: raw, signal: ctrl.signal });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
    return { status: res.status, json };
  } catch (err) {
    return { status: 0, json: {}, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timerRef);
  }
}

// ---------------------------------------------------------------------------
// 期望态应用
// ---------------------------------------------------------------------------

/** 过滤空值（终端品牌大量字段为空 → 空值不能覆盖实例本地品牌） */
function nonEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === null || v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

/** 应用「期望配置」：菜单只读同步 / 品牌只做默认 / admin 模板首建一次 */
function applyConfig(payload, version) {
  if (!payload || typeof payload !== 'object') return false;

  // ① 菜单：以终端为准（只读同步）。写本地清单 + 来源标记（中台侧据此渲染「由终端管理」）
  if (Array.isArray(payload.menus)) {
    db.kvSet(K_MENU_KEYS, JSON.stringify(payload.menus.map(String)));
    db.kvSet(K_SOURCE, 'terminal');
  }

  // ①b 套餐：单功能按钮 + 四类配额（2026-10-14）
  //     有 packageId → 覆盖写；无 packageId（终端未挂套餐）→ 清空限制，回到「一律放行 / 不限」，
  //     避免残留旧套餐的约束把实例锁死。
  if (payload.packageId) {
    db.kvSet(K_PKG, String(payload.packageId));
    db.kvSet(K_FEATURES, JSON.stringify(payload.features || {}));
    db.kvSet(K_QUOTAS, JSON.stringify(payload.quotas || {}));
    logger.info('[agent] 已应用套餐配置', {
      packageId: payload.packageId,
      menus: Array.isArray(payload.menus) ? payload.menus.length : 0,
      features: payload.features || {},
      quotas: payload.quotas || {},
    });
  } else {
    db.kvDel(K_PKG);
    db.kvDel(K_FEATURES);
    db.kvDel(K_QUOTAS);
  }

  // ② 品牌：只做默认 —— **只在本地从未被终端播种过时写一次**，此后终端再改也不再同步
  //    （避免踩掉客户在实例里的本地自定义）
  const brand = nonEmpty(payload.brand);
  if (Object.keys(brand).length && !db.kvGet(K_BRAND_SEEDED)) {
    db.saveBrandSettings(brand);
    db.kvSet(K_BRAND_SEEDED, '1');
    logger.info('[agent] 品牌默认值已写入（只做一次，此后不再跟随终端）');
  }

  // ③ admin 模板：首建写一次（补邮箱等）。账号本身由 auth.ensureAdminSeed 在空表时创建。
  if (payload.adminTemplate && !db.kvGet(K_ADMIN_TPL)) {
    const tpl = payload.adminTemplate;
    const username = String(tpl.username || process.env.JAI_ADMIN_USER || 'admin');
    const admin = db.findUserByUsername(username);
    if (admin) {
      const email = tpl.email ? String(tpl.email).trim() : '';
      if (email && !String(admin.email || '').trim()) {
        db.saveConsoleAccount({ ...admin, email });
        logger.info('[agent] 已按终端模板补写管理员邮箱', { email });
      }
      db.setConsoleMustChange(admin.id, 1); // 首登强制改密
      db.kvSet(K_ADMIN_TPL, '1');
    }
  }

  db.kvSet(K_APPLIED, String(Number(version) || 0));
  db.kvSet(K_SOURCE, 'terminal');
  return true;
}

/** 应用「管理员密码重置」：改密 + 置首登强制改密 */
function applyAdminReset(reset) {
  const pw = String((reset && reset.password) || '');
  if (!pw) return false;
  const username = process.env.JAI_ADMIN_USER || 'admin';
  const admin = db.findUserByUsername(username);
  if (!admin) {
    logger.warn('[agent] 收到管理员重置指令，但实例内找不到该账号', { username });
    return false;
  }
  db.saveConsoleAccount({ ...admin, password_hash: auth.hashPassword(pw) });
  db.setConsoleMustChange(admin.id, 1);
  logger.warn('[agent] 已按终端指令重置管理员密码（首次登录需修改）', { username });
  return true;
}

/** 应用 M4 授权下发包：公钥（轮换）+ 授权文件（仅在 issuedAt 变化时落盘） */
function applyLicense(resp) {
  if (!resp) return false;
  let changed = false;
  if (resp.licensePubKey) {
    try { license.savePublicKey(resp.licensePubKey); } catch { /* 公钥写入失败不阻断 */ }
  }
  if (resp.license && resp.license.sig) {
    const cur = license.loadLicense();
    if (!cur || cur.issuedAt !== resp.license.issuedAt) {
      license.saveLicense(resp.license);
      changed = true;
      logger.info('[agent] 已更新授权文件', { expiresAt: resp.license.expiresAt });
    }
  }
  return changed;
}

/** 本实例当前**实际启用**的菜单（终端下发的清单；未下发 = 空数组 = 全量兜底） */
function effectiveMenuKeys() {
  try {
    const raw = db.kvGet(K_MENU_KEYS);
    if (!raw) return null; // null = 未接管 → 中台按全量展示（兼容独立部署）
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(String) : null;
  } catch {
    return null;
  }
}

/** 配置来源标记：'terminal' = 由终端管理（中台菜单 / 品牌页只读展示） */
function configSource() {
  return db.kvGet(K_SOURCE) || null;
}

/** 上报的「实际态」 */
function collectReport() {
  let licenseState = null;
  try { licenseState = license.status().state; } catch { licenseState = null; }
  return {
    version: instanceVersion(),
    adminEmail: (() => {
      const a = db.findUserByUsername(process.env.JAI_ADMIN_USER || 'admin');
      return a && a.email ? String(a.email) : null;
    })(),
    menus: effectiveMenuKeys() || [],
    configVersion: Number(db.kvGet(K_APPLIED) || 0),
    licenseState,
    health: { status: 'ok', pid: process.pid, uptimeSec: Math.round(process.uptime()) },
    applyResult: null,
  };
}

// ---------------------------------------------------------------------------
// 注册 / 心跳
// ---------------------------------------------------------------------------

/** 首次注册（明文通道密钥）→ 落身份到 kv + 应用返回的期望态 */
async function doRegister() {
  const id = identity();
  if (!id.url || !id.instanceId || !id.channelKey) return false;
  const r = await call('/api/agent/register', {
    instanceId: id.instanceId, channelKey: id.channelKey, version: instanceVersion(),
  }, { signed: false });

  if (r.status === 200 && r.json && r.json.ok) {
    db.kvSet(K_IDENTITY, JSON.stringify({ url: id.url, instanceId: id.instanceId, channelKey: id.channelKey }));
    db.kvSet(K_REGISTERED, new Date().toISOString());
    if (r.json.config) applyConfig(r.json.config, r.json.configVersion);
    if (r.json.adminReset) applyAdminReset(r.json.adminReset);
    applyLicense(r.json); // M4：注册响应同样带授权包
    logger.info('[agent] 已向终端注册', { instanceName: r.json.instanceName || id.instanceId });
    return true;
  }
  const why = (r.json && r.json.error) || r.error || `HTTP ${r.status}`;
  logger.warn('[agent] 注册失败（将在下个周期重试）', { reason: why });
  return false;
}

/** 一次心跳：上报实际态 → 拿 pendingConfig → 应用 → 回执 */
async function tick() {
  const r = await call('/api/agent/heartbeat', collectReport());

  // 身份失效（终端删除了实例 / 通道密钥变了）→ 清注册标记，下轮尝试重新注册
  if (r.status === 401 || r.status === 404) {
    db.kvSet(K_REGISTERED, '');
    logger.warn('[agent] 心跳被拒（身份无效），将重新注册', { reason: (r.json && r.json.error) || `HTTP ${r.status}` });
    return false;
  }
  if (r.status !== 200 || !r.json || !r.json.ok) {
    lastError = (r.json && r.json.error) || r.error || `HTTP ${r.status}`;
    return false;
  }

  lastError = null;
  let applied = false;
  let adminResetDone = false;

  if (r.json.pendingConfig && r.json.pendingConfig.payload) {
    applied = applyConfig(r.json.pendingConfig.payload, r.json.pendingConfig.configVersion);
    logger.info('[agent] 已应用终端下发的期望配置', { version: r.json.pendingConfig.configVersion });
  }
  if (r.json.adminReset) {
    adminResetDone = applyAdminReset(r.json.adminReset);
  }
  applyLicense(r.json); // M4：授权文件 / 公钥随心跳下发（续期即恢复）

  // 回执：告知「已应用版本」（终端据此标记对账完成；未应用的差异下轮还会下发）
  await call('/api/agent/apply-result', {
    configVersion: Number(r.json.configVersion) || 0,
    ok: true,
    adminResetDone,
  });
  return applied || adminResetDone;
}

async function run() {
  if (busy) return;
  busy = true;
  try {
    if (!db.kvGet(K_REGISTERED)) {
      const ok = await doRegister();
      if (!ok) return;
    }
    await tick();
  } catch (err) {
    lastError = String((err && err.message) || err);
    logger.warn('[agent] 心跳循环异常', { err: lastError });
  } finally {
    busy = false;
  }
}

/** 启动 Agent（`server/index.cjs` 在 listen 后调用）。未配置终端地址 → 静默不启动。 */
function start() {
  if (started) return;
  const id = identity();
  if (!id.url) {
    logger.info('[agent] 未配置 JAI_TERMINAL_URL → 实例 Agent 未启用（独立部署模式）');
    return;
  }
  started = true;
  logger.info('[agent] 实例 Agent 已启用', { terminal: id.url, intervalMs: INTERVAL_MS });
  run();
  timer = setInterval(run, INTERVAL_MS);
  if (timer.unref) timer.unref(); // 不阻塞进程退出（server 在 listen，进程自然存活）
}

/** 立即同步一次（供手动触发 / 自测；不依赖定时器已启动） */
async function syncNow() {
  await run();
  return status();
}

function status() {
  const inst = identity();
  return {
    enabled: started,
    terminalUrl: inst.url || null,
    instanceId: inst.instanceId || null,
    registeredAt: db.kvGet(K_REGISTERED) || null,
    appliedVersion: Number(db.kvGet(K_APPLIED) || 0),
    configSource: configSource(),
    menuKeys: effectiveMenuKeys(),
    lastError,
    intervalMs: INTERVAL_MS,
  };
}

module.exports = {
  start, syncNow, status,
  effectiveMenuKeys, configSource,
  __internals: { signBase, applyConfig, applyAdminReset, identity, collectReport },
};
