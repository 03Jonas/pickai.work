/**
 * pickai.work V2.0 · 终端管理平台 · 持久化层（node:sqlite 内置，零依赖）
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

// 数据目录：默认 `term-server/data`；`JAI_DATA_DIR` 可覆盖 ——
// 口径与 v1.0 业务后端一致，**主要为 QA 隔离**（回归脚本指向临时目录，不污染真实 term.db）。
const DATA_DIR = process.env.JAI_DATA_DIR
  ? path.resolve(String(process.env.JAI_DATA_DIR))
  : path.join(__dirname, 'data');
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
    applied_config_version INTEGER,               -- 实例已应用到的配置版本（回执；⚠️ 与 instances.applied_pkg_version 包版本是两回事）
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

  -- =========================================================================
  -- V2.2 · 内容库（工作流 / Skill / 知识库）：中台上传 → 终端保存 → 分配推送
  --   · content_ 前缀刻意与「菜单 key」区分（本库里 menu 相关只用 kv / packages）
  --   · content_hash 为幂等键：同内容重复上传不重复入库
  --   · group_id 仅终端内整理用 —— **不参与推送**（推送落库到实例时一律未分组）
  -- =========================================================================
  CREATE TABLE IF NOT EXISTS content_workflows (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    mode               TEXT,                 -- 工作流 key（中台 modes 的 key）
    data_json          TEXT NOT NULL,        -- 工作流配置本体（含 nodeSkills / nodeKnowledge 引用）
    group_id           TEXT,                 -- 终端内容分组（仅整理用）
    market_visible     INTEGER NOT NULL DEFAULT 0,  -- 是否在市场展示（0=隐藏[默认] / 1=已上架）
    source_instance_id TEXT,                 -- 来源实例（溯源）
    source_ref_id      TEXT,                 -- 来源实例内的原始 id
    content_hash       TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_content_wf_hash ON content_workflows(content_hash);
  -- idx_content_wf_market 不在此处建：引用迁移新增列 market_visible，见 MIGRATIONS 之后
  CREATE TABLE IF NOT EXISTS content_skills (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    description        TEXT NOT NULL DEFAULT '',
    content            TEXT NOT NULL,
    enabled            INTEGER NOT NULL DEFAULT 1,
    group_id           TEXT,
    source_instance_id TEXT,
    source_ref_id      TEXT,
    content_hash       TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_content_sk_hash ON content_skills(content_hash);
  CREATE TABLE IF NOT EXISTS content_knowledge_bases (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    description        TEXT NOT NULL DEFAULT '',
    enabled            INTEGER NOT NULL DEFAULT 1,
    source_instance_id TEXT,
    source_ref_id      TEXT,
    content_hash       TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_content_kb_hash ON content_knowledge_bases(content_hash);
  CREATE TABLE IF NOT EXISTS content_knowledge_docs (
    id         TEXT PRIMARY KEY,
    kb_id      TEXT NOT NULL,
    title      TEXT NOT NULL,
    content    TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_content_kdocs_kb ON content_knowledge_docs(kb_id, sort_order);
  -- 内容分组（仅终端内整理用；不参与推送，也不与中台同步）
  CREATE TABLE IF NOT EXISTS content_groups (
    id         TEXT PRIMARY KEY,
    type       TEXT NOT NULL,              -- workflow | skill
    name       TEXT NOT NULL,
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组「未分组」
    created_at TEXT NOT NULL,
    UNIQUE(type, name)
  );
  -- 分配关系（内容 → 实例 / 分组）；UNIQUE 保证重复分配幂等
  CREATE TABLE IF NOT EXISTS content_assignments (
    id           TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,            -- workflow | skill | knowledge
    content_id   TEXT NOT NULL,
    target_type  TEXT NOT NULL,            -- instance | group
    target_id    TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    UNIQUE(content_type, content_id, target_type, target_id)
  );
  CREATE INDEX IF NOT EXISTS idx_content_assign_target ON content_assignments(target_type, target_id);
  -- 上传台账（溯源 + 幂等 + 结果）
  CREATE TABLE IF NOT EXISTS content_uploads (
    id           TEXT PRIMARY KEY,
    instance_id  TEXT NOT NULL,
    content_type TEXT NOT NULL,
    content_id   TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    result       TEXT NOT NULL,            -- created | deduped | updated | failed
    detail       TEXT,
    created_at   TEXT NOT NULL
  );
  -- 分发操作日志（**只增不改**的流水：什么内容 · 何时 · 分发/撤回 · 给了哪个目标 · 实际落到哪些实例）
  -- ⚠️ 与 content_assignments（**当前**分配关系，撤回即删行）语义不同：本表用于审计与排查，
  --    内容 / 实例 / 分组被删后仍要能读，故**冗余存名称**。
  CREATE TABLE IF NOT EXISTS content_dispatch_logs (
    id           TEXT PRIMARY KEY,
    action       TEXT NOT NULL,            -- assign | revoke
    content_type TEXT NOT NULL,            -- workflow | skill | knowledge
    content_id   TEXT NOT NULL,
    content_name TEXT NOT NULL,
    target_type  TEXT NOT NULL,            -- instance | group
    target_id    TEXT NOT NULL,
    target_name  TEXT NOT NULL,
    instances    TEXT,                     -- JSON 数组 [{id,name}]：该目标展开到的实例（**名称快照**，实例删/改名后仍可读）
    operator     TEXT,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cdl_created ON content_dispatch_logs(created_at DESC);
  -- 中台菜单顺序（2026-10-17；**全局唯一一套**，与套餐无关，随配置下发到所有实例）
  -- 与实例侧 menu_settings 同构：key = 菜单 key、label = 自定义名（空 = 用 i18n 默认）、sort = 顺序
  CREATE TABLE IF NOT EXISTS console_menu_settings (
    key        TEXT PRIMARY KEY,
    label      TEXT,
    sort       INTEGER NOT NULL DEFAULT 100,
    updated_at TEXT NOT NULL
  );
`);

// ---------------------------------------------------------------------------
// V2.2 · 平台官网配置（**终端独占**）
//   · 一条记录 = 一套「官网设计」；**同一时刻只允许一条 is_active=1**（见 site.cjs 的 activate）
//   · config_json = 页面配置（区块 schema 见 shared/site/site-schema.js，服务端只做安全清理，不校验字段）
//   · 内容体量小（单页官网），故整份存 JSON 即可，不做拆表
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS site_configs (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    config_json TEXT NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 0,  -- ⚠️ V2.2 起语义 = **首页**（一套设计 = 一个单页；全局唯一）
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_site_active ON site_configs(is_active);
`);

// ---------------------------------------------------------------------------
// 迁移（加字段 / 改结构append 到这里，逐条 try：已存在即跳过）
// ⚠️ 必须放在任何 db.prepare 之前
// ---------------------------------------------------------------------------
const MIGRATIONS = [
  // 2026-10-16 · 项目改名：品牌文案统一为 `pickai.work`（幂等，重复执行无副作用）
  // ⚠️ WHERE 用**精确品牌名**判据（`·` 与 `-` 都不在 base64 字符集）→ 绝不会误伤密文/哈希列
  // ⚠️ 邮箱（admin@example.com）等账号类数据**不动**
  "UPDATE instances SET name = REPLACE(name, 'JAI-OS', 'pickai.work') WHERE name LIKE '%JAI-%' OR name LIKE '%JaiOS%'",
  "UPDATE kv SET v = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(v, 'JAI · work', 'pickai.work'), 'JAI·work', 'pickai.work'), 'JAI-work', 'pickai.work'), 'JAI-OS', 'pickai.work'), 'JaiOS', 'pickai.work') WHERE v LIKE '%JAI·work%' OR v LIKE '%JAI-work%' OR v LIKE '%JAI-OS%' OR v LIKE '%JaiOS%' OR v LIKE '%JAI · work%'",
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
  // 2026-10-17 · 字段正名：applied_version 同名不同义曾引起混淆 ——
  //   instances 上的存的是**包版本**（2.1.0），instance_configs 上的存的是**配置版本号**（整数计数）。
  'ALTER TABLE instances RENAME COLUMN applied_version TO applied_pkg_version',
  'ALTER TABLE instance_configs RENAME COLUMN applied_version TO applied_config_version',
  // V2.2（2026-10-18）· 升级令牌：类似引导令牌，但**只授权把该实例升到签发时锁定的版本**
  //   （用途单一、TTL 48h、可重复使用；泄露最坏后果是"能升级"，不泄露通道密钥）
  'ALTER TABLE instances ADD COLUMN upgrade_token_hash TEXT',
  'ALTER TABLE instances ADD COLUMN upgrade_token_expires_at TEXT',
  'ALTER TABLE instances ADD COLUMN upgrade_token_issued_at TEXT',
  'ALTER TABLE instances ADD COLUMN upgrade_token_version TEXT',
  // 2026-10-17 · 内容库「知识库」分组：与工作流 / Skill 一致的组织维度（终端内整理用，不参与推送）
  'ALTER TABLE content_knowledge_bases ADD COLUMN group_id TEXT',
  // 2026-10-17 · 工作流市场：内容库中的工作流默认**不上架**（隐藏），需管理员显式上架后才在市场展示
  //   ⚠️ 存量数据一律落 DEFAULT 0（隐藏）——符合「上传在终端默认状态是隐藏」的定盘
  'ALTER TABLE content_workflows ADD COLUMN market_visible INTEGER NOT NULL DEFAULT 0',
];

for (const sql of MIGRATIONS) {
  try { db.exec(sql); } catch { /* 已存在（duplicate column）等，跳过即可 */ }
}

// 工作流市场索引：引用 MIGRATIONS 新增的 market_visible 列，必须放在迁移之后建
// （放在上方建表块里，旧库表已存在不加列 → CREATE INDEX 会报 no such column 直接崩进程）
db.exec('CREATE INDEX IF NOT EXISTS idx_content_wf_market ON content_workflows(market_visible)');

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
  'target_version', 'applied_pkg_version',
  // V2.2 · 升级令牌（2026-10-18）
  'upgrade_token_hash', 'upgrade_token_expires_at', 'upgrade_token_issued_at', 'upgrade_token_version',
];

const instanceAllStmt = db.prepare('SELECT * FROM instances WHERE status != ? ORDER BY created_at DESC');
const instanceByIdStmt = db.prepare('SELECT * FROM instances WHERE id = ?');
const instanceBySlugStmt = db.prepare('SELECT * FROM instances WHERE lower(slug) = lower(?) AND status != ?');
const instanceByNameStmt = db.prepare('SELECT * FROM instances WHERE name = ? AND status != ?');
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
 * V2.2 · 按**实例名称**精确查找（支持中文）。
 * ⚠️ `instances.name` **没有唯一约束** → 可能命中多条，调用方必须处理「重名」分支
 *    （主域统一入口遇到重名时不跳转，提示改用实例标识 —— 避免进错实例）。
 * ⚠️ 只做**精确匹配**（`=`，不做 LIKE/前缀）—— 该查询服务于**公开**解析接口，模糊匹配会放大枚举面。
 */
function findInstancesByName(name) {
  const v = String(name || '').trim();
  if (!v) return [];
  return instanceByNameStmt.all(v, 'deleted');
}

/**
 * V2.1 · 按引导令牌哈希反查实例（远程部署换身份用）。
 * ⚠️ 刻意**不按 instanceId 查**：让调用方只凭令牌定位实例，失败时无需区分「实例不存在 / 令牌错」，
 *    从而不可能被用来枚举终端上存在哪些实例 id。
 */
function findInstanceByBootstrapHash(hash) {
  return db.prepare('SELECT * FROM instances WHERE bootstrap_hash = ?').get(String(hash || '')) || null;
}

/** 按升级令牌哈希反查实例（升级令牌校验用；与引导令牌同口径：不可枚举） */
function findInstanceByUpgradeTokenHash(hash) {
  return db.prepare('SELECT * FROM instances WHERE upgrade_token_hash = ?').get(String(hash || '')) || null;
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
  INSERT INTO instance_configs (instance_id, config_version, payload_json, applied_config_version, updated_at)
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
    cur ? cur.applied_config_version : null, new Date().toISOString(),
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
// 关联表：instance_configs / licenses / notify_logs / deploy_jobs / heartbeat_logs
//        + V2.2 补：upgrade_jobs（升级台账）/ content_uploads（上传记录）/ content_assignments（内容分配）
// 说明：文件系统部分（实例目录 / 库 / uploads）由 term-api.purgeInstance 负责。
// ⚠️ 2026-10-18 实测踩到：漏了 upgrade_jobs —— 物理删除后重建同名实例（inst-0002），
//    旧升级记录（含「待执行」）会挂到新实例上，看起来"没删干净"。新增按实例关联的表务必同步到此。
// ---------------------------------------------------------------------------
const PURGE_TABLES = [
  ['instance_configs', 'instance_id'],
  ['licenses', 'instance_id'],
  ['notify_logs', 'instance_id'],
  ['deploy_jobs', 'instance_id'],
  ['heartbeat_logs', 'instance_id'],
  ['upgrade_jobs', 'instance_id'],
  ['content_uploads', 'instance_id'],
  ['instances', 'id'],
];

// 需要额外条件的关联表（内容分配是按 target_type + target_id 关联，不叫 instance_id）
const PURGE_CONDITIONAL = [
  ['content_assignments', "target_type = 'instance' AND target_id = ?"],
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
  for (const [table, where] of PURGE_CONDITIONAL) {
    try {
      const r = db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(id);
      done[table] = Number(r.changes) || 0;
    } catch { done[table] = -1; }
  }
  return done;
}

// ---------------------------------------------------------------------------
// 自检（启动时调用：确认库可用 + 表齐）
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// V2.2 · 内容库（工作流 / Skill / 知识库）
//   链路：中台上传 → 终端保存（本段）→ 分配 → 推送（经 instance_configs 期望态下发）
//   设计：docs/terminal/01-设计说明/04-内容分发（工作流·Skill·知识库）.md
//   ⚠️ 「未分组」一律用 group_id = NULL 表示（不建兜底组行；左栏用虚拟项展示）
// ---------------------------------------------------------------------------
const jparse = (s) => { try { return JSON.parse(String(s)); } catch { return null; } };
const cid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
/** 前后端约定的「未分组」哨兵值（前端选中它 → 落库为 NULL） */
const UNGROUPED_CONTENT_GROUP_ID = '__ungrouped__';

// ---- 内容 · 工作流 ----
// ⚠️ 列清单必须与 `content_workflows` 全部列一一对应 —— 缺一列 → 整行 upsert 会把该列写丢
const insCWf = db.prepare(`INSERT INTO content_workflows
  (id, name, mode, data_json, group_id, market_visible, source_instance_id, source_ref_id, content_hash, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, mode = excluded.mode, data_json = excluded.data_json,
    group_id = excluded.group_id, market_visible = excluded.market_visible,
    source_instance_id = excluded.source_instance_id,
    source_ref_id = excluded.source_ref_id, content_hash = excluded.content_hash, updated_at = excluded.updated_at`);
const getCWf = db.prepare('SELECT * FROM content_workflows WHERE id = ?');
const cWfByHash = db.prepare('SELECT * FROM content_workflows WHERE content_hash = ?');
const allCWf = db.prepare('SELECT * FROM content_workflows ORDER BY created_at DESC, rowid DESC');
const allCWfMarket = db.prepare('SELECT * FROM content_workflows WHERE market_visible = 1 ORDER BY created_at DESC, rowid DESC');
const delCWf = db.prepare('DELETE FROM content_workflows WHERE id = ?');
const updCWfGroup = db.prepare('UPDATE content_workflows SET group_id = ?, updated_at = ? WHERE id = ?');
const updCWfMarket = db.prepare('UPDATE content_workflows SET market_visible = ?, updated_at = ? WHERE id = ?');

function pubWorkflow(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, mode: r.mode || '', data: jparse(r.data_json),
    groupId: r.group_id || null,
    marketVisible: !!r.market_visible,
    sourceInstanceId: r.source_instance_id || null, sourceRefId: r.source_ref_id || null,
    contentHash: r.content_hash, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function findContentWorkflow(id) { return pubWorkflow(getCWf.get(String(id)) || null); }
function findContentWorkflowByHash(h) { return pubWorkflow(cWfByHash.get(String(h)) || null); }
function listContentWorkflows() { return allCWf.all().map(pubWorkflow); }
/** 市场货架：只取**已上架**（market_visible = 1）的工作流 */
function listMarketContentWorkflows() { return allCWfMarket.all().map(pubWorkflow); }
function saveContentWorkflow(o) {
  const id = String(o.id || '').trim() || cid('cw');
  const cur = getCWf.get(id);
  const ts = new Date().toISOString();
  // ⚠️ market_visible 未显式传入时保留**库中原值**（新建默认 0=隐藏）—— 上传/改名不能把上架状态冲掉
  const mv = o.marketVisible === undefined
    ? (cur ? (cur.market_visible ? 1 : 0) : 0)
    : (o.marketVisible ? 1 : 0);
  insCWf.run(
    id, String(o.name || '').trim(), String(o.mode || ''), JSON.stringify(o.data == null ? {} : o.data),
    o.groupId ? String(o.groupId) : null, mv,
    o.sourceInstanceId ? String(o.sourceInstanceId) : null, o.sourceRefId ? String(o.sourceRefId) : null,
    String(o.contentHash || ''), cur ? cur.created_at : ts, ts,
  );
  return pubWorkflow(getCWf.get(id));
}
function deleteContentWorkflow(id) { delCWf.run(String(id)); return { ok: true }; }
function setContentWorkflowGroup(id, groupId) {
  const gid = (groupId && groupId !== UNGROUPED_CONTENT_GROUP_ID) ? String(groupId) : null;
  updCWfGroup.run(gid, new Date().toISOString(), String(id));
  return findContentWorkflow(id);
}
/** 上架 / 下架（市场可见性） */
function setContentWorkflowMarketVisible(id, visible) {
  updCWfMarket.run(visible ? 1 : 0, new Date().toISOString(), String(id));
  return findContentWorkflow(id);
}

// ---- 内容 · Skill ----
const insCSk = db.prepare(`INSERT INTO content_skills
  (id, name, description, content, enabled, group_id, source_instance_id, source_ref_id, content_hash, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
    content = excluded.content, enabled = excluded.enabled, group_id = excluded.group_id,
    source_instance_id = excluded.source_instance_id, source_ref_id = excluded.source_ref_id,
    content_hash = excluded.content_hash, updated_at = excluded.updated_at`);
const getCSk = db.prepare('SELECT * FROM content_skills WHERE id = ?');
const cSkByHash = db.prepare('SELECT * FROM content_skills WHERE content_hash = ?');
const allCSk = db.prepare('SELECT * FROM content_skills ORDER BY created_at DESC, rowid DESC');
const delCSk = db.prepare('DELETE FROM content_skills WHERE id = ?');
const updCSkGroup = db.prepare('UPDATE content_skills SET group_id = ?, updated_at = ? WHERE id = ?');

function pubSkill(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, description: r.description || '', content: r.content,
    enabled: !!r.enabled, groupId: r.group_id || null,
    sourceInstanceId: r.source_instance_id || null, sourceRefId: r.source_ref_id || null,
    contentHash: r.content_hash, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function findContentSkill(id) { return pubSkill(getCSk.get(String(id)) || null); }
function findContentSkillByHash(h) { return pubSkill(cSkByHash.get(String(h)) || null); }
function listContentSkills() { return allCSk.all().map(pubSkill); }
function saveContentSkill(o) {
  const id = String(o.id || '').trim() || cid('cs');
  const cur = getCSk.get(id);
  const ts = new Date().toISOString();
  insCSk.run(
    id, String(o.name || '').trim(), String(o.description || ''), String(o.content || ''),
    o.enabled === false ? 0 : 1, o.groupId ? String(o.groupId) : null,
    o.sourceInstanceId ? String(o.sourceInstanceId) : null, o.sourceRefId ? String(o.sourceRefId) : null,
    String(o.contentHash || ''), cur ? cur.created_at : ts, ts,
  );
  return pubSkill(getCSk.get(id));
}
function deleteContentSkill(id) { delCSk.run(String(id)); return { ok: true }; }
function setContentSkillGroup(id, groupId) {
  const gid = (groupId && groupId !== UNGROUPED_CONTENT_GROUP_ID) ? String(groupId) : null;
  updCSkGroup.run(gid, new Date().toISOString(), String(id));
  return findContentSkill(id);
}

/** 知识库移动到分组（2026-10-17 补；与 workflow / skill 同口径） */
function setContentKbGroup(id, groupId) {
  const gid = (groupId && groupId !== UNGROUPED_CONTENT_GROUP_ID) ? String(groupId) : null;
  updCKbGroup.run(gid, new Date().toISOString(), String(id));
  return findContentKb(id);
}

// ---- 内容 · 知识库（库 + 条目两级）----
const insCKb = db.prepare(`INSERT INTO content_knowledge_bases
  (id, name, description, enabled, source_instance_id, source_ref_id, content_hash, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
    enabled = excluded.enabled, source_instance_id = excluded.source_instance_id,
    source_ref_id = excluded.source_ref_id, content_hash = excluded.content_hash, updated_at = excluded.updated_at`);
const getCKb = db.prepare('SELECT * FROM content_knowledge_bases WHERE id = ?');
const cKbByHash = db.prepare('SELECT * FROM content_knowledge_bases WHERE content_hash = ?');
const allCKb = db.prepare('SELECT * FROM content_knowledge_bases ORDER BY created_at DESC, rowid DESC');
const delCKb = db.prepare('DELETE FROM content_knowledge_bases WHERE id = ?');
const kdocsOf = db.prepare('SELECT * FROM content_knowledge_docs WHERE kb_id = ? ORDER BY sort_order, rowid');
const countKdocs = db.prepare('SELECT COUNT(*) AS n FROM content_knowledge_docs WHERE kb_id = ?');
const delKdocsOf = db.prepare('DELETE FROM content_knowledge_docs WHERE kb_id = ?');
const updCKbGroup = db.prepare('UPDATE content_knowledge_bases SET group_id = ?, updated_at = ? WHERE id = ?');
const insKDoc = db.prepare('INSERT INTO content_knowledge_docs (id, kb_id, title, content, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');

function pubKb(r, withDocs = false) {
  if (!r) return null;
  const o = {
    id: r.id, name: r.name, description: r.description || '', enabled: !!r.enabled,
    groupId: r.group_id || null,
    docCount: (countKdocs.get(r.id) || {}).n || 0,
    sourceInstanceId: r.source_instance_id || null, sourceRefId: r.source_ref_id || null,
    contentHash: r.content_hash, createdAt: r.created_at, updatedAt: r.updated_at,
  };
  if (withDocs) o.docs = kdocsOf.all(r.id).map((d) => ({ id: d.id, title: d.title, content: d.content, sortOrder: d.sort_order }));
  return o;
}
function findContentKb(id, withDocs = false) { return pubKb(getCKb.get(String(id)) || null, withDocs); }
function findContentKbByHash(h) { return pubKb(cKbByHash.get(String(h)) || null); }
function listContentKbs() { return allCKb.all().map((r) => pubKb(r)); }
/** 保存知识库（可选整组替换条目：docs 传入即全量替换，保证与上传内容一致） */
function saveContentKb(o) {
  const id = String(o.id || '').trim() || cid('ckb');
  const cur = getCKb.get(id);
  const ts = new Date().toISOString();
  insCKb.run(
    id, String(o.name || '').trim(), String(o.description || ''), o.enabled === false ? 0 : 1,
    o.sourceInstanceId ? String(o.sourceInstanceId) : null, o.sourceRefId ? String(o.sourceRefId) : null,
    String(o.contentHash || ''), cur ? cur.created_at : ts, ts,
  );
  if (Array.isArray(o.docs)) {
    delKdocsOf.run(id);
    o.docs.forEach((d, i) => {
      insKDoc.run(cid('kd'), id, String(d.title || '').trim(), String(d.content || ''), Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : i, ts, ts);
    });
  }
  return pubKb(getCKb.get(id), true);
}
function deleteContentKb(id) { delKdocsOf.run(String(id)); delCKb.run(String(id)); return { ok: true }; }

// ---- 内容分组（workflow / skill 各自一套；**仅供终端整理**）----
const insCG = db.prepare('INSERT INTO content_groups (id, type, name, sort, system, created_at) VALUES (?, ?, ?, ?, 0, ?)');
const getCG = db.prepare('SELECT * FROM content_groups WHERE id = ?');
const cgByName = db.prepare('SELECT * FROM content_groups WHERE type = ? AND name = ?');
const allCG = db.prepare('SELECT * FROM content_groups WHERE type = ? ORDER BY sort, created_at');
const maxCGSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM content_groups WHERE type = ?');
const updCGName = db.prepare('UPDATE content_groups SET name = ? WHERE id = ?');
const delCG = db.prepare('DELETE FROM content_groups WHERE id = ?');

const CONTENT_TYPES = ['workflow', 'skill', 'knowledge'];
/** type → 该类型内容的「按 group_id 计数」语句（左栏分组后显示条目数用） */
const CONTENT_GROUP_COUNT = {
  workflow: db.prepare('SELECT COUNT(*) AS c FROM content_workflows WHERE group_id = ?'),
  skill: db.prepare('SELECT COUNT(*) AS c FROM content_skills WHERE group_id = ?'),
  knowledge: db.prepare('SELECT COUNT(*) AS c FROM content_knowledge_bases WHERE group_id = ?'),
};

/**
 * 内容分组列表（含各组条目数）。
 * ⚠️ 2026-10-17 补：原来只返回 id/type/name/sort，而左栏用 `g.count` 显示条目数 →
 *    工作流 / Skill 的分组计数一直显示 0（前端 `g.count || 0`）。这里统一按 type 计数。
 */
function listContentGroups(type) {
  const tp = String(type || '');
  const stmt = CONTENT_GROUP_COUNT[tp];
  return allCG.all(tp).map((g) => ({
    id: g.id, type: g.type, name: g.name, sort: g.sort,
    count: stmt ? ((stmt.get(g.id) || {}).c || 0) : 0,
  }));
}
function findContentGroup(id) { return getCG.get(String(id)) || null; }
function saveContentGroup(type, name) {
  const tp = String(type || '').trim();
  const nm = String(name || '').trim().slice(0, 40);
  if (!CONTENT_TYPES.includes(tp)) return { ok: false, status: 400, error: '内容类型不支持分组' };
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  if (cgByName.get(tp, nm)) return { ok: false, status: 409, error: '分组名已存在' };
  const id = cid('cg');
  insCG.run(id, tp, nm, (maxCGSort.get(tp).m || 0) + 10, new Date().toISOString());
  return { ok: true, group: findContentGroup(id) };
}
function updateContentGroup(id, name) {
  const g = findContentGroup(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  const dup = cgByName.get(g.type, nm);
  if (dup && dup.id !== g.id) return { ok: false, status: 409, error: '分组名已存在' };
  updCGName.run(nm, g.id);
  return { ok: true, group: findContentGroup(g.id) };
}
/** 删组：组内内容的 group_id 由调用方清空 → 自动回到「未分组」 */
function deleteContentGroup(id) {
  const g = findContentGroup(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  delCG.run(g.id);
  return { ok: true, type: g.type };
}

// ---- 分配关系（内容 → 实例 / 分组）----
const insCA = db.prepare('INSERT OR IGNORE INTO content_assignments (id, content_type, content_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const caOf = db.prepare('SELECT * FROM content_assignments WHERE content_type = ? AND content_id = ? ORDER BY created_at');
const caByTarget = db.prepare('SELECT * FROM content_assignments WHERE target_type = ? AND target_id = ?');
const delCA = db.prepare('DELETE FROM content_assignments WHERE content_type = ? AND content_id = ? AND target_type = ? AND target_id = ?');
const delCAByContent = db.prepare('DELETE FROM content_assignments WHERE content_type = ? AND content_id = ?');

function pubAssign(r) { return { contentType: r.content_type, contentId: r.content_id, targetType: r.target_type, targetId: r.target_id, createdAt: r.created_at }; }
function listContentAssignments(contentType, contentId) { return caOf.all(String(contentType), String(contentId)).map(pubAssign); }
function addContentAssignment(contentType, contentId, targetType, targetId) {
  insCA.run(cid('ca'), String(contentType), String(contentId), String(targetType), String(targetId), new Date().toISOString());
  return listContentAssignments(contentType, contentId);
}
function removeContentAssignment(contentType, contentId, targetType, targetId) {
  delCA.run(String(contentType), String(contentId), String(targetType), String(targetId));
  return listContentAssignments(contentType, contentId);
}
/** 按目标（实例/分组）反查分配 —— 推送时算「该实例该收哪些内容」 */
function listAssignmentsForTarget(targetType, targetId) { return caByTarget.all(String(targetType), String(targetId)).map(pubAssign); }
function clearContentAssignments(contentType, contentId) { delCAByContent.run(String(contentType), String(contentId)); return []; }

// ---- 上传台账（溯源 + 幂等 + 结果）----
const insCU = db.prepare('INSERT INTO content_uploads (id, instance_id, content_type, content_id, content_hash, result, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
const allCU = db.prepare('SELECT * FROM content_uploads ORDER BY created_at DESC LIMIT ?');
function saveContentUpload(l) {
  insCU.run(cid('cu'), String(l.instanceId || ''), String(l.contentType || ''), String(l.contentId || ''),
    String(l.contentHash || ''), String(l.result || ''), l.detail ? String(l.detail) : null, new Date().toISOString());
}
function listContentUploads(limit = 100) { return allCU.all(Number(limit) || 100); }

// ---- 分发操作日志（只增不改的流水；内容 / 目标 / 实例名称**冗余存**，删了也能读）----
const insCDL = db.prepare(`INSERT INTO content_dispatch_logs
  (id, action, content_type, content_id, content_name, target_type, target_id, target_name, instances, operator, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const allCDL = db.prepare('SELECT * FROM content_dispatch_logs ORDER BY created_at DESC LIMIT ?');

function pubDispatchLog(r) {
  // ⚠️ 2026-10-17：调用方可能传 null（查不到记录）→ 必须先守卫，否则下面读 r.instances 会崩
  if (!r) return null;
  let instances = [];
  try { instances = JSON.parse(r.instances || '[]'); } catch { instances = []; }
  // 目标是否仍存在（2026-10-17：分发记录要标出「已删除」目标，并去掉撤回按钮）
  // ⚠️ 软删实例（deleted_at 非空）同样算「已删除」—— 分发给它没有意义，撤了也没对象。
  const targetExists = r.target_type === 'group'
    ? !!findOrgGroup(r.target_id)
    : (() => { const i = findInstance(r.target_id); return !!i && !i.deleted_at; })();
  return {
    id: r.id,
    action: r.action,
    contentType: r.content_type,
    contentId: r.content_id,
    contentName: r.content_name,
    targetType: r.target_type,
    targetId: r.target_id,
    targetName: r.target_name,
    targetExists,
    // 工作流的形态（full / result / answer）—— 分发记录单独展示一列（2026-10-26）；非工作流为空串
    contentFlow: r.content_type === 'workflow'
      ? ((() => { const w = getCWf.get(String(r.content_id)); return (w && w.flow) ? String(w.flow) : 'full'; })())
      : '',
    // 对外地址码（slug）：仅**实例**目标有；分组没有 → 空串（前端显示 —）
    targetSlug: r.target_type === 'instance'
      ? (() => { const i = findInstance(r.target_id); return (i && !i.deleted_at && i.slug) ? String(i.slug) : ''; })()
      : '',
    instances: Array.isArray(instances) ? instances : [],
    operator: r.operator || '',
    createdAt: r.created_at,
  };
}

function saveContentDispatchLog(l) {
  insCDL.run(
    cid('cdl'),
    String(l.action || 'assign'),
    String(l.contentType || ''), String(l.contentId || ''), String(l.contentName || ''),
    String(l.targetType || ''), String(l.targetId || ''), String(l.targetName || ''),
    JSON.stringify(Array.isArray(l.instances) ? l.instances : []),
    l.operator ? String(l.operator) : null,
    new Date().toISOString(),
  );
}

function listContentDispatchLogs(limit = 500) {
  return allCDL.all(Number(limit) || 500).map(pubDispatchLog);
}

/** 按 id 取单条分发记录（「按记录撤回」用：由它反查四元组） */
function findContentDispatchLog(id) {
  return pubDispatchLog(db.prepare('SELECT * FROM content_dispatch_logs WHERE id = ?').get(String(id || '')) || null);
}

// ---- 中台菜单顺序（console_menu_settings；全局一套，2026-10-17）----
const allMenuCfg = db.prepare('SELECT key, label, sort FROM console_menu_settings ORDER BY sort, key');
const upsertMenuCfg = db.prepare(`
  INSERT INTO console_menu_settings (key, label, sort, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET label = excluded.label, sort = excluded.sort, updated_at = excluded.updated_at
`);

/** 菜单顺序配置（{ key: {label, sort} }）；空 = 全部走默认顺序 */
function listConsoleMenuSettings() {
  const out = {};
  for (const r of allMenuCfg.all()) out[r.key] = { label: r.label, sort: r.sort };
  return out;
}

/** 保存（upsert 语义；items = [{key, label?, sort}]） */
function saveConsoleMenuSettings(items) {
  if (!Array.isArray(items)) return { ok: false, status: 400, error: 'items 必须是数组' };
  const ts = new Date().toISOString();
  let n = 0;
  for (const it of items) {
    const key = String((it && it.key) || '').trim();
    if (!key) continue;
    const label = it.label == null || String(it.label).trim() === '' ? null : String(it.label).trim().slice(0, 30);
    const sort = Number.isFinite(Number(it.sort)) ? Number(it.sort) : 100;
    upsertMenuCfg.run(key, label, sort, ts);
    n += 1;
  }
  return { ok: true, saved: n };
}

// ---------------------------------------------------------------------------
// V2.2 · 平台官网配置（设计列表 + 唯一启用）
// ---------------------------------------------------------------------------
const allSitesStmt = db.prepare('SELECT id, name, config_json, is_active, created_at, updated_at FROM site_configs ORDER BY updated_at DESC');
const getSiteStmt = db.prepare('SELECT * FROM site_configs WHERE id = ?');
const activeSiteStmt = db.prepare('SELECT * FROM site_configs WHERE is_active = 1 LIMIT 1');
const insSiteStmt = db.prepare('INSERT INTO site_configs (id, name, config_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
const updSiteStmt = db.prepare('UPDATE site_configs SET name = ?, config_json = ?, updated_at = ? WHERE id = ?');
const delSiteStmt = db.prepare('DELETE FROM site_configs WHERE id = ?');
const clearActiveStmt = db.prepare('UPDATE site_configs SET is_active = 0 WHERE is_active = 1');
const setActiveStmt = db.prepare('UPDATE site_configs SET is_active = 1 WHERE id = ?');
const touchSiteStmt = db.prepare('UPDATE site_configs SET updated_at = ? WHERE id = ?');

function pubSite(r, withConfig) {
  if (!r) return null;
  const o = {
    id: r.id, name: r.name,
    isActive: !!r.is_active,   // ⚠️ V2.2 起 = **是否为首页**（一套设计 = 一个单页）
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
  // 区块数：列表要显示，但**不把 config 本体**带给列表（省流量）—— 故在此解析一次只留数字
  let cfg = null;
  try { cfg = JSON.parse(r.config_json || '{}'); } catch { cfg = {}; }
  o.blockCount = Array.isArray(cfg && cfg.blocks) ? cfg.blocks.length : 0;
  if (withConfig) o.config = cfg;
  return o;
}

/** 设计列表（**不含 config 本体** —— 列表不需要，避免大对象往返） */
function listSiteConfigs() { return allSitesStmt.all().map((r) => pubSite(r)); }
/** 单个设计（含 config） */
function getSiteConfig(id) { return pubSite(getSiteStmt.get(String(id)), true); }
/** 当前启用的设计（含 config）；无 → null。**公开接口用这个**（V2.2 起 = 首页） */
function getActiveSiteConfig() { return pubSite(activeSiteStmt.get(), true); }

/**
 * 新建 / 更新设计。
 * ⚠️ 不改变 `is_active` —— 启用是独立动作（activateSiteConfig），避免「保存草稿把线上换掉」。
 */
function saveSiteConfig(s) {
  const now = new Date().toISOString();
  const id = String(s.id || '').trim() || `site_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const name = String(s.name || '').trim() || '未命名官网';
  const json = typeof s.configJson === 'string' ? s.configJson : JSON.stringify(s.config || {});
  const exist = getSiteStmt.get(id);
  if (exist) updSiteStmt.run(name, json, now, id);
  else {
    // ⚠️ 第一套设计**自动成为首页** —— 否则官网根路径在「建好第一页」前一直没内容
    //    （V2.2 起 is_active 语义 = 首页；后续新建都是普通页面）
    const first = db.prepare('SELECT COUNT(*) AS n FROM site_configs').get().n === 0;
    insSiteStmt.run(id, name, json, first ? 1 : 0, now, now);
  }
  return pubSite(getSiteStmt.get(id), true);
}

/**
 * 启用（唯一 active）：事务内先清全部再置该条。
 * SQLite 单写者 + BEGIN IMMEDIATE 语义 → 不存在「两条同时 active」的窗口。
 */
function activateSiteConfig(id) {
  const key = String(id);
  if (!getSiteStmt.get(key)) return null;
  db.exec('BEGIN');
  try {
    clearActiveStmt.run();
    setActiveStmt.run(key);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* 忽略 */ }
    throw err;
  }
  return pubSite(getSiteStmt.get(key), true);
}

/** 删除设计（⚠️ 启用中的不可删 —— 由业务层 site.cjs 把关） */
function deleteSiteConfig(id) { return delSiteStmt.run(String(id)).changes > 0; }

/** 复制设计（副本默认**不启用**） */
function duplicateSiteConfig(id, name) {
  const src = getSiteStmt.get(String(id));
  if (!src) return null;
  const now = new Date().toISOString();
  const nid = `site_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insSiteStmt.run(nid, String(name || `${src.name} 副本`), src.config_json, 0, now, now);
  return pubSite(getSiteStmt.get(nid), true);
}

function touchSiteConfig(id) { touchSiteStmt.run(new Date().toISOString(), String(id)); }

const EXPECTED_TABLES = [
  'kv', 'terminal_accounts', 'org_groups', 'instances', 'instance_configs',
  'brand_default', 'licenses', 'notify_logs', 'deploy_jobs', 'mail_settings', 'mail_templates',
  'heartbeat_logs', 'packages',
  // V2.1 · 远程部署与升级通道
  'releases', 'upgrade_jobs',
  // V2.2 · 内容库（工作流 / Skill / 知识库）+ 分组 + 分配 + 台账
  'content_workflows', 'content_skills', 'content_knowledge_bases', 'content_knowledge_docs',
  'content_groups', 'content_assignments', 'content_uploads', 'content_dispatch_logs',
  // V2.2 · 平台官网配置（多套设计 + 唯一启用）
  'site_configs',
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
  // V2.2 · 内容库（工作流 / Skill / 知识库）
  UNGROUPED_CONTENT_GROUP_ID,
  findContentWorkflow, findContentWorkflowByHash, listContentWorkflows, saveContentWorkflow,
  listMarketContentWorkflows, setContentWorkflowMarketVisible,
  deleteContentWorkflow, setContentWorkflowGroup,
  findContentSkill, findContentSkillByHash, listContentSkills, saveContentSkill,
  deleteContentSkill, setContentSkillGroup, setContentKbGroup,
  findContentKb, findContentKbByHash, listContentKbs, saveContentKb, deleteContentKb,
  listContentGroups, findContentGroup, saveContentGroup, updateContentGroup, deleteContentGroup,
  listContentAssignments, addContentAssignment, removeContentAssignment,
  listAssignmentsForTarget, clearContentAssignments,
  saveContentUpload, listContentUploads,
  saveContentDispatchLog, listContentDispatchLogs, findContentDispatchLog,
  // 中台菜单顺序（全局一套）
  listConsoleMenuSettings, saveConsoleMenuSettings,
  // V2.2 · 平台官网配置（多套设计 + 唯一启用）
  listSiteConfigs, getSiteConfig, getActiveSiteConfig,
  saveSiteConfig, activateSiteConfig, deleteSiteConfig, duplicateSiteConfig, touchSiteConfig,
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
  findInstancesByName,
  findInstanceByBootstrapHash,
  findInstanceByUpgradeTokenHash,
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
