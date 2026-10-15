/**
 * JAI-work V2.0 · 终端管理平台 · 持久化层（node:sqlite 内置，零依赖）
 *
 * 独立数据库：term-server/data/term.db（**与任何业务实例的库完全无关**）
 * 设计依据：`docs/terminal/01-设计说明/01-V2.0设计说明.md` §3.1
 *
 * ⚠️ 项目硬规范：
 *   1) node:sqlite 的 `exec()` **不支持参数绑定** —— 含 `?` 的 SQL 用 `prepare().run()`，
 *      否则会**静默失效**（不报错）；
 *   2) 加字段一律走文件末尾的 MIGRATIONS 数组（ALTER 必须先于任何 `db.prepare`）；
 *   3) 改本文件后需重启终端后端才生效。
 *
 * ⚠️ 本库**不含**主私钥：签发私钥是离线文件（term-server/keys/），不进库、不进 git。
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'term.db');
const db = new DatabaseSync(DB_FILE);

// 多实例心跳写入并发加固：WAL 允许读写并发；busy_timeout 让偶发写锁等待重试而不是直接抛错
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA foreign_keys = ON');

// ---------------------------------------------------------------------------
// 建表（首次启动幂等；字段演进一律走 MIGRATIONS，不改这里的既有定义）
// ---------------------------------------------------------------------------
db.exec(`
  -- 通用键值（播种标记 / 终端级杂项设置）
  CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
  );

  -- 终端平台管理员（**独立于业务实例的 console_accounts/users**）
  -- 用户已定盘：终端平台不分角色（单管理员），但按表设计，且必须有登录——它持有签发私钥
  CREATE TABLE IF NOT EXISTS terminal_accounts (
    id            TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    nickname      TEXT,
    email         TEXT,
    status        TEXT NOT NULL DEFAULT 'active',   -- active / disabled
    last_login_at TEXT,
    created_at    TEXT NOT NULL
  );

  -- 客户 / 组织分组（**两级**：parent_id 为空 = 顶级「客户」，其下可再挂一层）
  CREATE TABLE IF NOT EXISTS org_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    parent_id  TEXT,
    sort       INTEGER NOT NULL DEFAULT 100,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_org_groups_parent ON org_groups(parent_id);

  -- 实例台账（期望态主档）
  CREATE TABLE IF NOT EXISTS instances (
    id                   TEXT PRIMARY KEY,
    name                 TEXT NOT NULL,
    group_id             TEXT,
    status               TEXT NOT NULL DEFAULT 'draft',
                         -- draft / deploying / running / stopped / expired / failed / deleted
    app_port             INTEGER,
    console_port         INTEGER,
    server_port          INTEGER,
    data_dir             TEXT,
    container_id         TEXT,
    version              TEXT,
    channel_key_hash     TEXT,      -- 通道密钥哈希（**原文只在创建时下发一次**）
    menu_keys            TEXT,      -- JSON 数组：实例生效的菜单（M3 起由「套餐」写入；保留字段以兼容 M3 菜单收窄）
    slug                 TEXT,      -- 对外地址码（设计说明 §4：8 位 Base32 随机或客户自定义；实例对外域名 = <slug>.<域名>）
    package_id           TEXT,      -- 所属套餐（套餐决定菜单/动作权限 + 三类配额；见 packages 表）
    license_expires_at   TEXT,      -- 冗余自 licenses，便于列表倒计时
    grace_days           INTEGER NOT NULL DEFAULT 7,
    admin_email          TEXT,      -- 终端侧手工覆盖（为空则用实例上报值）
    admin_username       TEXT,      -- 实例中台的初始管理员账号（列表展示；部署注入 JAI_ADMIN_USER）
    admin_password_enc   TEXT,      -- 初始管理员密码（AES-256-GCM 密文，仅创建时写入；见 secret-box.cjs）
    channel_key_enc      TEXT,      -- M3：Agent 通道密钥（AES-256-GCM 密文；注入实例用于 HMAC 心跳认证）
    config_applied_ver   INTEGER,   -- M3：实例回执的「已应用期望配置版本」（对账用）
    pending_admin_reset  TEXT,      -- M3：终端「重置管理员密码」待下发值（AES 密文；下发并回执成功后清空）
    registered_at        TEXT,      -- M3：实例 Agent 首次注册时间（为空 = 从未连上终端）
    reported_admin_email TEXT,      -- 实例心跳上报的 admin 邮箱（优先用它发通知）
    last_report_json     TEXT,      -- 心跳上报的完整实际态（对账用）
    last_heartbeat_at    TEXT,
    created_at           TEXT NOT NULL,
    deployed_at          TEXT,
    deleted_at           TEXT,
    prev_status          TEXT       -- 软删除前的状态（回收站恢复用；null = 未删除）
  );
  CREATE INDEX IF NOT EXISTS idx_instances_group ON instances(group_id);
  CREATE INDEX IF NOT EXISTS idx_instances_status ON instances(status);

  -- 期望配置快照（心跳对账的依据：终端说「应该是什么样」）
  CREATE TABLE IF NOT EXISTS instance_configs (
    instance_id     TEXT PRIMARY KEY,
    config_version  INTEGER NOT NULL DEFAULT 1,   -- 每次改动 +1
    payload_json    TEXT NOT NULL,                -- { menus, brand, adminTemplate }
    applied_version INTEGER,                      -- 实例已应用到的版本（回执）
    updated_at      TEXT NOT NULL
  );

  -- 母品牌默认档（终端是默认源；实例策略 = 「只做默认」，建实例时给一次）
  -- 结构直接对齐 v1.0 中台的 BRAND_KEYS（key/value 平铺，便于逐字段比对）
  CREATE TABLE IF NOT EXISTS brand_default (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- 授权记录（**续期 = 新增一条**，保留完整历史）
  CREATE TABLE IF NOT EXISTS licenses (
    id           TEXT PRIMARY KEY,
    instance_id  TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    grace_days   INTEGER NOT NULL DEFAULT 7,
    payload_json TEXT NOT NULL,   -- 签名覆盖的规范化载荷（除 sig 外全部字段）
    signature    TEXT NOT NULL,   -- Ed25519 签名（base64）
    issued_at    TEXT NOT NULL,
    revoked_at   TEXT,
    created_by   TEXT,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_licenses_instance ON licenses(instance_id);

  -- 通知流水（到期提醒；失败必须留痕——这是期限机制最不能断的一环）
  -- 去重键 = (instance_id, node, expires_at_key)：换算出新到期日后自动重新计一轮
  CREATE TABLE IF NOT EXISTS notify_logs (
    id             TEXT PRIMARY KEY,
    instance_id    TEXT NOT NULL,
    node           TEXT NOT NULL,   -- expiring / grace / locked / renewed
    expires_at_key TEXT NOT NULL,   -- 该轮授权的到期日
    channel        TEXT NOT NULL,   -- email / banner
    to_addr        TEXT,
    status         TEXT NOT NULL,   -- sent / failed / skipped
    error          TEXT,
    sent_at        TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notify_round ON notify_logs(instance_id, node, expires_at_key);

  -- 部署任务（V2.0 只有本机动作：create / start / stop / restart / recreate / delete）
  CREATE TABLE IF NOT EXISTS deploy_jobs (
    id          TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    action      TEXT NOT NULL,
    status      TEXT NOT NULL,      -- queued / running / done / failed
    log         TEXT,
    error       TEXT,
    created_by  TEXT,
    created_at  TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_deploy_instance ON deploy_jobs(instance_id);

  -- 终端自己的邮件服务配置（**独立于各实例的邮件设置**；用于发到期通知）
  CREATE TABLE IF NOT EXISTS mail_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- 到期通知邮件模板（沿用 v1.0 约定：主键 (key, lang)，zh/en 两套）
  CREATE TABLE IF NOT EXISTS mail_templates (
    key        TEXT NOT NULL,
    lang       TEXT NOT NULL,
    subject    TEXT NOT NULL,
    body       TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (key, lang)
  );

  -- M3 · 实例心跳历史（健康看板；每实例保留最近 N 条，写入时顺带裁剪）
  CREATE TABLE IF NOT EXISTS heartbeat_logs (
    id           TEXT PRIMARY KEY,
    instance_id  TEXT NOT NULL,
    reported_at  TEXT NOT NULL,
    version      TEXT,           -- 实例上报的版本
    admin_email  TEXT,           -- 实例上报的 admin 邮箱
    menus_json   TEXT,           -- 实例当前实际启用的菜单
    apply_result TEXT,           -- 本次是否触发配置应用：applied / noop / failed
    health_json  TEXT            -- 健康摘要（各端口/服务是否就绪等）
  );
  CREATE INDEX IF NOT EXISTS idx_hb_instance ON heartbeat_logs(instance_id, reported_at DESC);

  -- 套餐（对中台功能做细致化配置：菜单开关 + 单功能按钮 + 四类配额）
  --    menus_json = [{ key: 'tasks', features: ['optimize'] }, ...]（只列**启用**的菜单）
  --    配额一律「0 或 NULL = 不限」（与 v1.0 产物空间 quotaMb=0 不限同口径）
  CREATE TABLE IF NOT EXISTS packages (
    id                   TEXT PRIMARY KEY,
    name                 TEXT NOT NULL,
    description          TEXT,
    note                 TEXT,      -- 备注（运营内部自由文本，2026-10-14；与「说明」分开，不对外展示）
    menus_json           TEXT,      -- 启用的菜单 + 其单功能按钮（由 menu-catalog.cjs 规范化后写入）
    max_users            INTEGER,   -- 用户账号数量上限
    max_invites          INTEGER,   -- 邀请码数量上限
    max_workflows        INTEGER,   -- 工作流数量上限
    max_console_accounts INTEGER,   -- 中台账号数量上限
    status               TEXT NOT NULL DEFAULT 'active',  -- active=正常 / disabled=停用
    is_builtin           INTEGER NOT NULL DEFAULT 0,      -- 内置套餐（不可删除）
    sort                 INTEGER NOT NULL DEFAULT 0,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
  );

  -- V2.1 · 发布包（远程部署 + 升级通道）
  --   kind = code（代码包：server/engines/dist/instance-runtime，每次升级都要传）
  --        = deps（依赖包：node_modules，按 package-lock 哈希复用，不变则不用重传）
  CREATE TABLE IF NOT EXISTS releases (
    id           TEXT PRIMARY KEY,
    version      TEXT NOT NULL,      -- 版本号（code 包为版本号；deps 包固定 '-'）
    kind         TEXT NOT NULL,      -- code / deps
    file_name    TEXT NOT NULL,      -- releases/ 目录下的文件名
    sha256       TEXT NOT NULL,
    size         INTEGER,
    lock_hash    TEXT,               -- deps 包专用：package-lock 内容哈希（复用判据）
    note         TEXT,
    created_at   TEXT NOT NULL
  );

  -- V2.1 · 升级任务台账（宿主 Agent 执行；终端只登记与记录结果）
  --   status = pending（已下发未回执）/ running / done / failed / rolled_back
  CREATE TABLE IF NOT EXISTS upgrade_jobs (
    id            TEXT PRIMARY KEY,
    instance_id   TEXT NOT NULL,
    from_version  TEXT,
    to_version    TEXT NOT NULL,
    status        TEXT NOT NULL,
    log           TEXT,
    created_at    TEXT NOT NULL,
    finished_at   TEXT
  );
`);

// ---------------------------------------------------------------------------
// 迁移（加字段 / 改结构append 到这里，逐条 try：已存在即跳过）
// ⚠️ 必须放在任何 db.prepare 之前
// ---------------------------------------------------------------------------
const MIGRATIONS = [
  // 2026-10-13 · 实例初始管理员（新建实例时指定；部署时注入 JAI_ADMIN_USER / JAI_ADMIN_PASS）
  'ALTER TABLE instances ADD COLUMN admin_username TEXT',
  'ALTER TABLE instances ADD COLUMN admin_password_enc TEXT',
  // 2026-10-13 · M3 配置下发：通道密钥（Agent 心跳认证）+ 已应用配置版本（对账）
  'ALTER TABLE instances ADD COLUMN channel_key_enc TEXT',
  'ALTER TABLE instances ADD COLUMN config_applied_ver INTEGER',
  // 2026-10-13 · M3-05 管理员重置（待下发密文）+ 注册时间
  'ALTER TABLE instances ADD COLUMN pending_admin_reset TEXT',
  'ALTER TABLE instances ADD COLUMN registered_at TEXT',
  // 2026-10-14 · 套餐管理：实例挂哪个套餐（决定菜单/单功能/配额）
  'ALTER TABLE instances ADD COLUMN package_id TEXT',
  // 2026-10-14 · 套餐备注（与「说明 description」分开的运营内部自由文本）
  'ALTER TABLE packages ADD COLUMN note TEXT',
  // 2026-10-14 · 套餐配额按用户定稿口径扩为四类（新增「邀请码数量」）
  'ALTER TABLE packages ADD COLUMN max_invites INTEGER',
  // 2026-10-14 · 对外地址方案（子域名）：实例对外地址码；存量由 ensureInstanceSlugs() 启动时补齐
  'ALTER TABLE instances ADD COLUMN slug TEXT',
  // 2026-10-15 · 回收站：软删除时记住原状态，恢复用（恢复不到「部署中」这种瞬时态）
  'ALTER TABLE instances ADD COLUMN prev_status TEXT',
  // 2026-10-15 · V2.1 远程部署：部署形态（local=本机 / remote=目标机）+ 引导令牌（**只存哈希**）
  'ALTER TABLE instances ADD COLUMN deploy_mode TEXT',
  'ALTER TABLE instances ADD COLUMN bootstrap_hash TEXT',
  'ALTER TABLE instances ADD COLUMN bootstrap_expires_at TEXT',
  'ALTER TABLE instances ADD COLUMN bootstrap_used_at TEXT',
  'ALTER TABLE instances ADD COLUMN host_info_json TEXT',
  // 2026-10-15 · V2.1 升级通道：终端指定目标版本 + 目标机实际上报版本
  'ALTER TABLE instances ADD COLUMN target_version TEXT',
  'ALTER TABLE instances ADD COLUMN applied_version TEXT',
];

for (const sql of MIGRATIONS) {
  try { db.exec(sql); } catch { /* 已存在（duplicate column）等，跳过即可 */ }
}

// ---------------------------------------------------------------------------
// 通用键值
// ---------------------------------------------------------------------------
const kvGetStmt = db.prepare('SELECT v FROM kv WHERE k = ?');
const kvSetStmt = db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');

function kvGet(k) {
  const row = kvGetStmt.get(String(k));
  return row ? row.v : null;
}

function kvSet(k, v) {
  kvSetStmt.run(String(k), String(v));
}

// ---------------------------------------------------------------------------
// 终端账号（terminal_accounts）
// ---------------------------------------------------------------------------
const acctByIdStmt = db.prepare('SELECT * FROM terminal_accounts WHERE id = ?');
const acctByNameStmt = db.prepare('SELECT * FROM terminal_accounts WHERE username = ?');
const acctAllStmt = db.prepare('SELECT * FROM terminal_accounts ORDER BY created_at');
const acctUpsertStmt = db.prepare(`
  INSERT INTO terminal_accounts (id, username, password_hash, nickname, email, status, last_login_at, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    username      = excluded.username,
    password_hash = excluded.password_hash,
    nickname      = excluded.nickname,
    email         = excluded.email,
    status        = excluded.status,
    last_login_at = excluded.last_login_at
`);

function findTerminalAccountById(id) {
  return acctByIdStmt.get(String(id)) || null;
}

function findTerminalAccountByUsername(username) {
  return acctByNameStmt.get(String(username)) || null;
}

function listTerminalAccounts() {
  return acctAllStmt.all();
}

function saveTerminalAccount(a) {
  acctUpsertStmt.run(
    String(a.id), String(a.username), String(a.password_hash),
    a.nickname === undefined ? null : a.nickname,
    a.email === undefined ? null : a.email,
    a.status || 'active',
    a.last_login_at === undefined ? null : a.last_login_at,
    a.created_at || new Date().toISOString(),
  );
  return findTerminalAccountById(a.id);
}

// ---------------------------------------------------------------------------
// 组织分组（org_groups）· 两级：parent_id 为空 = 顶级
// ---------------------------------------------------------------------------
const groupAllStmt = db.prepare('SELECT * FROM org_groups ORDER BY sort, created_at');
const groupByIdStmt = db.prepare('SELECT * FROM org_groups WHERE id = ?');
const groupUpsertStmt = db.prepare(`
  INSERT INTO org_groups (id, name, parent_id, sort, created_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name, parent_id = excluded.parent_id, sort = excluded.sort
`);
const groupDeleteStmt = db.prepare('DELETE FROM org_groups WHERE id = ?');

function listOrgGroups() {
  return groupAllStmt.all();
}

function findOrgGroup(id) {
  return groupByIdStmt.get(String(id)) || null;
}

function saveOrgGroup(g) {
  groupUpsertStmt.run(
    String(g.id), String(g.name),
    g.parent_id ? String(g.parent_id) : null,
    Number.isFinite(g.sort) ? g.sort : 100,
    g.created_at || new Date().toISOString(),
  );
  return findOrgGroup(g.id);
}

function deleteOrgGroup(id) {
  groupDeleteStmt.run(String(id));
  return true;
}

/** 分组是否还有子分组 */
function hasChildGroups(id) {
  return !!db.prepare('SELECT 1 FROM org_groups WHERE parent_id = ? LIMIT 1').get(String(id));
}

/** 分组下是否有实例（未删除的） */
function countInstancesInGroup(id) {
  return db.prepare("SELECT COUNT(*) AS n FROM instances WHERE group_id = ? AND status != 'deleted'").get(String(id)).n;
}

// ---------------------------------------------------------------------------
// 实例台账（instances）
// ---------------------------------------------------------------------------
const INSTANCE_COLUMNS = [
  'id', 'name', 'group_id', 'status', 'app_port', 'console_port', 'server_port', 'data_dir',
  'container_id', 'version', 'channel_key_hash', 'menu_keys', 'slug', 'package_id', 'license_expires_at', 'grace_days',
  'admin_email', 'admin_username', 'admin_password_enc', 'channel_key_enc', 'config_applied_ver',
  'pending_admin_reset', 'registered_at',
  'reported_admin_email', 'last_report_json', 'last_heartbeat_at',
  'created_at', 'deployed_at', 'deleted_at', 'prev_status',
  // V2.1 · 远程部署与升级通道（⚠️ 新列必须同步到这里，否则 saveInstance 整行 upsert 会把它写丢）
  'deploy_mode', 'bootstrap_hash', 'bootstrap_expires_at', 'bootstrap_used_at', 'host_info_json',
  'target_version', 'applied_version',
];

const instanceAllStmt = db.prepare('SELECT * FROM instances WHERE status != ? ORDER BY created_at DESC');
const instanceByIdStmt = db.prepare('SELECT * FROM instances WHERE id = ?');
const instanceBySlugStmt = db.prepare('SELECT * FROM instances WHERE lower(slug) = lower(?) AND status != ?');
const instanceDeletedStmt = db.prepare("SELECT * FROM instances WHERE status = 'deleted' ORDER BY deleted_at DESC");

function listInstances() {
  return instanceAllStmt.all('deleted');
}

/** 回收站：已软删除的实例（数据保留；可恢复 / 可物理删除） */
function listDeletedInstances() {
  return instanceDeletedStmt.all();
}

function findInstance(id) {
  return instanceByIdStmt.get(String(id)) || null;
}

/** 按对外地址码查找（大小写不敏感；已删除实例不算占用） */
function findInstanceBySlug(slug) {
  return instanceBySlugStmt.get(String(slug || ''), 'deleted') || null;
}

/**
 * V2.1 · 按引导令牌哈希反查实例（远程部署换身份用）。
 * ⚠️ 刻意**不按 instanceId 查**：让调用方只凭令牌定位实例，失败时无需区分「实例不存在 / 令牌错」，
 *    从而不可能被用来枚举终端上存在哪些实例 id。
 */
function findInstanceByBootstrapHash(hash) {
  return db.prepare('SELECT * FROM instances WHERE bootstrap_hash = ?').get(String(hash || '')) || null;
}

/** 全量 upsert（列白名单固定，缺省补 null） */
function saveInstance(inst) {
  const cols = INSTANCE_COLUMNS;
  const placeholders = cols.map(() => '?').join(',');
  const updates = cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
  const sql = `INSERT INTO instances (${cols.join(',')}) VALUES (${placeholders})
               ON CONFLICT(id) DO UPDATE SET ${updates}`;
  const row = cols.map((c) => {
    const v = inst[c];
    if (c === 'grace_days') return Number.isFinite(v) ? v : 7;
    return v === undefined ? null : v;
  });
  db.prepare(sql).run(...row);
  return findInstance(inst.id);
}

/** 已被占用的宿主端口（避免分配冲突） */function usedPorts() {
  const rows = db.prepare(
    "SELECT app_port, console_port, server_port FROM instances WHERE status != 'deleted'",
  ).all();
  const set = new Set();
  for (const r of rows) {
    for (const p of [r.app_port, r.console_port, r.server_port]) {
      if (Number.isFinite(p)) set.add(p);
    }
  }
  return set;
}

// ---------------------------------------------------------------------------
// 期望配置（instance_configs）
// ---------------------------------------------------------------------------
const cfgGetStmt = db.prepare('SELECT * FROM instance_configs WHERE instance_id = ?');
const cfgUpsertStmt = db.prepare(`
  INSERT INTO instance_configs (instance_id, config_version, payload_json, applied_version, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(instance_id) DO UPDATE SET
    config_version = excluded.config_version,
    payload_json   = excluded.payload_json,
    updated_at     = excluded.updated_at
`);
function getInstanceConfig(instanceId) {
  return cfgGetStmt.get(String(instanceId)) || null;
}
function saveInstanceConfig(instanceId, payload, { bump = true } = {}) {
  const cur = getInstanceConfig(instanceId);
  const version = bump ? (cur ? cur.config_version + 1 : 1) : (cur ? cur.config_version : 1);
  cfgUpsertStmt.run(
    String(instanceId), version, JSON.stringify(payload || {}),
    cur ? cur.applied_version : null, new Date().toISOString(),
  );
  return getInstanceConfig(instanceId);
}

/** 实例回执：标记某版本已应用（对账用） */
function markConfigApplied(instanceId, version) {
  const cur = getInstanceConfig(instanceId);
  if (!cur) return null;
  const v = Number.isFinite(version) ? version : cur.config_version;
  cfgUpsertStmt.run(
    String(instanceId), cur.config_version, cur.payload_json, v, new Date().toISOString(),
  );
  return getInstanceConfig(instanceId);
}

// ---------------------------------------------------------------------------
// 母品牌默认档（brand_default）· 结构与 v1.0 中台品牌字段对齐
// ---------------------------------------------------------------------------
const brandAllStmt = db.prepare('SELECT key, value FROM brand_default');
const brandGetStmt = db.prepare('SELECT value FROM brand_default WHERE key = ?');
const brandSetStmt = db.prepare('INSERT INTO brand_default (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const brandDelStmt = db.prepare('DELETE FROM brand_default WHERE key = ?');

function getBrandDefault() {
  const out = {};
  for (const r of brandAllStmt.all()) out[r.key] = r.value;
  return out;
}
function setBrandDefault(key, value) {
  const v = value === null || value === undefined ? '' : String(value);
  if (v === '') brandDelStmt.run(String(key));
  else brandSetStmt.run(String(key), v);
}

// ---------------------------------------------------------------------------
// 授权记录（licenses）· 续期 = 新增一条（保留完整历史）
// ---------------------------------------------------------------------------
const licInsertStmt = db.prepare(`INSERT INTO licenses
  (id, instance_id, expires_at, grace_days, payload_json, signature, issued_at, revoked_at, created_by, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`);
const licListStmt = db.prepare('SELECT * FROM licenses WHERE instance_id = ? ORDER BY issued_at DESC');
const licLatestStmt = db.prepare(
  'SELECT * FROM licenses WHERE instance_id = ? AND revoked_at IS NULL ORDER BY issued_at DESC LIMIT 1',
);
const licByIdStmt = db.prepare('SELECT * FROM licenses WHERE id = ?');
const licRevokeStmt = db.prepare('UPDATE licenses SET revoked_at = ? WHERE id = ?');

/** 新增一条授权记录（签发 / 续期共用） */
function saveLicense(lic) {
  const id = lic.id || `lic_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  licInsertStmt.run(
    id, String(lic.instance_id), String(lic.expires_at), Number.isFinite(lic.grace_days) ? lic.grace_days : 7,
    String(lic.payload_json), String(lic.signature), String(lic.issued_at),
    lic.created_by === undefined ? null : lic.created_by, lic.created_at || new Date().toISOString(),
  );
  return licByIdStmt.get(id);
}
function listLicenses(instanceId) { return licListStmt.all(String(instanceId)); }
function findLicenseById(id) { return licByIdStmt.get(String(id)) || null; }
/** 最新未吊销的授权（心跳下发的就是它） */
function latestLicense(instanceId) { return licLatestStmt.get(String(instanceId)) || null; }
function revokeLicense(id, at) { licRevokeStmt.run(at || new Date().toISOString(), String(id)); return findLicenseById(id); }

// ---------------------------------------------------------------------------
// 通知流水（notify_logs）· 去重键 (instance_id, node, expires_at_key)
// ---------------------------------------------------------------------------
const ntInsertStmt = db.prepare(`INSERT INTO notify_logs
  (id, instance_id, node, expires_at_key, channel, to_addr, status, error, sent_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const ntListStmt = db.prepare('SELECT * FROM notify_logs WHERE instance_id = ? ORDER BY sent_at DESC LIMIT ?');
const ntAllStmt = db.prepare('SELECT * FROM notify_logs ORDER BY sent_at DESC LIMIT ?');
const ntFindStmt = db.prepare(
  'SELECT * FROM notify_logs WHERE instance_id = ? AND node = ? AND expires_at_key = ? ORDER BY sent_at DESC LIMIT 1',
);

function saveNotifyLog(log) {
  const id = log.id || `nt_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  ntInsertStmt.run(
    id, String(log.instance_id), String(log.node), String(log.expires_at_key), String(log.channel || 'email'),
    log.to_addr === undefined ? null : log.to_addr, String(log.status || 'sent'),
    log.error === undefined ? null : log.error, log.sent_at || new Date().toISOString(),
  );
  return id;
}
function listNotifyLogs(instanceId, limit = 50) { return ntListStmt.all(String(instanceId), limit); }
function listNotifyLogsAll(limit = 100) { return ntAllStmt.all(limit); }
/** 本轮是否已发过（含失败——失败由重发流程单独处理，不在这里静默重试） */
function findNotifyLog(instanceId, node, expiresAtKey) {
  return ntFindStmt.get(String(instanceId), String(node), String(expiresAtKey)) || null;
}

// ---------------------------------------------------------------------------
// 终端邮件服务配置 + 模板（独立于各实例）
// ---------------------------------------------------------------------------
const mailGetStmt = db.prepare('SELECT value FROM mail_settings WHERE key = ?');
const mailAllStmt = db.prepare('SELECT key, value FROM mail_settings');
const mailSetStmt = db.prepare('INSERT INTO mail_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

function getMailSettings() {
  const out = {};
  for (const r of mailAllStmt.all()) out[r.key] = r.value;
  return out;
}
function setMailSetting(k, v) {
  const val = v === null || v === undefined ? '' : String(v);
  if (val === '') db.prepare('DELETE FROM mail_settings WHERE key = ?').run(String(k));
  else mailSetStmt.run(String(k), val);
}

const tplGetStmt = db.prepare('SELECT * FROM mail_templates WHERE key = ? AND lang = ?');
const tplListStmt = db.prepare('SELECT * FROM mail_templates ORDER BY key, lang');
const tplUpsertStmt = db.prepare(`INSERT INTO mail_templates (key, lang, subject, body, updated_at)
  VALUES (?, ?, ?, ?, ?) ON CONFLICT(key, lang) DO UPDATE SET subject = excluded.subject, body = excluded.body, updated_at = excluded.updated_at`);

function getMailTemplate(key, lang) { return tplGetStmt.get(String(key), String(lang)) || null; }
function listMailTemplates() { return tplListStmt.all(); }
function saveMailTemplate({ key, lang, subject, body }) {
  tplUpsertStmt.run(String(key), String(lang), String(subject || ''), String(body || ''), new Date().toISOString());
  return getMailTemplate(key, lang);
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 套餐（packages）· 对中台功能做细致化配置：菜单 + 操作按钮权限 + 三类配额
//   配额「0 / NULL = 不限」；menus_json 由 menu-catalog.cjs 规范化后写入
// ---------------------------------------------------------------------------
const pkgListStmt = db.prepare('SELECT * FROM packages ORDER BY sort ASC, created_at ASC');
const pkgByIdStmt = db.prepare('SELECT * FROM packages WHERE id = ?');
const pkgByNameStmt = db.prepare('SELECT * FROM packages WHERE name = ?');
const pkgUpsertStmt = db.prepare(`INSERT INTO packages
  (id, name, description, note, menus_json, max_users, max_invites, max_workflows, max_console_accounts,
   status, is_builtin, sort, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name, description = excluded.description, note = excluded.note,
    menus_json = excluded.menus_json,
    max_users = excluded.max_users, max_invites = excluded.max_invites,
    max_workflows = excluded.max_workflows,
    max_console_accounts = excluded.max_console_accounts,
    status = excluded.status, sort = excluded.sort, updated_at = excluded.updated_at`);
const pkgDelStmt = db.prepare('DELETE FROM packages WHERE id = ?');
const pkgInstCountStmt = db.prepare('SELECT COUNT(*) AS n FROM instances WHERE package_id = ? AND status != ?');

function listPackages() { return pkgListStmt.all(); }
function findPackage(id) { return id == null ? null : (pkgByIdStmt.get(String(id)) || null); }
function findPackageByName(name) { return name == null ? null : (pkgByNameStmt.get(String(name)) || null); }
function deletePackage(id) { pkgDelStmt.run(String(id)); }
/** 该套餐被多少套（未删除的）实例占用 —— 删除前守卫用 */
function countInstancesByPackage(id) {
  const r = pkgInstCountStmt.get(String(id), 'deleted');
  return (r && Number(r.n)) || 0;
}
function savePackage(pkg) {
  const now = new Date().toISOString();
  pkgUpsertStmt.run(
    String(pkg.id), String(pkg.name), pkg.description || null, pkg.note || null,
    typeof pkg.menus_json === 'string' ? pkg.menus_json : JSON.stringify(pkg.menus_json || []),
    Number(pkg.max_users) || 0, Number(pkg.max_invites) || 0,
    Number(pkg.max_workflows) || 0, Number(pkg.max_console_accounts) || 0,
    pkg.status || 'active', pkg.is_builtin ? 1 : 0, Number(pkg.sort) || 0,
    pkg.created_at || now, pkg.updated_at || now,
  );
  return findPackage(pkg.id);
}

// ---------------------------------------------------------------------------
// 部署任务（deploy_jobs）· 每次实例操作留一条，失败原因可查
// ---------------------------------------------------------------------------
const jobByIdStmt = db.prepare('SELECT * FROM deploy_jobs WHERE id = ?');
const jobInsertStmt = db.prepare(`INSERT INTO deploy_jobs
  (id, instance_id, action, status, log, error, created_by, created_at, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const jobUpdateStmt = db.prepare(
  'UPDATE deploy_jobs SET status = ?, log = ?, error = ?, finished_at = ? WHERE id = ?',
);
const jobListStmt = db.prepare(
  'SELECT * FROM deploy_jobs WHERE instance_id = ? ORDER BY created_at DESC LIMIT 50',
);

/** 新增或更新一条部署任务（同 id 即更新） */
/**
 * 归一为**可写库的标量** —— 防 node:sqlite「Provided value cannot be bound to SQLite parameter」。
 * ⚠️ 调用方偶尔会把**对象/数组**塞进 log/error（如驱动 `detail`：process 返字符串、
 *    container 返 `{containers,files}`），一旦落库即抛错并**中断整个部署流程**。
 *    2026-10-15 已因此踩坑两次（lifecycleInstance / deployInstance）→ 在落库口统一兜底，
 *    不再依赖「每个调用点都记得转换」。
 */
function toBindable(v) {
  if (v === undefined || v === null) return null;
  const t = typeof v;
  if (t === 'string' || t === 'number' || t === 'bigint') return v;
  if (t === 'boolean') return v ? 1 : 0;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function saveDeployJob(job) {
  const id = job.id || `job_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const exist = jobByIdStmt.get(id);
  if (exist) {
    jobUpdateStmt.run(
      job.status || exist.status,
      job.log === undefined ? exist.log : toBindable(job.log),
      job.error === undefined ? exist.error : toBindable(job.error),
      job.finished_at || new Date().toISOString(),
      id,
    );
  } else {
    jobInsertStmt.run(
      id, String(job.instance_id), String(job.action), job.status || 'queued',
      toBindable(job.log),
      toBindable(job.error),
      toBindable(job.created_by),
      job.created_at || new Date().toISOString(),
      toBindable(job.finished_at),
    );
  }
  return jobByIdStmt.get(id);
}

function listDeployJobs(instanceId) {
  return jobListStmt.all(String(instanceId));
}

// ---------------------------------------------------------------------------
// V2.1 · 发布包（releases）· 远程部署与升级通道
// ---------------------------------------------------------------------------
const relUpsertStmt = db.prepare(`
  INSERT INTO releases (id, version, kind, file_name, sha256, size, lock_hash, note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    version = excluded.version, kind = excluded.kind, file_name = excluded.file_name,
    sha256 = excluded.sha256, size = excluded.size, lock_hash = excluded.lock_hash, note = excluded.note
`);
const relListStmt = db.prepare('SELECT * FROM releases ORDER BY created_at DESC');
const relByKindVerStmt = db.prepare(
  'SELECT * FROM releases WHERE kind = ? AND version = ? ORDER BY created_at DESC LIMIT 1',
);
const relDepsByLockStmt = db.prepare(
  "SELECT * FROM releases WHERE kind = 'deps' AND lock_hash = ? ORDER BY created_at DESC LIMIT 1",
);
const relByFileStmt = db.prepare('SELECT * FROM releases WHERE file_name = ?');
const relLatestCodeStmt = db.prepare("SELECT * FROM releases WHERE kind = 'code' ORDER BY created_at DESC LIMIT 1");
const relDelStmt = db.prepare('DELETE FROM releases WHERE id = ?');

function newReleaseId() {
  return `rel_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 登记 / 更新一条发布包记录（同 id 覆盖） */
function saveRelease(r) {
  const id = r.id || newReleaseId();
  relUpsertStmt.run(
    id,
    String(r.version == null ? '-' : r.version),
    String(r.kind),
    String(r.file_name),
    String(r.sha256),
    Number.isFinite(r.size) ? r.size : null,
    toBindable(r.lock_hash),
    toBindable(r.note),
    r.created_at || new Date().toISOString(),
  );
  return relByFileStmt.get(String(r.file_name)) || null;
}

function listReleases() { return relListStmt.all(); }
function findRelease(kind, version) { return relByKindVerStmt.get(String(kind), String(version)) || null; }
function findDepsReleaseByLock(lockHash) { return relDepsByLockStmt.get(String(lockHash)) || null; }
function findReleaseByFileName(name) { return relByFileStmt.get(String(name)) || null; }
/** 最新 code 包 = 终端当前可交付版本（无则 null） */
function latestCodeRelease() { return relLatestCodeStmt.get() || null; }
function deleteRelease(id) { relDelStmt.run(String(id)); }

// ---------------------------------------------------------------------------
// V2.1 · 升级任务台账（upgrade_jobs）
// ---------------------------------------------------------------------------
const ujUpsertStmt = db.prepare(`
  INSERT INTO upgrade_jobs (id, instance_id, from_version, to_version, status, log, created_at, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    status = excluded.status, log = excluded.log, finished_at = excluded.finished_at
`);
const ujListStmt = db.prepare(
  'SELECT * FROM upgrade_jobs WHERE instance_id = ? ORDER BY created_at DESC LIMIT ?',
);
const ujByIdStmt = db.prepare('SELECT * FROM upgrade_jobs WHERE id = ?');
const ujActiveStmt = db.prepare(
  "SELECT * FROM upgrade_jobs WHERE instance_id = ? AND status IN ('pending','running') ORDER BY created_at DESC LIMIT 1",
);

function newUpgradeJobId() {
  return `uj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 新建 / 更新一条升级任务（⚠️ log 走 toBindable：宿主 Agent 可能回传对象） */
function saveUpgradeJob(job) {
  const id = job.id || newUpgradeJobId();
  const exist = ujByIdStmt.get(id);
  if (exist) {
    ujUpsertStmt.run(
      id, exist.instance_id, exist.from_version, exist.to_version,
      job.status || exist.status,
      job.log === undefined ? exist.log : toBindable(job.log),
      exist.created_at,
      job.finished_at || (job.status && job.status !== 'running' && job.status !== 'pending'
        ? new Date().toISOString() : exist.finished_at),
    );
  } else {
    ujUpsertStmt.run(
      id, String(job.instance_id), toBindable(job.from_version), String(job.to_version),
      job.status || 'pending', toBindable(job.log),
      job.created_at || new Date().toISOString(), toBindable(job.finished_at),
    );
  }
  return ujByIdStmt.get(id) || null;
}

function listUpgradeJobs(instanceId, limit = 20) {
  return ujListStmt.all(String(instanceId), Number(limit) || 20);
}

/** 该实例是否已有未完成的升级任务（幂等：不重复下发） */
function findActiveUpgradeJob(instanceId) {
  return ujActiveStmt.get(String(instanceId)) || null;
}

// ---------------------------------------------------------------------------
// M3 · 心跳历史（健康看板）
// ---------------------------------------------------------------------------
const hbInsertStmt = db.prepare(`
  INSERT INTO heartbeat_logs (id, instance_id, reported_at, version, admin_email, menus_json, apply_result, health_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const hbListStmt = db.prepare(
  'SELECT * FROM heartbeat_logs WHERE instance_id = ? ORDER BY reported_at DESC LIMIT ?',
);

/** 记一次心跳；每实例保留最近 50 条（多余裁剪） */
function saveHeartbeat({ instanceId, reportedAt, version, adminEmail, menusJson, applyResult, healthJson }) {
  const id = `hb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  hbInsertStmt.run(id, instanceId, reportedAt, version || null, adminEmail || null,
    menusJson || null, applyResult || null, healthJson || null);
  const prune = db.prepare(
    'DELETE FROM heartbeat_logs WHERE instance_id = ? AND id NOT IN (SELECT id FROM heartbeat_logs WHERE instance_id = ? ORDER BY reported_at DESC LIMIT 50)',
  );
  prune.run(instanceId, instanceId);
  return id;
}

/** 最近 N 条心跳（含最新一条 = 第一条） */
function listHeartbeats(instanceId, limit = 20) {
  return hbListStmt.all(String(instanceId), limit);
}

// ---------------------------------------------------------------------------
// M4-10 · 物理删除（不可恢复）：清掉该实例在终端库里的**全部痕迹**
// 关联表：instance_configs / licenses / notify_logs / deploy_jobs / heartbeat_logs / instances
// 说明：文件系统部分（实例目录 / 库 / uploads）由 term-api.purgeInstance 负责。
// ---------------------------------------------------------------------------
const PURGE_TABLES = [
  ['instance_configs', 'instance_id'],
  ['licenses', 'instance_id'],
  ['notify_logs', 'instance_id'],
  ['deploy_jobs', 'instance_id'],
  ['heartbeat_logs', 'instance_id'],
  ['instances', 'id'],
];

function purgeInstance(instanceId) {
  const id = String(instanceId);
  const done = {};
  for (const [table, col] of PURGE_TABLES) {
    try {
      const r = db.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).run(id);
      done[table] = Number(r.changes) || 0;
    } catch { done[table] = -1; }
  }
  return done;
}

// ---------------------------------------------------------------------------
// 自检（启动时调用：确认库可用 + 表齐）
// ---------------------------------------------------------------------------
const EXPECTED_TABLES = [
  'kv', 'terminal_accounts', 'org_groups', 'instances', 'instance_configs',
  'brand_default', 'licenses', 'notify_logs', 'deploy_jobs', 'mail_settings', 'mail_templates',
  'heartbeat_logs', 'packages',
  // V2.1 · 远程部署与升级通道
  'releases', 'upgrade_jobs',
];

/** 返回库中所有业务表名（排除 sqlite_ 内部表） */
function tableNames() {
  return db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all().map((r) => r.name);
}

/** 启动自检：返回 { ok, missing[], counts{} } */function selfCheck() {
  const have = new Set(tableNames());
  const missing = EXPECTED_TABLES.filter((t) => !have.has(t));
  const counts = {};
  for (const t of EXPECTED_TABLES) {
    if (!have.has(t)) continue;
    try {
      counts[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    } catch {
      counts[t] = -1;
    }
  }
  return { ok: missing.length === 0, missing, counts };
}

module.exports = {
  db,
  DB_FILE,
  DATA_DIR,
  EXPECTED_TABLES,
  // 通用键值
  kvGet,
  kvSet,
  tableNames,
  selfCheck,
  // 终端账号
  findTerminalAccountById,
  findTerminalAccountByUsername,
  listTerminalAccounts,
  saveTerminalAccount,
  // 组织分组（两级）
  listOrgGroups,
  findOrgGroup,
  saveOrgGroup,
  deleteOrgGroup,
  hasChildGroups,
  countInstancesInGroup,
  // 实例台账
  listInstances,
  listDeletedInstances,
  findInstance,
  findInstanceBySlug,
  findInstanceByBootstrapHash,
  saveInstance,
  usedPorts,
  getInstanceConfig,
  saveInstanceConfig,
  markConfigApplied,
  // 母品牌
  getBrandDefault,
  setBrandDefault,
  // 套餐（菜单+动作权限 / 三类配额）
  listPackages,
  findPackage,
  findPackageByName,
  savePackage,
  deletePackage,
  countInstancesByPackage,
  // V2.1 · 发布包与升级任务（远程部署 + 升级通道）
  saveRelease,
  listReleases,
  findRelease,
  findDepsReleaseByLock,
  findReleaseByFileName,
  latestCodeRelease,
  deleteRelease,
  saveUpgradeJob,
  listUpgradeJobs,
  findActiveUpgradeJob,
  // M4 · 授权记录
  saveLicense,
  listLicenses,
  findLicenseById,
  latestLicense,
  revokeLicense,
  // M4 · 通知流水
  saveNotifyLog,
  listNotifyLogs,
  listNotifyLogsAll,
  findNotifyLog,
  // M4 · 终端邮件服务
  getMailSettings,
  setMailSetting,
  getMailTemplate,
  listMailTemplates,
  saveMailTemplate,
  // 部署任务
  saveDeployJob,
  listDeployJobs,
  // M4-10 · 物理删除
  purgeInstance,
  // M3 · 心跳历史
  saveHeartbeat,
  listHeartbeats,
};
