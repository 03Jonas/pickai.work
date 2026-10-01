/**
 * JAI-work · B-101 · 本地持久化层（node:sqlite 内置，零依赖）
 *
 * 会话（sessions）与任务（tasks）整对象 JSON 存储——MVP 阶段对象结构随版本演进，
 * 用固定列建表反而脆，JSON 序列化最稳；查询只按主键/id，无复杂检索需求。
 *
 * API：
 *   saveSession(session) / loadSession(id)
 *   saveTask(task) / loadTask(id) / loadTasks() / loadTasksBySession(sessionId)
 *
 * DB 文件：server/data/jai-work.db（不入 git，.gitignore 已含 *.db）
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { BUILTIN_SKILLS } = require('./builtin-skills.cjs');
const keyvault = require('./keyvault.cjs');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'jai-work.db'));

// 生产多用户并发加固：WAL 允许读写并发（多用户同时注册/存任务不再相互阻塞），
// busy_timeout 让偶发写锁等待重试而不是直接抛 "database is locked"。
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id         TEXT PRIMARY KEY,
    session_id TEXT,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_session ON tasks(session_id);
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    nickname      TEXT,
    role          TEXT NOT NULL DEFAULT 'user',
    status        TEXT NOT NULL DEFAULT 'active',
    created_at    TEXT NOT NULL,
    byok_required INTEGER NOT NULL DEFAULT 0,
    api_key       TEXT,
    api_key_meta  TEXT,
    menu_permissions TEXT,
    last_login_at TEXT,
    avatar TEXT,
    background TEXT,
    bg_opacity TEXT
  );
  CREATE TABLE IF NOT EXISTS invite_codes (
    code        TEXT PRIMARY KEY,
    note        TEXT,
    used_by     TEXT,
    used_at     TEXT,
    created_at  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS model_configs (
    id          TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,          -- 供应商：openai / deepseek / moonshot / custom…
    model       TEXT NOT NULL,          -- 模型名：gpt-4o / deepseek-chat / kimi…
    display_name TEXT,
    api_base    TEXT,
    api_key     TEXT,                   -- 平台兜底 Key（BYOK 用户的 Key 存用户侧）
    is_default  INTEGER DEFAULT 0,      -- 1=当前兜底模型
    status      TEXT NOT NULL DEFAULT 'active',  -- active / disabled
    note        TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sensitive_words (
    id         TEXT PRIMARY KEY,
    level      TEXT NOT NULL DEFAULT 'warn',  -- block 拦截 / warn 警告 / hint 提示
    word       TEXT NOT NULL,
    category   TEXT,                          -- 广告法 / 医疗 / 金融 / 自定义…
    enabled    INTEGER DEFAULT 1,
    note       TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invite_used ON invite_codes(used_by);
  CREATE INDEX IF NOT EXISTS idx_words_level ON sensitive_words(level, enabled);
  CREATE TABLE IF NOT EXISTS brand_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS menu_settings (
    key        TEXT PRIMARY KEY,
    label      TEXT,
    sort       INTEGER,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflows (
    type       TEXT PRIMARY KEY,          -- site / content / form / booking / tool
    data       TEXT NOT NULL,             -- 工作流配置 JSON（生成器/修复次数/探测检查项/兜底开关）
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS skills (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,             -- 展示名（唯一性由业务层校验）
    description TEXT NOT NULL DEFAULT '',
    content    TEXT NOT NULL,             -- markdown 提示词片段（注入 LLM 节点 prompt）
    enabled    INTEGER NOT NULL DEFAULT 1,
    builtin    INTEGER NOT NULL DEFAULT 0, -- 1=系统预置（仅作来源标记，可编辑/停用/删除）
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_templates (
    key        TEXT PRIMARY KEY,  -- verify_code / task_done / task_failed
    subject    TEXT NOT NULL,
    body       TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- B4：行业模板（向导第 2 步「你要做什么」的选项）。原先硬编码在 question-bank.cjs，
  -- 现落库由中台维护；首次启动按内置清单播种一次（见 seedIndustryTemplatesIfEmpty）。
  -- B13 知识库：库 + 文档条目（**条目化**存储 —— 便于按需检索、单条维护、后续升级召回）
  CREATE TABLE IF NOT EXISTS knowledge_bases (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    enabled     INTEGER NOT NULL DEFAULT 1,
    builtin     INTEGER NOT NULL DEFAULT 0,   -- 预留：内置示例库（仅来源标记，可改可删）
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS knowledge_docs (
    id         TEXT PRIMARY KEY,
    kb_id      TEXT NOT NULL,                 -- 归属知识库
    title      TEXT NOT NULL,                 -- 条目标题（md 的 ## 标题）
    content    TEXT NOT NULL,                 -- 纯文本正文
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_knowledge_docs_kb ON knowledge_docs(kb_id, sort_order);
  CREATE TABLE IF NOT EXISTS industry_templates (
    id         TEXT PRIMARY KEY,
    mode       TEXT NOT NULL,                      -- 所属模式：site / portal / tool / doc / chat（含中台自定义模式）
    name       TEXT NOT NULL,
    desc       TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled    INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// 存量库增量迁移：users 表补 BYOK 三列（幂等；ALTER 对已有行按 DEFAULT 0 填充
// → 老用户 byok_required=0，天然豁免强制绑定，符合「仅新注册用户生效」）
for (const migration of [
  'ALTER TABLE users ADD COLUMN byok_required INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN api_key TEXT',
  'ALTER TABLE users ADD COLUMN api_key_meta TEXT',
  'ALTER TABLE users ADD COLUMN menu_permissions TEXT',
  'ALTER TABLE users ADD COLUMN last_login_at TEXT',
  'ALTER TABLE users ADD COLUMN email TEXT',
  'ALTER TABLE users ADD COLUMN avatar TEXT',
  'ALTER TABLE users ADD COLUMN background TEXT',
  'ALTER TABLE users ADD COLUMN bg_opacity TEXT',
  'ALTER TABLE skills ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE skills ADD COLUMN locked INTEGER NOT NULL DEFAULT 0',
]) {
  try { db.exec(migration); } catch { /* 列已存在，跳过 */ }
}

const upsertSession = db.prepare(`
  INSERT INTO sessions (id, data, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
`);
const getSession = db.prepare('SELECT data FROM sessions WHERE id = ?');

const upsertTask = db.prepare(`
  INSERT INTO tasks (id, session_id, data, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id,
                                data = excluded.data,
                                updated_at = excluded.updated_at
`);
const getTask = db.prepare('SELECT data FROM tasks WHERE id = ?');
const allTasks = db.prepare('SELECT data FROM tasks');
const tasksBySession = db.prepare('SELECT data FROM tasks WHERE session_id = ?');

const now = () => new Date().toISOString();

function saveSession(session) {
  if (!session || !session.id) return;
  upsertSession.run(String(session.id), JSON.stringify(session), now());
}

function loadSession(id) {
  const row = getSession.get(String(id));
  if (!row) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}

function saveTask(task) {
  if (!task || !task.taskId) return;
  upsertTask.run(String(task.taskId), task.sessionId || null, JSON.stringify(task), now());
}

function loadTask(id) {
  const row = getTask.get(String(id));
  if (!row) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}

function loadTasks() {
  const out = [];
  for (const row of allTasks.all()) {
    try { out.push(JSON.parse(row.data)); } catch { /* 跳过损坏行 */ }
  }
  return out;
}

function loadTasksBySession(sessionId) {
  const out = [];
  for (const row of tasksBySession.all(String(sessionId))) {
    try { out.push(JSON.parse(row.data)); } catch { /* 跳过损坏行 */ }
  }
  return out;
}

/** 只查某 session 最新任务的 id（不 JSON.parse 大对象，供 getTaskBySession 用） */
const latestTaskIdBySession = db.prepare('SELECT id FROM tasks WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1');
function firstTaskIdBySession(sessionId) {
  const row = latestTaskIdBySession.get(String(sessionId));
  return row ? row.id : null;
}

/**
 * 统计同一「idea 名字 + 归属用户」下的任务总数（供打包版本号推导）。
 * 口径：**每次任务算一版**（不论成功/失败/停止）—— 与中台任务列表的版本列一致。
 * 用 SQLite json_extract 在库侧过滤，避免整表 JSON.parse（prd 等大对象）。
 */
const countTasksByNameStmt = db.prepare(`
  SELECT COUNT(*) AS n FROM tasks
  WHERE json_extract(data, '$.projectName') = ?
    AND COALESCE(json_extract(data, '$.sessionUsername'), '') = ?
`);
function countTasksByName(projectName, username) {
  try {
    const row = countTasksByNameStmt.get(String(projectName || ''), String(username || ''));
    return row ? Number(row.n) || 0 : 0;
  } catch {
    // 极端情况（SQLite 未编译 JSON1）：回退到整表扫描，正确性优先
    return loadTasks().filter((t) =>
      (t.projectName || '') === String(projectName || '') &&
      String(t.sessionUsername || '') === String(username || '')
    ).length;
  }
}

// ---- 用户（users 表）----
const upsertUser = db.prepare(`
  INSERT INTO users (id, username, password_hash, nickname, role, status, created_at,
                     byok_required, api_key, api_key_meta, menu_permissions, last_login_at, email, avatar, background, bg_opacity)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash,
                                nickname = excluded.nickname,
                                role = excluded.role,
                                status = excluded.status,
                                byok_required = excluded.byok_required,
                                api_key = excluded.api_key,
                                api_key_meta = excluded.api_key_meta,
                                menu_permissions = excluded.menu_permissions,
                                last_login_at = excluded.last_login_at,
                                email = excluded.email,
                                avatar = excluded.avatar,
                                background = excluded.background,
                                bg_opacity = excluded.bg_opacity
`);
const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
const getUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const getUserById = db.prepare('SELECT * FROM users WHERE id = ?');
const allUsers = db.prepare('SELECT * FROM users ORDER BY created_at DESC');

function saveUser(user) {
  if (!user || !user.id) return;
  const meta = user.api_key_meta == null ? null
    : (typeof user.api_key_meta === 'string' ? user.api_key_meta : JSON.stringify(user.api_key_meta));
  const perms = user.menu_permissions == null ? null
    : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));
  // BYOK Key 加密落库（AES-256-GCM，密钥派生自 data/.secret）；空值/已密文原样处理
  upsertUser.run(String(user.id), String(user.username), user.password_hash,
    user.nickname || null, user.role || 'user', user.status || 'active', user.created_at || now(),
    user.byok_required ? 1 : 0, user.api_key ? keyvault.encrypt(user.api_key) : null, meta, perms, user.last_login_at || null,
    user.email || null, user.avatar || null, user.background || null, user.bg_opacity || null);
}

// 读出的 api_key 为密文 → 解密后返回，对上层（publicUser / llm.cjs）透明
function decUser(row) {
  if (row && row.api_key) row.api_key = keyvault.decrypt(row.api_key);
  return row;
}

function findUserByUsername(username) {
  return decUser(getUserByUsername.get(String(username)) || null);
}

function findUserByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return e ? decUser(getUserByEmail.get(e) || null) : null;
}

function findUserById(id) {
  return decUser(getUserById.get(String(id)) || null);
}

function listUsers() {
  return allUsers.all().map(decUser);
}

// 对外字段裁剪（绝不带 password_hash 与明文 api_key；BYOK 只回掩码与校验状态）
function maskKey(key) {
  const s = String(key);
  return s.length <= 8 ? `${s.slice(0, 2)}***` : `${s.slice(0, 4)}***${s.slice(-4)}`;
}
function publicUser(row) {
  if (!row) return null;
  let meta = null;
  try { meta = row.api_key_meta ? JSON.parse(row.api_key_meta) : null; } catch { /* 损坏按未存处理 */ }
  let menuPermissions = null;
  try { menuPermissions = row.menu_permissions ? JSON.parse(row.menu_permissions) : null; } catch { /* 损坏按全权限 */ }
  return {
    id: row.id, username: row.username, nickname: row.nickname, role: row.role, status: row.status, created_at: row.created_at,
    email: row.email || null,
    avatarUrl: row.avatar || null,
    backgroundUrl: row.background && row.background !== 'none' ? row.background : null,
    bgNone: row.background === 'none', // 明确不使用背景图（优先级高于平台默认）
    bgOpacity: row.bg_opacity || null,
    byokRequired: !!row.byok_required,
    apiKeyMasked: row.api_key ? maskKey(row.api_key) : null,
    apiKeyVerified: !!(row.api_key && meta && meta.verifiedAt),
    apiKeyMeta: meta ? { provider: meta.provider, model: meta.model, verifiedAt: meta.verifiedAt } : null,
    menuPermissions, // null = 不限制（全部菜单）；数组 = 仅可访问列出的菜单 key
    lastLoginAt: row.last_login_at || null,
  };
}

// ---- 品牌设置（brand_settings，key-value 单值表）----
const upsertBrand = db.prepare(`
  INSERT INTO brand_settings (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);
const allBrand = db.prepare('SELECT key, value FROM brand_settings');

/** 批量保存品牌配置 { key: value } */
function saveBrandSettings(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (!k) continue;
    upsertBrand.run(String(k), v == null ? null : String(v), now());
  }
}

/** 读取全部品牌配置 → { key: value } */
function getBrandSettings() {
  const out = {};
  for (const row of allBrand.all()) out[row.key] = row.value;
  return out;
}

// ---- 邮件服务设置（mail_settings，key-value 单值表）----
// 独立于 brand_settings：后者经公开接口 GET /api/brand 全量返回，SMTP 授权码不能混在里面。
const upsertMail = db.prepare(`
  INSERT INTO mail_settings (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);
const allMail = db.prepare('SELECT key, value FROM mail_settings');

/** 批量保存邮件服务配置 { key: value }（value 为 null 时删除该 key） */
function saveMailSettings(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (!k) continue;
    if (v == null) db.prepare('DELETE FROM mail_settings WHERE key = ?').run(String(k));
    else upsertMail.run(String(k), String(v), now());
  }
}

/** 读取全部邮件服务配置 → { key: value } */
function getMailSettings() {
  const out = {};
  for (const row of allMail.all()) out[row.key] = row.value;
  return out;
}

// ---- 菜单配置（menu_settings：中台菜单显示名 + 排序）----
const upsertMenu = db.prepare(`
  INSERT INTO menu_settings (key, label, sort, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET label = excluded.label, sort = excluded.sort, updated_at = excluded.updated_at
`);
const allMenuSettings = db.prepare('SELECT key, label, sort FROM menu_settings');

/** 批量保存菜单配置 [{key, label, sort}] */
function saveMenuSettings(items) {
  if (!Array.isArray(items)) return;
  for (const it of items) {
    if (!it || !it.key) continue;
    upsertMenu.run(String(it.key), it.label == null ? null : String(it.label), parseInt(it.sort, 10) || 0, now());
  }
}

/** 读取全部菜单配置 → { key: {label, sort} } */
function loadMenuSettings() {
  const out = {};
  for (const row of allMenuSettings.all()) {
    out[row.key] = { label: row.label, sort: row.sort };
  }
  return out;
}

// ---- 工作流配置（workflows：按产品类型存一份配置 JSON；无存档的类型由编排层用内置默认兜底）----
const upsertWorkflow = db.prepare(`
  INSERT INTO workflows (type, data, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(type) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
`);
const getWorkflowStmt = db.prepare('SELECT type, data, updated_at FROM workflows WHERE type = ?');
const allWorkflowsStmt = db.prepare('SELECT type, data, updated_at FROM workflows');
const delWorkflowStmt = db.prepare('DELETE FROM workflows WHERE type = ?');

/** 保存某模式的工作流配置（v2：{baseMode, sortOrder, maxFixAttempts, checks, nodePrompts, nodeSkills, pages?, meta?}） */
function saveWorkflow(type, config) {
  if (!type) return;
  upsertWorkflow.run(String(type), JSON.stringify(config || {}), now());
}

/** 读取某类型工作流配置（无存档/损坏 → null，由编排层回退内置默认） */
function loadWorkflow(type) {
  const row = getWorkflowStmt.get(String(type));
  if (!row) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}

/** 全部工作流存档 → [{type, config, updatedAt}] */
function listWorkflows() {
  return allWorkflowsStmt.all().map((row) => {
    let config = null;
    try { config = JSON.parse(row.data); } catch { /* 损坏按默认兜底 */ }
    return { type: row.type, config, updatedAt: row.updated_at };
  });
}

/** 删除工作流存档（仅自定义模式会走这里；内置 5 个由 API 层拒绝删除） */
function deleteWorkflow(type) {
  if (!type) return;
  delWorkflowStmt.run(String(type));
}

// ---- Skill 仓库（skills：markdown 提示词片段，供工作流 LLM 节点挂载注入）----
// builtin=1 的为内置模板 Skill（builtin-skills.cjs 播种）：中台可看可改，不可删除。
const upsertSkill = db.prepare(`
  INSERT INTO skills (id, name, description, content, enabled, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
    content = excluded.content, enabled = excluded.enabled, updated_at = excluded.updated_at
`);
const allSkillsStmt = db.prepare('SELECT * FROM skills ORDER BY builtin DESC, updated_at DESC');

function publicSkill(row) {
  return {
    id: row.id, name: row.name, description: row.description || '',
    content: row.content, enabled: !!row.enabled, builtin: !!row.builtin,
    locked: !!row.locked,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** 新增/更新 skill：{id?, name, description?, content, enabled?} → {ok, skill} | {ok:false, status, error} */
function saveSkill(s) {
  const name = String(s.name || '').trim();
  const content = String(s.content || '');
  if (!name) return { ok: false, status: 400, error: 'skill 名称必填' };
  if (!content.trim()) return { ok: false, status: 400, error: 'skill 内容必填' };
  if (content.length > 64 * 1024) return { ok: false, status: 400, error: 'skill 内容超限（上限 64KB）' };
  const id = s.id || `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const existing = s.id ? getSkillRaw(s.id) : null;
  if (s.id && !existing) return { ok: false, status: 404, error: 'skill 不存在' };
  const ts = now();
  // builtin 标记只由播种程序设置，API 保存不改变（防把内置项"洗白"成可删）
  const builtin = existing && existing.builtin ? 1 : 0;
  upsertSkill.run(id, name, String(s.description || '').trim(), content, s.enabled === false ? 0 : 1, builtin, existing ? existing.created_at : ts, ts);
  return { ok: true, skill: publicSkill(getSkillRaw(id)) };
}

function getSkillRaw(id) {
  return db.prepare('SELECT * FROM skills WHERE id = ?').get(String(id)) || null;
}

/** 读 skill（供编排层拼接 prompt；未启用/不存在 → null） */
function loadSkill(id) {
  const row = getSkillRaw(id);
  return row && row.enabled ? row.content : null;
}

function listSkills() { return allSkillsStmt.all().map(publicSkill); }

/** 删除 skill（全部可删，含系统预置；删错了可重建/重新播种入口见管理端「新建 Skill」） */
function deleteSkill(id) {
  const row = getSkillRaw(id);
  if (!row) return { ok: false, status: 404, error: 'skill 不存在' };
  if (row.locked) return { ok: false, status: 400, error: '该 Skill 已锁定，请先解锁后再删除' };
  db.prepare('DELETE FROM skills WHERE id = ?').run(String(id));
  return { ok: true };
}

/** 锁定/解锁 skill（锁定后不可删除；解锁需双重验证，由 API 层校验密码+验证码后调用） */
function setSkillLocked(id, locked) {
  const row = getSkillRaw(id);
  if (!row) return { ok: false, status: 404, error: 'skill 不存在' };
  db.prepare('UPDATE skills SET locked = ?, updated_at = ? WHERE id = ?').run(locked ? 1 : 0, now(), String(id));
  return { ok: true, skill: publicSkill(getSkillRaw(id)) };
}

/** 播种内置模板 Skill：**仅首次**（kv 标记 seed_skills_v1）——之后删除不复活，由管理员自行重建 */
function seedBuiltinSkills() {
  if (kvGet('seed_skills_v1')) return;
  const ts = now();
  for (const s of BUILTIN_SKILLS) {
    if (getSkillRaw(s.id)) continue;
    upsertSkill.run(s.id, s.name, s.description || '', s.content, 1, 1, ts, ts);
  }
  kvSet('seed_skills_v1', now());
}

// ---- 轻量 kv（播种标记等元数据；不走 brand_settings 避免语义混杂）----
const kvGetStmt = db.prepare('SELECT v FROM kv WHERE k = ?');
const kvSetStmt = db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
function kvGet(k) { const r = kvGetStmt.get(String(k)); return r ? r.v : null; }
function kvSet(k, v) { kvSetStmt.run(String(k), String(v)); }

// ---- 邮件模板（mail_templates：管理员自定义的邮件主题/正文；无行 = 用内置默认）----
const upsertMailTpl = db.prepare(`
  INSERT INTO mail_templates (key, subject, body, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET subject = excluded.subject, body = excluded.body, updated_at = excluded.updated_at
`);
const getMailTplStmt = db.prepare('SELECT * FROM mail_templates WHERE key = ?');
const delMailTpl = db.prepare('DELETE FROM mail_templates WHERE key = ?');

function saveMailTemplate(key, subject, body) {
  upsertMailTpl.run(String(key), String(subject), String(body), now());
}
function getMailTemplate(key) {
  const r = getMailTplStmt.get(String(key));
  return r ? { subject: r.subject, body: r.body, updatedAt: r.updated_at } : null;
}
function deleteMailTemplate(key) { delMailTpl.run(String(key)); }

// ---- 邀请码（invite_codes）----
const insInvite = db.prepare('INSERT OR REPLACE INTO invite_codes (code, note, created_at) VALUES (?, ?, ?)');
const getInvite = db.prepare('SELECT * FROM invite_codes WHERE code = ?');
const allInvites = db.prepare('SELECT * FROM invite_codes ORDER BY created_at DESC');
const markInviteUsed = db.prepare('UPDATE invite_codes SET used_by = ?, used_at = ? WHERE code = ?');
const delInvite = db.prepare('DELETE FROM invite_codes WHERE code = ?');

function createInvite(code, note) {
  insInvite.run(String(code), note || null, now());
  return getInvite.get(String(code));
}
function listInvites() { return allInvites.all(); }
/** 预检邀请码可用（不消费）——注册流程用，先验码后建号 */
function consumeInvitePrecheck(code) {
  const row = getInvite.get(String(code));
  if (!row) return { ok: false, error: '邀请码不存在，请核对后重试' };
  if (row.used_by) return { ok: false, error: '邀请码已被使用，请获取新码' };
  return { ok: true };
}
function consumeInvite(code, username) {
  const row = getInvite.get(String(code));
  if (!row) return { ok: false, error: '邀请码不存在' };
  if (row.used_by) return { ok: false, error: '邀请码已被使用' };
  markInviteUsed.run(String(username), now(), String(code));
  return { ok: true };
}
function deleteInvite(code) { delInvite.run(String(code)); return true; }

// ---- 模型配置（model_configs）----
const insModel = db.prepare(`
  INSERT OR REPLACE INTO model_configs (id, provider, model, display_name, api_base, api_key, is_default, status, note, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const getModel = db.prepare('SELECT * FROM model_configs WHERE id = ?');
const allModels = db.prepare('SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC');
const setModelDefault = db.prepare('UPDATE model_configs SET is_default = ?, updated_at = ? WHERE id = ?');
const delModel = db.prepare('DELETE FROM model_configs WHERE id = ?');
const getDefaultModel = db.prepare("SELECT * FROM model_configs WHERE is_default = 1 AND status = 'active' LIMIT 1");

// 安全 P0 · C-3：平台兜底 Key 与用户 BYOK 一视同仁 —— 落库前 keyvault 加密（AES-256-GCM），
// 读出后解密，对上层（llm.cjs / admin-b.cjs）透明。
// keyvault.decrypt 对存量明文原样返回 → 老数据无需迁移即可继续工作。
function decryptModel(row) {
  if (!row) return null;
  return { ...row, api_key: row.api_key ? keyvault.decrypt(row.api_key) : row.api_key };
}

function saveModel(m) {
  insModel.run(String(m.id), m.provider, m.model, m.display_name || null, m.api_base || null,
    m.api_key ? keyvault.encrypt(m.api_key) : null, m.is_default ? 1 : 0, m.status || 'active', m.note || null,
    m.created_at || now(), m.updated_at || now());
  // 设默认时清掉其它默认
  if (m.is_default) {
    db.exec(`UPDATE model_configs SET is_default = 0 WHERE id <> '${String(m.id).replace(/'/g, "''")}'`);
  }
  return decryptModel(getModel.get(String(m.id)));
}
function findModel(id) { return decryptModel(getModel.get(String(id))); }
function listModels() { return allModels.all().map(decryptModel); }
function setDefaultModel(id, isDefault) {
  const row = getModel.get(String(id));
  if (!row) return null;
  if (isDefault) db.exec('UPDATE model_configs SET is_default = 0, updated_at = ?', [now()]);
  setModelDefault.run(isDefault ? 1 : 0, now(), String(id));
  return decryptModel(getModel.get(String(id)));
}
function deleteModel(id) { delModel.run(String(id)); return true; }
function defaultModel() { return decryptModel(getDefaultModel.get()); }
// 对外裁剪（api_key 半掩码）
function publicModel(row) {
  if (!row) return null;
  const key = row.api_key ? `${row.api_key.slice(0, 6)}***${row.api_key.slice(-4)}` : null;
  return { ...row, api_key: key };
}

// ---- 敏感词（sensitive_words）----
const insWord = db.prepare(`
  INSERT OR REPLACE INTO sensitive_words (id, level, word, category, enabled, note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`);
const getWord = db.prepare('SELECT * FROM sensitive_words WHERE id = ?');
const allWords = db.prepare('SELECT * FROM sensitive_words ORDER BY level, created_at DESC');
const updWord = db.prepare('UPDATE sensitive_words SET level = ?, category = ?, enabled = ?, note = ? WHERE id = ?');
const delWord = db.prepare('DELETE FROM sensitive_words WHERE id = ?');
const wordByText = db.prepare('SELECT * FROM sensitive_words WHERE word = ?');

function saveWord(w) {
  insWord.run(String(w.id), w.level || 'warn', String(w.word), w.category || null,
    w.enabled === false ? 0 : 1, w.note || null, w.created_at || now());
  return getWord.get(String(w.id));
}
function findWordById(id) { return getWord.get(String(id)) || null; }
function findWordByText(word) { return wordByText.get(String(word)) || null; }
function listWords() { return allWords.all(); }
function updateWord(id, patch) {
  const row = getWord.get(String(id));
  if (!row) return null;
  updWord.run(patch.level || row.level, patch.category ?? row.category,
    patch.enabled === undefined ? row.enabled : (patch.enabled ? 1 : 0),
    patch.note ?? row.note, String(id));
  return getWord.get(String(id));
}
function deleteWord(id) { delWord.run(String(id)); return true; }
function wordsByLevel(level) {
  return db.prepare('SELECT * FROM sensitive_words WHERE level = ? AND enabled = 1').all(String(level));
}

// ---- 行业模板（B4）----
const insIndustryTpl = db.prepare(`
  INSERT INTO industry_templates (id, mode, name, desc, sort_order, enabled, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    mode = excluded.mode, name = excluded.name, desc = excluded.desc,
    sort_order = excluded.sort_order, enabled = excluded.enabled, updated_at = excluded.updated_at`);
const allIndustryTpl = db.prepare('SELECT * FROM industry_templates ORDER BY mode, sort_order, id');
const getIndustryTpl = db.prepare('SELECT * FROM industry_templates WHERE id = ?');
const delIndustryTpl = db.prepare('DELETE FROM industry_templates WHERE id = ?');
const cntIndustryTpl = db.prepare('SELECT COUNT(*) AS n FROM industry_templates');

function listIndustryTemplates() { return allIndustryTpl.all(); }
function findIndustryTemplate(id) { return getIndustryTpl.get(String(id)) || null; }
function saveIndustryTemplate(t) {
  insIndustryTpl.run(
    String(t.id), String(t.mode), String(t.name), t.desc == null ? null : String(t.desc),
    Number(t.sort_order) || 0, t.enabled === 0 ? 0 : 1,
    t.created_at || now(), now(),
  );
  return findIndustryTemplate(t.id);
}
function deleteIndustryTemplate(id) { delIndustryTpl.run(String(id)); return true; }
function countIndustryTemplates() { return Number(cntIndustryTpl.get().n) || 0; }

/**
 * 按 mode 分组下发（结构保持与旧硬编码一致：`{ mode: [{id,name,desc}] }`，用户端零改动）。
 * @param {{onlyEnabled?:boolean}} opts
 */
function groupIndustryTemplates({ onlyEnabled = true } = {}) {
  const out = {};
  for (const row of listIndustryTemplates()) {
    if (onlyEnabled && !row.enabled) continue;
    (out[row.mode] = out[row.mode] || []).push({ id: row.id, name: row.name, desc: row.desc || '' });
  }
  return out;
}

/**
 * 首次播种行业模板（把内置清单落库；仅一次，之后中台可自由增删改，删除不复活）。
 * 数据由调用方传入（避免 db ↔ question-bank 循环 require）。
 * @param {Object} grouped 形如 `{ site: [{id,name,desc}], ... }`
 * @returns {number} 播种条数
 */
function seedIndustryTemplatesIfEmpty(grouped) {
  if (kvGet('seed_industry_templates_v1')) return 0;
  let n = 0;
  for (const [mode, list] of Object.entries(grouped || {})) {
    (list || []).forEach((tpl, i) => {
      if (!tpl || !tpl.id) return;
      saveIndustryTemplate({ id: tpl.id, mode, name: tpl.name || tpl.id, desc: tpl.desc || '', sort_order: i, enabled: 1 });
      n++;
    });
  }
  kvSet('seed_industry_templates_v1', now());
  return n;
}

// ---- B13 知识库 ----
const insKb = db.prepare(`
  INSERT INTO knowledge_bases (id, name, description, enabled, builtin, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name, description = excluded.description,
    enabled = excluded.enabled, updated_at = excluded.updated_at`);
const allKbStmt = db.prepare('SELECT * FROM knowledge_bases ORDER BY updated_at DESC');
const getKbStmt = db.prepare('SELECT * FROM knowledge_bases WHERE id = ?');
const delKbStmt = db.prepare('DELETE FROM knowledge_bases WHERE id = ?');
const cntKbStmt = db.prepare('SELECT COUNT(*) AS n FROM knowledge_bases');

const insKbDoc = db.prepare(`
  INSERT INTO knowledge_docs (id, kb_id, title, content, sort_order, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title, content = excluded.content,
    sort_order = excluded.sort_order, updated_at = excluded.updated_at`);
const docsByKbStmt = db.prepare('SELECT * FROM knowledge_docs WHERE kb_id = ? ORDER BY sort_order, created_at');
const getKbDocStmt = db.prepare('SELECT * FROM knowledge_docs WHERE id = ?');
const delKbDocStmt = db.prepare('DELETE FROM knowledge_docs WHERE id = ?');
const delDocsByKbStmt = db.prepare('DELETE FROM knowledge_docs WHERE kb_id = ?');
const cntDocsByKbStmt = db.prepare('SELECT COUNT(*) AS n FROM knowledge_docs WHERE kb_id = ?');

function listKnowledgeBases() { return allKbStmt.all(); }
function findKnowledgeBase(id) { return getKbStmt.get(String(id)) || null; }
function saveKnowledgeBase(kb) {
  insKb.run(
    String(kb.id), String(kb.name),
    kb.description == null ? '' : String(kb.description),
    kb.enabled === 0 ? 0 : 1, kb.builtin ? 1 : 0,
    kb.created_at || now(), now(),
  );
  return findKnowledgeBase(kb.id);
}
/** 删除知识库（级联删除其下条目） */
function deleteKnowledgeBase(id) {
  delDocsByKbStmt.run(String(id));
  delKbStmt.run(String(id));
  return true;
}
function countKnowledgeBases() { return Number(cntKbStmt.get().n) || 0; }

function listKnowledgeDocs(kbId) { return docsByKbStmt.all(String(kbId)); }
function findKnowledgeDoc(id) { return getKbDocStmt.get(String(id)) || null; }
function saveKnowledgeDoc(doc) {
  insKbDoc.run(
    String(doc.id), String(doc.kb_id), String(doc.title), String(doc.content),
    Number(doc.sort_order) || 0, doc.created_at || now(), now(),
  );
  return findKnowledgeDoc(doc.id);
}
function deleteKnowledgeDoc(id) { delKbDocStmt.run(String(id)); return true; }
function countKnowledgeDocs(kbId) { return Number(cntDocsByKbStmt.get(String(kbId)).n) || 0; }

/** 知识库注入上限（与设计 §3.2 一致） */
const KB_ITEM_MAX_CHARS = 2000;   // 单条正文上限（超出截断并标注）
const KB_BUDGET_CHARS = 8000;     // 单节点知识库注入总量上限

/**
 * 生成时取知识库文本（B13 注入用）。
 * - **停用库静默跳过**（设计 §3.2 决策：不报错、不中断任务）；
 * - 单条超 2000 字截断并标注「（已截断）」；累计超预算即停止。
 * @param {string[]} kbIds 挂载的知识库 id
 * @param {number} [budget] 字符预算
 * @returns {string[]} 每个条目的文本块（调用方 join）
 */
function loadKnowledgeText(kbIds, budget = KB_BUDGET_CHARS) {
  const blocks = [];
  let used = 0;
  for (const id of kbIds || []) {
    const kb = findKnowledgeBase(id);
    if (!kb || !kb.enabled) continue;   // 停用 → 静默跳过
    for (const d of listKnowledgeDocs(id)) {
      if (used >= budget) return blocks;
      let body = String(d.content || '').trim();
      if (!body) continue;
      let cut = false;
      if (body.length > KB_ITEM_MAX_CHARS) { body = body.slice(0, KB_ITEM_MAX_CHARS); cut = true; }
      const remain = budget - used;
      if (body.length > remain) { body = body.slice(0, remain); cut = true; }
      if (!body) return blocks;
      blocks.push(`### ${d.title}${cut ? '（已截断）' : ''}\n${body}`);
      used += body.length;
    }
  }
  return blocks;
}

// 播种内置模板 Skill（幂等；须在 upsertSkill 定义之后执行）
seedBuiltinSkills();

module.exports = {
  saveSession, loadSession, saveTask, loadTask, loadTasks, loadTasksBySession, firstTaskIdBySession,
  countTasksByName,
  saveUser, findUserByUsername, findUserByEmail, findUserById, listUsers, publicUser,
  createInvite, listInvites, consumeInvite, consumeInvitePrecheck, deleteInvite,
  saveModel, findModel, listModels, setDefaultModel, deleteModel, defaultModel, publicModel,
  saveWord, findWordById, findWordByText, listWords, updateWord, deleteWord, wordsByLevel,
  saveBrandSettings, getBrandSettings, saveMenuSettings, loadMenuSettings,
  saveMailSettings, getMailSettings,
  saveWorkflow, loadWorkflow, listWorkflows, deleteWorkflow, kvGet, kvSet,
  saveMailTemplate, getMailTemplate, deleteMailTemplate,
  listIndustryTemplates, findIndustryTemplate, saveIndustryTemplate, deleteIndustryTemplate,
  countIndustryTemplates, groupIndustryTemplates, seedIndustryTemplatesIfEmpty,
  listKnowledgeBases, findKnowledgeBase, saveKnowledgeBase, deleteKnowledgeBase, countKnowledgeBases,
  listKnowledgeDocs, findKnowledgeDoc, saveKnowledgeDoc, deleteKnowledgeDoc, countKnowledgeDocs,
  loadKnowledgeText, KB_ITEM_MAX_CHARS, KB_BUDGET_CHARS,
  saveSkill, loadSkill, listSkills, deleteSkill, setSkillLocked, seedBuiltinSkills,
  db,
};
