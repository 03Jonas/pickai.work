/**
 * pickai.work · B-101 · 本地持久化层（node:sqlite 内置，零依赖）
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
const crypto = require('node:crypto');
const { BUILTIN_SKILLS } = require('./builtin-skills.cjs');
const keyvault = require('./keyvault.cjs');

const { DATA_DIR } = require('./paths.cjs'); // V2.0：数据目录可经 JAI_DATA_DIR 指定（多实例隔离）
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
    updated_at TEXT NOT NULL,
    ignored    INTEGER NOT NULL DEFAULT 0   -- 1=中台已忽略（任务总览隐藏；不改任务状态，2026-10-09）
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_session ON tasks(session_id);
  -- 项目表（2026-10-25 · 仓库化改造）：一个「项目名 + 归属用户」= 一个项目 = 一个仓库。
  -- 改造前项目只是前端按 projectName 聚合出来的虚拟概念，DB 里没有实体 →
  --   ① projectId 每版都新生成（p_<taskId>）→ 同一项目的各版本互不相干，无法形成「一个仓库」；
  --   ② 项目改名会分裂成两个项目；同名不同用户会互相干扰。
  -- 本表把项目升为一等实体：(owner, name) 唯一 → 稳定 projectId → 版本共享同一棵源码树。
  CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    owner       TEXT NOT NULL,          -- 归属用户名（与 task.sessionUsername 同口径）
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    data        TEXT NOT NULL           -- JSON：{ repoPath, currentVersion, tags:[...] }
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_owner_name ON projects(owner, name);
  -- AI 测试通道（2026-10-09）：中台下发指令 → 以「AI 测试组」里的真实账号身份跑一遍用户端完整流程。
  -- 产物天然落在该账号名下（项目名以 AI+ 开头），人工登录该账号查看即可，不做独立报告页。
  CREATE TABLE IF NOT EXISTS ai_runs (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,        -- 用哪个真实账号跑（须在「AI 测试组」内）
    username     TEXT,                 -- 冗余，便于列表展示
    workflow     TEXT,                 -- 被测工作流（mode key）
    instruction  TEXT NOT NULL,        -- 中台下发的测试指令原文
    project_name TEXT,                 -- 实际项目名（AI+ 前缀，由执行器生成）
    session_id   TEXT,                 -- 用户端会话 id
    task_id      TEXT,                 -- 产生的用户端任务 id（构建完成后有值）
    status       TEXT NOT NULL,        -- queued / running / done / failed / stopped
    step         TEXT,                 -- 当前阶段（建会话 / 需求对话 / 需求书 / 构建 / 完成）
    error        TEXT,
    log          TEXT,                 -- 逐行日志（JSON 数组字符串）
    created_by   TEXT,                 -- 发起人的中台账号 id
    created_at   TEXT NOT NULL,
    started_at   TEXT,
    finished_at  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ai_runs_created ON ai_runs(created_at);
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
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
    bg_opacity TEXT,
    bar_opacity TEXT,  -- 首页「我的项目」栏底色不透明度（0-100；空 = 100 不透明）
    vers_opacity TEXT, -- 首页「版本」栏底色不透明度（0-100；空 = 100 不透明）
    detail_opacity TEXT, -- 首页右栏「版本详情」底色不透明度（0-100；空 = 100 不透明）
    is_support INTEGER NOT NULL DEFAULT 0, -- 是否为客服（可被用户端选择为客户支持人员）
    support_types TEXT                       -- 客服负责的工单类型（JSON 数组；NULL/空 = 全类型）
  );
  CREATE TABLE IF NOT EXISTS invite_codes (
    code        TEXT PRIMARY KEY,
    note        TEXT,
    used_by     TEXT,
    used_at     TEXT,
    group_id    TEXT,                        -- 绑定的用户分组（空 = 不绑定 → 注册后归「未分组」）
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
  CREATE TABLE IF NOT EXISTS word_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,      -- 分组名（唯一；系统组「未分组」由 system 标记）
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组（不可删/不可改名）
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,      -- 分组名（唯一；系统组「未分组」由 system 标记）
    parent_id  TEXT,                      -- 空 = 顶级；子分组见 15-用户分组与工作流授权
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组「未分组」（不可删/不可改名）
    created_at TEXT NOT NULL
  );
  -- 工作流分组（2026-10-12）：中台两栏管理 + 用户端标签；**仅组织维度，不参与授权**
  CREATE TABLE IF NOT EXISTS workflow_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,      -- 分组名（唯一；系统组「未分组」由 system 标记）
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组（不可删/不可改名）
    created_at TEXT NOT NULL
  );
  -- Skill 分组（2026-10-15）：与工作流分组同款，**仅用于整理**（Skill 无受众/授权概念）
  CREATE TABLE IF NOT EXISTS skill_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,      -- 分组名（唯一；系统组「未分组」由 system 标记）
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组（不可删/不可改名）
    created_at TEXT NOT NULL
  );
  -- 知识库分组（2026-10-17）：与 Skill 分组同为**纯组织维度**（不参与挂载/授权）
  CREATE TABLE IF NOT EXISTS knowledge_groups (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    sort       INTEGER NOT NULL DEFAULT 10,
    system     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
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
    updated_at TEXT NOT NULL,
    created_at TEXT                       -- 创建时间（首次落库写入，之后保存不改；老库迁移回填 updated_at）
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
  -- 邮件模板（2026-10-11 起支持**多语言**）：同一 key 可有 zh / en 两套主题与正文。
  -- 无行 = 用内置默认（mail-template.cjs DEFAULTS）；默认发送语言存 mail_settings.mail_lang。
  CREATE TABLE IF NOT EXISTS mail_templates (
    key        TEXT NOT NULL,                 -- verify_code / task_done / task_failed
    lang       TEXT NOT NULL DEFAULT 'zh',    -- zh / en
    subject    TEXT NOT NULL,
    body       TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (key, lang)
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
  CREATE TABLE IF NOT EXISTS tickets (
    id               TEXT PRIMARY KEY,
    user_id          TEXT NOT NULL,                    -- 提交者（真人 / AI 账号共用 users.id）
    type             TEXT NOT NULL,                    -- suggestion 建议 / workflow 工作流 / bug 问题 / other 其他
    title            TEXT NOT NULL,
    content          TEXT NOT NULL,                    -- 用户原始输入
    content_polished TEXT,                             -- AI 润色后的文本（可选，失败为 NULL）
    status           TEXT NOT NULL DEFAULT 'pending',  -- pending / auto_created / done / rejected
    ai_result        TEXT,                             -- 自动处理结果（如生成的工作流 mode key）
    rule_hit         TEXT,                             -- 命中的判定规则（可审计）
    handler          TEXT,                             -- 处理人（中台用户名）
    admin_note       TEXT,
    digest_at        TEXT,                             -- 最后一次被汇总邮件带走的时间
    attachments      TEXT,                             -- 附件（JSON 数组 [{name,url,size}]）
    user_read_at     TEXT,                             -- 用户上次查看时间（算「有新回复」用）
    admin_read_at    TEXT,                             -- 中台上次查看时间（算「未读」用；2026-10-04 状态改为 未读/已读/关闭）
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    handled_at       TEXT,
    support_id       TEXT                              -- 分配/选择的客服（users.id，中台 is_support 账号）
  );
  CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, created_at DESC);
  CREATE TABLE IF NOT EXISTS ticket_comments (
    id          TEXT PRIMARY KEY,
    ticket_id   TEXT NOT NULL,
    author_id   TEXT NOT NULL,
    author_role TEXT NOT NULL,             -- user 提交者 / admin 中台
    author_name TEXT,
    content     TEXT NOT NULL,
    auto        INTEGER NOT NULL DEFAULT 0,  -- 停用（2026-10-04 曾试作自动回复标记，已取消；列保留避免 DDL 回滚）
    attachments TEXT,                        -- 回复附件（JSON 数组 [{name,url,size}]；2026-10-04 沟通支持发文件）
    created_at  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ticket_comments ON ticket_comments(ticket_id, created_at);
  -- ---- 公告（中台发布 → 用户端消息中心；富文本 + 定向推送 + 撤回）----
  CREATE TABLE IF NOT EXISTS announcements (
    id             TEXT PRIMARY KEY,
    title          TEXT NOT NULL,
    content_html   TEXT NOT NULL,
    publisher_id   TEXT NOT NULL,
    publisher_name TEXT,
    scope          TEXT NOT NULL DEFAULT 'public',  -- public 全体 / group 分组 / user 指定人
    target_ids     TEXT,                            -- JSON：{groupIds:[...]} 或 {userIds:[...]}
    status         TEXT NOT NULL DEFAULT 'published', -- published / retracted
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    retracted_at   TEXT
  );
  CREATE TABLE IF NOT EXISTS announcement_reads (
    announcement_id TEXT NOT NULL,
    user_id         TEXT NOT NULL,
    read_at         TEXT NOT NULL,
    PRIMARY KEY (announcement_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_ann_reads_user ON announcement_reads(user_id);

`);

// 存量库增量迁移：users 表补 BYOK 三列（幂等；ALTER 对已有行按 DEFAULT 0 填充
// → 老用户 byok_required=0，天然豁免强制绑定，符合「仅新注册用户生效」）
for (const migration of [
  // 2026-10-16 · 项目改名：品牌文案统一为 `pickai.work`（幂等，重复执行无副作用）
  // ⚠️ WHERE 用**精确品牌名**判据（`·` 与 `-` 不在 base64 字符集）→ 不会误伤加密列 / 图片 dataURL
  "UPDATE brand_settings SET value = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(value, 'JAI · work', 'pickai.work'), 'JAI·work', 'pickai.work'), 'JAI-work', 'pickai.work'), 'JAI-OS', 'pickai.work'), 'JaiOS', 'pickai.work') WHERE value LIKE '%JAI·work%' OR value LIKE '%JAI-work%' OR value LIKE '%JAI-OS%' OR value LIKE '%JaiOS%' OR value LIKE '%JAI · work%'",
  'ALTER TABLE users ADD COLUMN byok_required INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN api_key TEXT',
  'ALTER TABLE users ADD COLUMN api_key_meta TEXT',
  'ALTER TABLE users ADD COLUMN menu_permissions TEXT',
  'ALTER TABLE users ADD COLUMN last_login_at TEXT',
  'ALTER TABLE users ADD COLUMN email TEXT',
  'ALTER TABLE users ADD COLUMN avatar TEXT',
  // 2026-10-05 字段合并：users.nickname 与 username 语义重复 → 移除 nickname（登录名即展示名）
  'ALTER TABLE users DROP COLUMN nickname',
  'ALTER TABLE ticket_comments ADD COLUMN auto INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN background TEXT',
  'ALTER TABLE users ADD COLUMN bg_opacity TEXT',
  // 首页左/中两栏的底色不透明度（0-100，空 = 100 不透明；2026-10-06 由用户在「界面背景」里自调）
  'ALTER TABLE users ADD COLUMN bar_opacity TEXT',
  'ALTER TABLE users ADD COLUMN vers_opacity TEXT',
  // 首页右栏（版本详情 / 新建表单）底色不透明度（同 0-100 口径，2026-10-26 用户要求与前两栏一致）
  'ALTER TABLE users ADD COLUMN detail_opacity TEXT',
  'ALTER TABLE skills ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE skills ADD COLUMN locked INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE skills ADD COLUMN group_id TEXT', // Skill 分组（2026-10-15；空 = 未分组）
  'ALTER TABLE knowledge_bases ADD COLUMN group_id TEXT', // 知识库分组（2026-10-17；空 = 未分组）
  // 敏感词分组（2026-10-02：原 category 自由文本升级为分组实体，词条挂 group_id）
  'ALTER TABLE sensitive_words ADD COLUMN group_id TEXT',
  'ALTER TABLE users ADD COLUMN group_id TEXT', // 用户分组（15-用户分组与工作流授权；空 = 未分组）
  'ALTER TABLE tickets ADD COLUMN attachments TEXT', // 工单附件（JSON 数组 [{name,url,size}]）
  'ALTER TABLE tickets ADD COLUMN user_read_at TEXT', // 用户上次查看时间（算「有新回复」用）
  'ALTER TABLE tickets ADD COLUMN admin_read_at TEXT', // 中台上次查看时间（算「未读」用）
  'ALTER TABLE ticket_comments ADD COLUMN attachments TEXT', // 工单回复附件（JSON 数组；2026-10-04）
  'ALTER TABLE workflows ADD COLUMN created_at TEXT', // 工作流创建时间（2026-10-06；老库回填见下方 UPDATE）
  'ALTER TABLE invite_codes ADD COLUMN group_id TEXT', // 邀请码绑定的用户分组（2026-10-08；空 = 不绑定）
  'ALTER TABLE tasks ADD COLUMN ignored INTEGER NOT NULL DEFAULT 0', // 中台「忽略」标记（2026-10-09；只影响任务总览显示，不改任务状态）
  // V2.2（2026-10-17）：终端推送来源的内容 hash。独立成列而非塞在 data.__terminal 里 ——
  // 实例侧编辑会用表单数据重建对象，塞 data 里的溯源信息会被冲掉 → 终端误判「内容变了」而覆盖实例改动。
  'ALTER TABLE tasks ADD COLUMN terminal_hash TEXT',
  // V2.2（2026-10-17）：终端推送来源 hash（Skill / 知识库同样加）。独立成列而非塞在 data 里 ——
  // 实例侧编辑会用表单数据重建对象，塞 data 里的溯源会被冲掉 → 终端误判「内容变了」而覆盖实例改动。
  'ALTER TABLE skills ADD COLUMN terminal_hash TEXT',
  'ALTER TABLE knowledge_bases ADD COLUMN terminal_hash TEXT',
  // M3-05（2026-10-14）：中台账号「首次登录须改密」标记（终端下发 admin 模板 / 重置口令时置 1）
  'ALTER TABLE console_accounts ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0',
]) {
  try { db.exec(migration); } catch { /* 列已存在，跳过 */ }
}

// 邮件模板双语迁移（2026-10-11，幂等）：主键由 key → (key, lang)，支持中/英两套模板。
// 存量行（旧表无 lang 列）一律视为中文，重建表后原样保留；新库建表已含 lang 列 → 直接跳过。
// 用 try/catch + 事务：迁移失败不阻断启动（退化为「读不到模板 → 用内置默认」，功能仍可用）。
try {
  const cols = db.prepare('PRAGMA table_info(mail_templates)').all().map((c) => c.name);
  if (!cols.includes('lang')) {
    db.exec('BEGIN');
    db.exec(`CREATE TABLE mail_templates_new (
      key TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'zh',
      subject TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (key, lang))`);
    db.exec("INSERT INTO mail_templates_new (key, lang, subject, body, updated_at) SELECT key, 'zh', subject, body, updated_at FROM mail_templates");
    db.exec('DROP TABLE mail_templates');
    db.exec('ALTER TABLE mail_templates_new RENAME TO mail_templates');
    db.exec('COMMIT');
    console.log('[邮件模板] 已升级为多语言（中/英），存量模板归入中文');
  }
} catch { try { db.exec('ROLLBACK'); } catch { /* 忽略 */ } }

// 任务归属查询索引（2026-10-07 性能优化）。
// 背景：/api/my/tasks 原为「loadTasks() 全表 JSON.parse → JS 过滤」，任务总量增长后线性变慢。
// 改为在 SQL 侧用 json_extract 过滤（见 loadTasksByOwner），这里补表达式索引让过滤走索引。
// 用 try/catch：万一 SQLite 未编译 JSON1，索引建不上也不影响功能（仅退化为全表扫描）。
for (const idx of [
  "CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(json_extract(data, '$.userId'))",
  "CREATE INDEX IF NOT EXISTS idx_tasks_session_user ON tasks(json_extract(data, '$.sessionUsername'))",
]) {
  try { db.exec(idx); } catch { /* 忽略（无 JSON1 时退化） */ }
}

// 工作流创建时间回填（2026-10-06，幂等）：老库新加的 created_at 为空 → 用 updated_at 兜底
// （存量工作流的真实创建时间已不可考，取「最后修改时间」作为最接近的近似值，至少不显示空）
try {
  db.exec("UPDATE workflows SET created_at = updated_at WHERE created_at IS NULL OR created_at = ''");
} catch { /* 忽略 */ }

// 模型「单活跃」收敛（2026-10-09，幂等）：规则改为同一时间只允许一个 active 模型（平台兜底唯一）。
// 存量库可能有多条 active → 保留「优先原默认(is_default)，其次最近更新」的那条，其余置 disabled。
try {
  const act = db.prepare("SELECT id FROM model_configs WHERE status = 'active' ORDER BY is_default DESC, updated_at DESC").all();
  if (act.length > 1) {
    db.prepare("UPDATE model_configs SET status = 'disabled' WHERE status = 'active' AND id <> ?").run(act[0].id);
    console.log(`[模型配置] 单活跃收敛：保留 ${act[0].id}，其余 ${act.length - 1} 个已停用`);
  }
} catch { /* 忽略 */ }

// 菜单排序迁移（2026-10-10，幂等）：新菜单「工作流指令化」(aiTest) 必须落在「工作流」之后。
// 背景：menu_settings 用**连续整数** 1..N 排序，未配置的项回退 `100 + i` → 新菜单会被排到最后。
// 做法：先把 workflows 之后的所有项 sort +1 腾位，再以「workflows.sort + 1」写入 aiTest。
// 幂等条件：aiTest 尚无配置行时才执行；空表（全新库）不处理 —— 那种情况走 MENUS 默认顺序即可。
try {
  const has = db.prepare("SELECT 1 FROM menu_settings WHERE key = 'aiTest'").get();
  if (!has) {
    const rows = db.prepare('SELECT key, sort FROM menu_settings ORDER BY sort').all();
    const wf = rows.find((r) => r.key === 'workflows');
    if (wf) {
      const base = Number(wf.sort) + 1;
      db.prepare('UPDATE menu_settings SET sort = sort + 1 WHERE sort >= ?').run(base);
      db.prepare('INSERT INTO menu_settings (key, label, sort, updated_at) VALUES (?, ?, ?, ?)')
        .run('aiTest', null, base, new Date().toISOString()); // ⚠️ 本块在 `const now` 之前执行，不能用 now()（TDZ 抛错 → 只做一半）
      console.log(`[菜单] 已将「工作流指令化」插入到第 ${base} 位（工作流之后）`);
    }
  }
} catch { /* 忽略 */ }

// 数据迁移（2026-10-03）：用户端 AI 调用只走 BYOK（byokOnly，不消耗平台兜底 Key），
// 未绑定 Key 的普通用户实际不可用。历史代开账号（byok_required=0 且无 Key）不会弹绑定门禁
// → 统一补标为 1，登录后强制引导绑定。幂等；中台账号（admin）不参与。
try {
  db.exec("UPDATE users SET byok_required = 1 WHERE role = 'user' AND byok_required = 0 AND (api_key IS NULL OR api_key = '')");
} catch { /* 忽略 */ }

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
const getTaskRowStmt = db.prepare('SELECT id, session_id, terminal_hash FROM tasks WHERE id = ?');
const allTasks = db.prepare('SELECT data, ignored FROM tasks');
const setTaskTermHash = db.prepare('UPDATE tasks SET terminal_hash = ? WHERE id = ?');

/** 取 task 的行级字段（id / session_id / terminal_hash）—— 终端推送的 hash 比对用 */
function getTaskRow(id) {
  return getTaskRowStmt.get(String(id)) || null;
}

/** 写 task 的终端来源 hash（终端推送落地用；null = 本地自建） */
function setTaskTerminalHash(id, hash) {
  setTaskTermHash.run(hash == null ? null : String(hash), String(id));
}
const tasksBySession = db.prepare('SELECT data FROM tasks WHERE session_id = ?');
const setTaskIgnoredStmt = db.prepare('UPDATE tasks SET ignored = ? WHERE id = ?');

// ---- AI 测试通道（ai_runs，2026-10-09）----
// 注意：ON CONFLICT 的更新列表里**不含** user_id / instruction / created_by / created_at（不可变字段）
const insAiRun = db.prepare(`
  INSERT INTO ai_runs (id, user_id, username, workflow, instruction, project_name, session_id, task_id,
                       status, step, error, log, created_by, created_at, started_at, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    username = excluded.username, workflow = excluded.workflow, project_name = excluded.project_name,
    session_id = excluded.session_id, task_id = excluded.task_id,
    status = excluded.status, step = excluded.step, error = excluded.error, log = excluded.log,
    started_at = excluded.started_at, finished_at = excluded.finished_at
`);
const getAiRun = db.prepare('SELECT * FROM ai_runs WHERE id = ?');
const allAiRuns = db.prepare('SELECT * FROM ai_runs ORDER BY created_at DESC LIMIT 200');
const delAiRunStmt = db.prepare('DELETE FROM ai_runs WHERE id = ?');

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

function saveTask(task, opts = {}) {
  if (!task || !task.taskId) return;
  // 2026-10-17：`zhong_` 前缀是**终端统一下发格式**（见 agent.applyTerminalWorkflows 的
  // `zhong_年月日_编码`）—— 自建会话不得使用，否则会与终端推送来的撞车、被当成终端内容删掉。
  // 仅终端落地路径可传 { internal: true } 绕过。
  if (!opts.internal && String(task.sessionId || '').startsWith('zhong_')) {
    throw new Error('sessionId 不得使用 zhong_ 前缀（终端统一下发格式，实例侧保留）');
  }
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
    // ignored 只作中台「任务总览」的隐藏标记，不写进任务数据本身（任务状态保持原样）
    try { out.push({ ...JSON.parse(row.data), ignored: !!row.ignored }); } catch { /* 跳过损坏行 */ }
  }
  return out;
}

/**
 * 中台「忽略」标记（2026-10-09）：只影响任务总览的显示，**不改任务状态**。
 * 注意 upsertTask 的 ON CONFLICT 更新列表里不含 ignored → 后续任务保存不会重置该标记。
 * @returns {boolean} 是否命中任务
 */
function setTaskIgnored(id, ignored) {
  return setTaskIgnoredStmt.run(ignored ? 1 : 0, String(id)).changes > 0;
}

// ---- AI 测试 run（ai_runs）----
/**
 * 行 → 对象：**统一转成 camelCase**（与 saveAiRun 的入参对称），log 解析为数组。
 * ⚠️ 必须映射：表列是 snake_case，调用方（ai-test.cjs / 前端）读的是 camelCase，
 *    漏映射会让 run.userId / run.projectName 全成 undefined（2026-10-09 踩过）。
 */
function decodeAiRun(row) {
  if (!row) return null;
  let log = [];
  try { log = JSON.parse(row.log || '[]'); } catch { log = []; }
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    workflow: row.workflow,
    instruction: row.instruction,
    projectName: row.project_name,
    sessionId: row.session_id,
    taskId: row.task_id,
    status: row.status,
    step: row.step,
    error: row.error,
    log,
    createdBy: row.created_by,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}
function saveAiRun(r) {
  insAiRun.run(String(r.id), String(r.userId), r.username || null, r.workflow || null,
    String(r.instruction || ''), r.projectName || null, r.sessionId || null, r.taskId || null,
    r.status || 'queued', r.step || null, r.error || null,
    JSON.stringify(Array.isArray(r.log) ? r.log : []), r.createdBy || null,
    r.createdAt || now(), r.startedAt || null, r.finishedAt || null);
  return decodeAiRun(getAiRun.get(String(r.id)));
}
function loadAiRun(id) { return decodeAiRun(getAiRun.get(String(id))); }
function listAiRuns() { return allAiRuns.all().map(decodeAiRun); }

/**
 * 批量删除测试记录（中台操作记录）。
 * ⚠️ 只删 `ai_runs` 行 —— **不碰用户端的 sessions / tasks / 产物**：
 *    AI 测试跑出来的项目属于那个真实账号，是它的正常数据，删记录不该连带删项目（2026-10-10 用户明确要求）。
 * @returns {number} 实际删除条数
 */
function deleteAiRuns(ids) {
  let n = 0;
  for (const id of (Array.isArray(ids) ? ids : [])) {
    try { n += delAiRunStmt.run(String(id)).changes; } catch { /* 单条失败不影响其余 */ }
  }
  return n;
}

function loadTasksBySession(sessionId) {
  const out = [];
  for (const row of tasksBySession.all(String(sessionId))) {
    try { out.push(JSON.parse(row.data)); } catch { /* 跳过损坏行 */ }
  }
  return out;
}

/**
 * 按归属用户取任务（2026-10-07 性能优化）。
 *
 * 归属口径与 index.cjs 的 `ownsTask` 完全一致：**task.userId 优先，存量任务回退 task.sessionUsername**
 * （startBuild 两个字段都会写，故正常任务必定命中其中之一）。
 *
 * 与 `loadTasks()` 的区别：过滤下推到 SQL（json_extract + 表达式索引），**只 JSON.parse 命中行** ——
 * 任务总量增长时，列表接口耗时不再随全表线性上升。
 */
const tasksByOwner = db.prepare(`
  SELECT data FROM tasks
  WHERE json_extract(data, '$.userId') = ?
     OR json_extract(data, '$.sessionUsername') = ?
`);
function loadTasksByOwner(userId, username) {
  const out = [];
  try {
    for (const row of tasksByOwner.all(String(userId), String(username || ''))) {
      try { out.push(JSON.parse(row.data)); } catch { /* 跳过损坏行 */ }
    }
    return out;
  } catch {
    // 极端情况（SQLite 未编译 JSON1）→ 回退全表扫描，正确性优先
    return loadTasks().filter((t) => {
      if (t.userId) return String(t.userId) === String(userId);
      return String(t.sessionUsername || '') === String(username || '');
    });
  }
}

/**
 * 批量取会话（消除 N+1）。
 * 原先列表接口对每条任务单独 `loadSession()` 一次 —— 任务越多，SQL 往返次数线性上升。
 * @param {Array<string|null|undefined>} ids
 * @returns {Map<string, object>} id → 会话对象（缺失的不在 Map 里）
 */
function loadSessionsByIds(ids) {
  const uniq = [...new Set((ids || []).map((x) => String(x || '')).filter(Boolean))];
  const map = new Map();
  if (!uniq.length) return map;
  const CHUNK = 500; // SQLite 变量数上限（默认 999）内取保守值
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const batch = uniq.slice(i, i + CHUNK);
    const ph = batch.map(() => '?').join(',');
    try {
      const rows = db.prepare(`SELECT id, data FROM sessions WHERE id IN (${ph})`).all(...batch);
      for (const r of rows) {
        try { map.set(r.id, JSON.parse(r.data)); } catch { /* 跳过损坏行 */ }
      }
    } catch { /* 忽略：调用方对缺失会话已有兜底 */ }
  }
  return map;
}

// 物理删除（用户端「我的项目」删除功能）：直接删行，不做软删标记
const deleteTaskStmt = db.prepare('DELETE FROM tasks WHERE id = ?');
const deleteSessionStmt = db.prepare('DELETE FROM sessions WHERE id = ?');
function deleteTask(id) {
  const r = deleteTaskStmt.run(String(id));
  return r.changes > 0;
}
function deleteSession(id) {
  const r = deleteSessionStmt.run(String(id));
  return r.changes > 0;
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

// ---- 项目（projects 表，2026-10-25 仓库化改造）----
// 一个项目 = 一个仓库 = 一棵跨版本共享的源码树。projectId 在项目首次创建时定下，
// 后续所有版本（继续迭代）都复用它 —— 这是「一个仓库多个版本」的落点。
const insProject = db.prepare(`
  INSERT INTO projects (id, name, owner, created_at, updated_at, data)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    owner = excluded.owner,
    updated_at = excluded.updated_at,
    data = excluded.data
`);
const getProjectStmt = db.prepare('SELECT * FROM projects WHERE id = ?');
const getProjectByNameStmt = db.prepare('SELECT * FROM projects WHERE owner = ? AND name = ?');
const allProjectsByOwnerStmt = db.prepare('SELECT * FROM projects WHERE owner = ? ORDER BY updated_at DESC');
const delProjectStmt = db.prepare('DELETE FROM projects WHERE id = ?');

function rowToProject(row) {
  if (!row) return null;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch { data = {}; }
  return {
    id: row.id,
    name: row.name,
    owner: row.owner,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...data,
  };
}

function saveProject(project) {
  if (!project || !project.id) return;
  const { id, name, owner, createdAt, updatedAt, ...rest } = project;
  insProject.run(
    String(id),
    String(name || ''),
    String(owner || ''),
    String(createdAt || now()),
    String(updatedAt || now()),
    JSON.stringify(rest),
  );
}

function loadProject(id) {
  return rowToProject(getProjectStmt.get(String(id || '')));
}

/** 按「归属用户名 + 项目名」查项目 —— 项目身份的唯一口径 */
function findProjectByName(name, owner) {
  return rowToProject(getProjectByNameStmt.get(String(owner || ''), String(name || '')));
}

function listProjectsByOwner(owner) {
  return allProjectsByOwnerStmt.all(String(owner || '')).map(rowToProject);
}

function deleteProjectRow(id) {
  delProjectStmt.run(String(id || ''));
}

/**
 * 取（或建）项目 —— 稳定 projectId 的唯一入口。
 * 命中 (owner, name) 则复用既有 projectId（跨版本共享同一仓库）；否则新建。
 * @param {string} name 项目名
 * @param {string} owner 归属用户名
 * @param {string} [id] 指定的 id（仅首次创建时用；后续调用一律按 (owner,name) 命中复用）
 */
function ensureProject(name, owner, id = null) {
  const n = String(name || '').trim();
  const o = String(owner || '');
  const found = findProjectByName(n, o);
  if (found) return found;
  const pid = String(id || `p_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`);
  const project = { id: pid, name: n, owner: o, createdAt: now(), updatedAt: now() };
  saveProject(project);
  return project;
}

// ---- 用户（users 表）----
// ===== 账号物理分表（2026-10-05）=====
// 中台账号独立成表：字段（菜单权限 / 是否客服 / 负责工单类型）与用户端用户零重叠，
// 生命周期与权限模型完全不同。用户端 users 表结构保持不变（role 列保留作兼容标记，恒为 'user'）。
db.exec(`
  CREATE TABLE IF NOT EXISTS console_accounts (
    id               TEXT PRIMARY KEY,
    username         TEXT UNIQUE NOT NULL,
    password_hash    TEXT NOT NULL,
    nickname         TEXT,
    email            TEXT,
    avatar           TEXT,
    status           TEXT NOT NULL DEFAULT 'active',
    created_at       TEXT NOT NULL,
    last_login_at    TEXT,
    menu_permissions TEXT,
    is_support       INTEGER NOT NULL DEFAULT 0,
    support_types    TEXT,
    must_change_password INTEGER NOT NULL DEFAULT 0 -- M3-05：终端下发（首建/重置）后要求首登改密；自助改密后清零
  );
  CREATE INDEX IF NOT EXISTS idx_console_support ON console_accounts(is_support, status);
`);

// 迁移：users 里的中台账号（role='admin'）搬进 console_accounts，再从 users 删除。
// 幂等：搬完 users 里就没有 role='admin' 了，重跑为空操作；INSERT OR IGNORE 防重复搬运。
try {
  const admins = db.prepare("SELECT * FROM users WHERE role = 'admin'").all();
  const ins = db.prepare(`INSERT OR IGNORE INTO console_accounts
    (id, username, password_hash, nickname, email, avatar, status, created_at, last_login_at, menu_permissions, is_support, support_types)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const r of admins) {
    ins.run(String(r.id), String(r.username), String(r.password_hash), r.nickname || null, r.email || null,
      r.avatar || null, r.status || 'active', String(r.created_at), r.last_login_at || null,
      r.menu_permissions || null, r.is_support ? 1 : 0, r.support_types || null);
  }
  if (admins.length) {
    db.prepare("DELETE FROM users WHERE role = 'admin'").run();
    console.log(`[db] 账号分表迁移：${admins.length} 个中台账号已迁移至 console_accounts`);
  }
} catch (e) { console.warn('[db] 账号分表迁移异常（可重跑）：' + e.message); }

// 客服字段迁移（2026-10-05，幂等）：老库补 is_support / support_types 两列
try {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('is_support')) db.exec('ALTER TABLE users ADD COLUMN is_support INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('support_types')) db.exec('ALTER TABLE users ADD COLUMN support_types TEXT');
  const tcols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
  if (!tcols.includes('support_id')) db.exec('ALTER TABLE tickets ADD COLUMN support_id TEXT');
} catch { /* 列已存在 / 并发迁移时忽略 */ }

const upsertUser = db.prepare(`
  INSERT INTO users (id, username, password_hash, role, status, created_at,
                     byok_required, api_key, api_key_meta, menu_permissions, last_login_at, email, avatar, background, bg_opacity, group_id,
                     is_support, support_types, bar_opacity, vers_opacity, detail_opacity)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET username = excluded.username, -- 修复（2026-10-15）：用户端更新列表漏了 username，导致「个人中心改用户名」返回成功但永不落库（中台 upsertConsoleRow 早有同款修复）
                                password_hash = excluded.password_hash,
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
                                bg_opacity = excluded.bg_opacity,
                                group_id = excluded.group_id,
                                is_support = excluded.is_support,
                                support_types = excluded.support_types,
                                bar_opacity = excluded.bar_opacity,
                                vers_opacity = excluded.vers_opacity,
                                detail_opacity = excluded.detail_opacity
`);
// 中台账号（console_accounts）
const upsertConsoleRow = db.prepare(`
  INSERT INTO console_accounts (id, username, password_hash, nickname, email, avatar, status, created_at,
                                last_login_at, menu_permissions, is_support, support_types)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET username = excluded.username,
                                password_hash = excluded.password_hash,
                                nickname = excluded.nickname, -- 修复（2026-10-06）：原更新列表漏了 nickname，导致改昵称永不落库
                                email = excluded.email,
                                avatar = excluded.avatar,
                                status = excluded.status,
                                last_login_at = excluded.last_login_at,
                                menu_permissions = excluded.menu_permissions,
                                is_support = excluded.is_support,
                                support_types = excluded.support_types
`);
const getConsoleById = db.prepare('SELECT * FROM console_accounts WHERE id = ?');
const getConsoleByUsername = db.prepare('SELECT * FROM console_accounts WHERE username = ?');
const getConsoleByEmail = db.prepare('SELECT * FROM console_accounts WHERE email = ?');
const allConsoles = db.prepare('SELECT * FROM console_accounts ORDER BY created_at DESC');

// 用户端用户（users）
const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
const getUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const getUserById = db.prepare('SELECT * FROM users WHERE id = ?');
const allUsers = db.prepare('SELECT * FROM users ORDER BY created_at DESC');

/** 中台账号行：补齐 publicUser 期望的字段（BYOK / 背景等中台账号没有 → 给中性默认） */
function decConsole(row) {
  if (!row) return null;
  return { ...row, role: 'admin', byok_required: 0, api_key: null, api_key_meta: null, background: null, bg_opacity: null, group_id: null };
}

function saveUser(user) {
  if (!user || !user.id) return;
  // 物理分表后按角色分流：中台账号写 console_accounts，用户端用户写 users
  // 防御（2026-10-06）：console_accounts 无 role 列，从该表读出的记录（改昵称/邮箱）不带 role ——
  // 若只认 user.role==='admin'，这类记录会走用户端分支被静默写错表。故 id 已存在于中台账号表时一律按中台账号写回。
  const isConsole = user.role === 'admin' || !!getConsoleById.get(String(user.id));
  if (isConsole) {
    const permsC = user.menu_permissions == null ? null
      : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));
    const stC = user.support_types == null ? null
      : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));
    upsertConsoleRow.run(String(user.id), String(user.username), user.password_hash,
      user.nickname || null, user.email || null, user.avatar || null, user.status || 'active',
      user.created_at || now(), user.last_login_at || null, permsC,
      user.is_support ? 1 : 0, stC);
    return;
  }
  const meta = user.api_key_meta == null ? null
    : (typeof user.api_key_meta === 'string' ? user.api_key_meta : JSON.stringify(user.api_key_meta));
  const perms = user.menu_permissions == null ? null
    : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));
  // BYOK Key 加密落库（AES-256-GCM，密钥派生自 data/.secret）；空值/已密文原样处理
  const supportTypes = user.support_types == null ? null
    : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));
  upsertUser.run(String(user.id), String(user.username), user.password_hash,
    user.role || 'user', user.status || 'active', user.created_at || now(),
    user.byok_required ? 1 : 0, user.api_key ? keyvault.encrypt(user.api_key) : null, meta, perms, user.last_login_at || null,
    user.email || null, user.avatar || null, user.background || null, user.bg_opacity || null,
    user.group_id || null, user.is_support ? 1 : 0, supportTypes,
    user.bar_opacity || null, user.vers_opacity || null, user.detail_opacity || null);
}

/** 中台账号语义写入（与 listConsoleAccounts/findConsoleAccount 对称）：不做 role 判断，直接 upsert console_accounts */
function saveConsoleAccount(user) {
  if (!user || !user.id) return;
  const permsC = user.menu_permissions == null ? null
    : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));
  const stC = user.support_types == null ? null
    : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));
  upsertConsoleRow.run(String(user.id), String(user.username), user.password_hash,
    user.nickname || null, user.email || null, user.avatar || null, user.status || 'active',
    user.created_at || now(), user.last_login_at || null, permsC,
    user.is_support ? 1 : 0, stC);
}

/**
 * M3-05：设置「首次登录须改密」标记。
 * 单独一条 UPDATE（**不并入 upsertConsoleRow**）——否则普通保存账号（改昵称等）会把它顺带重置。
 */
const setMustChangeStmt = db.prepare('UPDATE console_accounts SET must_change_password = ? WHERE id = ?');
function setConsoleMustChange(id, flag) {
  try { setMustChangeStmt.run(flag ? 1 : 0, String(id)); } catch { /* 老库未迁移时忽略 */ }
}

// 读出的 api_key 为密文 → 解密后返回，对上层（publicUser / llm.cjs）透明
function decUser(row) {  if (row && row.api_key) row.api_key = keyvault.decrypt(row.api_key);
  return row;
}

/**
 * 按端寻址（2026-10-15 · 三端账号独立管理）：
 *   终端账号（term-server accounts 表，独立库）/ 中台账号（console_accounts）/
 *   用户端账号（users）**三套完全独立** —— 同名、同邮箱可在各自端口分别存在。
 * ⚠️ 用户名/邮箱查询必须带「端」：findUserBy* = 用户端，findConsoleAccountBy* = 中台。
 *    跨表合并查询（先 users 再 console）已移除——那会让两端名字/邮箱互相挤占，
 *    正是「已经分表却还互斥」的根因。
 * 保留跨表的只有两类「不关心端」的场景：
 *   · findUserById / listUsers：token 兼容（旧 token 无 scope）、工单作者/客服按 id 反查。
 *     id 全局唯一，跨表不会串。
 */
function findUserByUsername(username) {
  return decUser(getUserByUsername.get(String(username)) || null);
}

function findUserByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  return decUser(getUserByEmail.get(e) || null);
}

/** 中台账号按用户名（仅 console_accounts） */
function findConsoleAccountByUsername(username) {
  return decConsole(getConsoleByUsername.get(String(username)) || null);
}

/** 中台账号按邮箱（仅 console_accounts） */
function findConsoleAccountByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  return decConsole(getConsoleByEmail.get(e) || null);
}

function findUserById(id) {
  // 跨两张表：token 里的 uid 不区分端（先查用户端——量更大，再查中台）
  return decUser(getUserById.get(String(id)) || null)
    || decConsole(getConsoleById.get(String(id)) || null);
}

/**
 * ⚠️ 通用用户查询（**跨两类账号**）：登录鉴权、工单评论作者、按 id 反查等场景用。
 * 业务侧要"取哪一类账号"请用下面的语义入口（listConsoleAccounts / listEndUsers），
 * 不要在业务代码里手写 role 过滤 —— 散落各处必然漏，这是 2026-10-05 收口的动因。
 */
function listUsers() {
  return [...allUsers.all().map(decUser), ...allConsoles.all().map(decConsole)];
}

// ---- 账号逻辑分表 · 语义入口（2026-10-05）----
// 中台账号与用户端用户职责完全不同：前者面向运营/客服（菜单权限、是否客服、负责工单类型、
// 自动回复、汇总邮件收件人），后者是业务使用者（BYOK、所属分组、上传配额、工单提交者）。
// 物理上仍是同一张 users 表（role 区分）—— 登录/验证码/改密等共用链路零改动；
// 但**上层只认这两个入口**，语义上等价于两张表。将来若要拆物理表（分库/独立演进），
// 只需把这两个入口的实现换成另一张表，业务代码一行不用动。
/** 中台账号（role=admin）：账号管理 / 客服名单 / 自动回复 / 汇总收件人的**唯一取数入口** */
function listConsoleAccounts() {
  return allConsoles.all().map(decConsole); // 直查 console_accounts
}
function findConsoleAccount(id) {
  return decConsole(getConsoleById.get(String(id)) || null);
}
/** 用户端用户（role≠admin）：公告受众 / 用户分组 / 用户管理列表的**唯一取数入口** */
function listEndUsers() {
  return allUsers.all().map(decUser); // users 表现已只含用户端用户
}
function findEndUser(id) {
  return decUser(getUserById.get(String(id)) || null);
}

// 对外字段裁剪（绝不带 password_hash 与明文 api_key；BYOK 只回掩码与校验状态）
function maskKey(key) {
  const s = String(key);
  return s.length <= 8 ? `${s.slice(0, 2)}***` : `${s.slice(0, 4)}***${s.slice(-4)}`;
}
/** 客服负责类型解析：NULL/空/非法 → null（表示全类型） */
function parseSupportTypes(raw) {
  if (raw == null) return null;
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(arr) && arr.length ? arr.map(String) : null;
  } catch { return null; }
}

/** 列出可作为工单客服的中台账号（启用中 + is_support），可选按工单类型过滤 */
function listSupportAgents(type) {
  return listConsoleAccounts()
    .filter((u) => u.status === 'active' && u.is_support)
    .filter((u) => {
      if (!type) return true;
      const ts = parseSupportTypes(u.support_types);
      return !ts || ts.includes(String(type)); // 未配置 = 全部类型
    })
    .map((u) => ({
      id: u.id,
      username: u.username,
      avatarUrl: u.avatar || null,
      supportTypes: parseSupportTypes(u.support_types),
    }));
}

function publicUser(row) {
  if (!row) return null;
  let meta = null;
  try { meta = row.api_key_meta ? JSON.parse(row.api_key_meta) : null; } catch { /* 损坏按未存处理 */ }
  let menuPermissions = null;
  try { menuPermissions = row.menu_permissions ? JSON.parse(row.menu_permissions) : null; } catch { /* 损坏按全权限 */ }
  return {
    id: row.id, username: row.username, role: row.role, status: row.status, created_at: row.created_at,
    nickname: row.nickname || null, // 中台账号昵称（修复 2026-10-06：拆表时漏出 → 编辑弹窗取不到值、改完列表看不到）
    email: row.email || null,
    avatarUrl: row.avatar || null,
    backgroundUrl: row.background && row.background !== 'none' ? row.background : null,
    bgNone: row.background === 'none', // 明确不使用背景图（优先级高于平台默认）
    bgOpacity: row.bg_opacity || null,
    barOpacity: row.bar_opacity || null,   // 首页「我的项目」栏底色不透明度（0-100；空 = 100 不透明）
    versOpacity: row.vers_opacity || null, // 首页「版本」栏底色不透明度（0-100；空 = 100 不透明）
    detailOpacity: row.detail_opacity || null, // 首页右栏「版本详情」底色不透明度（0-100；空 = 100 不透明）
    byokRequired: !!row.byok_required,
    apiKeyMasked: row.api_key ? maskKey(row.api_key) : null,
    apiKeyVerified: !!(row.api_key && meta && meta.verifiedAt),
    apiKeyMeta: meta ? { provider: meta.provider, model: meta.model, verifiedAt: meta.verifiedAt } : null,
    menuPermissions, // null = 不限制（全部菜单）；数组 = 仅可访问列出的菜单 key
    groupId: row.group_id || null, // 用户分组（15-用户分组与工作流授权；空 = 未分组）
    lastLoginAt: row.last_login_at || null,
    isSupport: !!row.is_support,                       // 是否为客服（用户端提交工单时可选）
    supportTypes: parseSupportTypes(row.support_types), // 客服负责的工单类型；null = 全部类型
    mustChangePassword: !!row.must_change_password,    // M3-05：终端下发后要求首登改密（用户端 users 表无该列 → 恒 false）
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

// M-⑤（2026-10-07）：邮件授权码与用户 BYOK Key 一视同仁 —— 落库前 keyvault 加密（AES-256-GCM），读出后解密。
// 原先 mail_pass 明文入库：任何能读到 DB 文件 / 备份的人都能拿到，可直接冒充企业邮箱发信。
// keyvault.decrypt 对存量明文原样返回 → **老数据无需迁移**即可继续工作。
const MAIL_SECRET_KEYS = ['mail_pass'];

/** 批量保存邮件服务配置 { key: value }（value 为 null 时删除该 key） */
function saveMailSettings(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (!k) continue;
    if (v == null) db.prepare('DELETE FROM mail_settings WHERE key = ?').run(String(k));
    else upsertMail.run(String(k), MAIL_SECRET_KEYS.includes(k) ? keyvault.encrypt(String(v)) : String(v), now());
  }
}

/** 读取全部邮件服务配置 → { key: value }（敏感项自动解密） */
function getMailSettings() {
  const out = {};
  for (const row of allMail.all()) {
    out[row.key] = MAIL_SECRET_KEYS.includes(row.key) ? keyvault.decrypt(row.value) : row.value;
  }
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
// created_at 只在**首次插入**时写入；ON CONFLICT 不更新它 → 后续保存保留最初创建时间
const upsertWorkflow = db.prepare(`
  INSERT INTO workflows (type, data, updated_at, created_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(type) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
`);
const getWorkflowStmt = db.prepare('SELECT type, data, updated_at, created_at FROM workflows WHERE type = ?');
const allWorkflowsStmt = db.prepare('SELECT type, data, updated_at, created_at FROM workflows');
const delWorkflowStmt = db.prepare('DELETE FROM workflows WHERE type = ?');

// ---- 工作流读取缓存（P-3 性能优化）----
// 为什么：`build.getWorkflowConfig(mode)` 每次都调 `db.loadWorkflow`（一次 SQLite 查询），
// 而 `/api/meta` 对**每个** mode 会调 2 次（filter 一次、map 一次）→ 单次请求几十次查询。
// 做法：缓存**原始 JSON 字符串**（不可变）—— 每次仍 `JSON.parse` 返回**新对象**，
//       调用方修改返回值不会污染缓存（零风险）；写入口自动失效。
// 失效点完整性：只有 `:290` 的迁移 UPDATE 与下面两个写函数会改 workflows 表，均在本文件内。
const wfRawCache = new Map(); // type -> data 字符串（null = 已确认不存在）；键 '\u0000list' = 全表
const WF_LIST_KEY = '\u0000list';

/** 保存某模式的工作流配置（v2：{baseMode, sortOrder, maxFixAttempts, checks, nodePrompts, nodeSkills, pages?, meta?}） */
function saveWorkflow(type, config) {
  if (!type) return;
  const t = now();
  upsertWorkflow.run(String(type), JSON.stringify(config || {}), t, t); // 第 4 个参数仅首次插入生效
  wfRawCache.delete(String(type)); // 失效：单条 + 全表
  wfRawCache.delete(WF_LIST_KEY);
}

/** 读取某类型工作流配置（无存档/损坏 → null，由编排层回退内置默认） */
function loadWorkflow(type) {
  const k = String(type);
  let raw = wfRawCache.get(k);
  if (raw === undefined) { // 未缓存（null 表示「已确认不存在」，是有效缓存值）
    const row = getWorkflowStmt.get(k);
    raw = row ? row.data : null;
    wfRawCache.set(k, raw);
  }
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** 全部工作流存档 → [{type, config, updatedAt}] */
function listWorkflows() {
  let rows = wfRawCache.get(WF_LIST_KEY);
  if (rows === undefined) {
    rows = allWorkflowsStmt.all().map((row) => ({
      type: row.type, data: row.data, updatedAt: row.updated_at, createdAt: row.created_at || null,
    }));
    wfRawCache.set(WF_LIST_KEY, rows);
  }
  // 每次返回新对象数组（缓存的是原始字符串，调用方改动不外溢）
  return rows.map((row) => {
    let config = null;
    try { config = JSON.parse(row.data); } catch { /* 损坏按默认兜底 */ }
    return { type: row.type, config, updatedAt: row.updatedAt, createdAt: row.createdAt };
  });
}

/** 删除工作流存档（仅自定义模式会走这里；内置 5 个由 API 层拒绝删除） */
function deleteWorkflow(type) {
  if (!type) return;
  delWorkflowStmt.run(String(type));
  wfRawCache.delete(String(type));
  wfRawCache.delete(WF_LIST_KEY);
}

// ---- Skill 仓库（skills：markdown 提示词片段，供工作流 LLM 节点挂载注入）----
// builtin=1 的为内置模板 Skill（builtin-skills.cjs 播种）：中台可看可改，不可删除。
const upsertSkill = db.prepare(`
  INSERT INTO skills (id, name, description, content, enabled, builtin, group_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
    content = excluded.content, enabled = excluded.enabled, group_id = excluded.group_id, updated_at = excluded.updated_at
`);
const allSkillsStmt = db.prepare('SELECT * FROM skills ORDER BY created_at DESC, rowid DESC'); // 全站列表统一：创建时间倒序（最新在最上）；rowid 兜同毫秒批量创建

function publicSkill(row) {
  return {
    id: row.id, name: row.name, description: row.description || '',
    content: row.content, enabled: !!row.enabled, builtin: !!row.builtin,
    locked: !!row.locked,
    groupId: row.group_id || null, // Skill 分组（2026-10-15；null = 未分组）
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** 新增/更新 skill：{id?, name, description?, content, enabled?, groupId?} → {ok, skill} | {ok:false, status, error} */
function saveSkill(s) {
  const name = String(s.name || '').trim();
  const content = String(s.content || '');
  if (!name) return { ok: false, status: 400, error: 'skill 名称必填' };
  if (!content.trim()) return { ok: false, status: 400, error: 'skill 内容必填' };
  if (content.length > 64 * 1024) return { ok: false, status: 400, error: 'skill 内容超限（上限 64KB）' };
  const id = s.id || `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const existing = s.id ? getSkillRaw(s.id) : null;
  if (s.id && !existing) return { ok: false, status: 404, error: 'skill 不存在' };
  // 分组：未传（undefined）→ 保持原值（编辑旧 Skill 不带分组字段时不会丢组）；显式传空 → 回到未分组
  let groupId = existing ? (existing.group_id || null) : null;
  if (s.groupId !== undefined) {
    groupId = s.groupId ? String(s.groupId) : null;
    if (groupId && !getSkGroup.get(groupId)) return { ok: false, status: 400, error: '分组不存在' };
  }
  const ts = now();
  // builtin 标记只由播种程序设置，API 保存不改变（防把内置项"洗白"成可删）
  const builtin = existing && existing.builtin ? 1 : 0;
  upsertSkill.run(id, name, String(s.description || '').trim(), content, s.enabled === false ? 0 : 1, builtin, groupId, existing ? existing.created_at : ts, ts);
  return { ok: true, skill: publicSkill(getSkillRaw(id)) };
}

/** 取 skill 原始行（含 terminal_hash）—— 终端推送的 hash 比对用 */
function getSkillRaw(id) {
  return db.prepare('SELECT * FROM skills WHERE id = ?').get(String(id)) || null;
}

/** 写 skill 的终端来源 hash（终端推送落地用；null = 本地自建） */
function setSkillTerminalHash(id, hash) {
  db.prepare('UPDATE skills SET terminal_hash = ? WHERE id = ?').run(hash == null ? null : String(hash), String(id));
}

/** 写知识库的终端来源 hash（终端推送落地用；null = 本地自建） */
function setKbTerminalHash(id, hash) {
  db.prepare('UPDATE knowledge_bases SET terminal_hash = ? WHERE id = ?').run(hash == null ? null : String(hash), String(id));
}

/**
 * 终端推送落地专用：直接 upsert skill。
 * ⚠️ 不能走 `saveSkill` —— 它假定「带 id = 编辑已有项」，id 不存在就返回 404，
 *    而终端下发的 id 在实例侧必然是首次出现。
 */
function upsertTerminalSkill(s) {
  const ts = now();
  upsertSkill.run(String(s.id), String(s.name || ''), String(s.description || ''), String(s.content || ''), s.enabled === 0 ? 0 : 1, 0, null, ts, ts);
}

/** 终端推送落地专用：直接 upsert 知识库（同理不走 saveKnowledgeBase 的业务校验） */
function upsertTerminalKb(k) {
  const ts = now();
  insKb.run(String(k.id), String(k.name || ''), String(k.description || ''), k.enabled === 0 ? 0 : 1, 0, ts, ts);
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

/** 播种内置模板 Skill：每次启动幂等补种（builtin=1 不可删；缺失即补回，已存在的不覆盖中台修改） */
function seedBuiltinSkills() {
  const ts = now();
  for (const s of BUILTIN_SKILLS) {
    if (getSkillRaw(s.id)) continue;
    // ⚠️ 参数必须与 upsertSkill 的占位符**逐位对齐**（9 列：id, name, description, content, enabled, builtin,
    //    group_id, created_at, updated_at）。2026-10-16 修：C8 加 `group_id` 列时本行漏改，
    //    9 占位符只传 8 值 → 参数错位 → `updated_at` 为 NULL → **空库首次启动直接抛错**
    //    （生产库已有种子数据，`continue` 命中所以没暴露）。
    upsertSkill.run(s.id, s.name, s.description || '', s.content, 1, 1, null, ts, ts);
  }
  kvSet('seed_skills_v1', now());
}

// ---- 轻量 kv（播种标记等元数据；不走 brand_settings 避免语义混杂）----
const kvGetStmt = db.prepare('SELECT v FROM kv WHERE k = ?');
const kvSetStmt = db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
const kvDelStmt = db.prepare('DELETE FROM kv WHERE k = ?');
function kvGet(k) { const r = kvGetStmt.get(String(k)); return r ? r.v : null; }

// ---- 账号语言偏好（2026-10-04）：中台记住每个账号最后选择的语言；AI 生成也按它输出 ----
const LANG_CODES = ['zh', 'en', 'fr', 'ms', 'th'];
/** 读账号语言（未设置返回 null，由调用方决定兜底） */
function getUserLang(userId) {
  try {
    const v = kvGet(`user_lang:${String(userId)}`);
    return LANG_CODES.includes(v) ? v : null;
  } catch { return null; }
}
// ---- 账号偏好（2026-10-04）：通用 key-value 偏好，存 kv `user_prefs:<uid>`（JSON）----
// schema 驱动：新增偏好只需加一行（bool / enum），前端与接口都不用改
const PREF_SCHEMA = {
  enterSend: { type: 'bool', def: false }, // 工单输入框：按回车发送
  // 注：工单**状态筛选不记账号偏好**——它只在本机当前登录会话内记住（localStorage；退出登录即清除）。
  //    记账号会导致「重新登录仍停在上次筛选项」，与用户要的「登录即回到未读」冲突。
};
/** 默认值集合 */
function prefDefaults() {
  const o = {};
  for (const k of Object.keys(PREF_SCHEMA)) o[k] = PREF_SCHEMA[k].def;
  return o;
}
/** 读账号偏好（按 schema 校验，非法/缺失回默认） */
function getUserPrefs(userId) {
  let raw = null;
  try { raw = kvGet(`user_prefs:${String(userId)}`); } catch { /* 忽略 */ }
  let saved = {};
  if (raw) { try { saved = JSON.parse(raw) || {}; } catch { saved = {}; } }
  const out = prefDefaults();
  for (const k of Object.keys(PREF_SCHEMA)) {
    if (!(k in saved)) continue;
    const spec = PREF_SCHEMA[k];
    if (spec.type === 'bool') out[k] = !!saved[k];
    else if (spec.type === 'enum') out[k] = spec.values.includes(saved[k]) ? saved[k] : spec.def;
  }
  return out;
}
/** 合并写入账号偏好（只接受 schema 内的字段；返回最新全量） */
function setUserPrefs(userId, patch) {
  if (!patch || typeof patch !== 'object') return { ok: false, status: 400, error: '参数不正确' };
  const next = getUserPrefs(userId);
  for (const k of Object.keys(PREF_SCHEMA)) {
    if (!(k in patch)) continue;
    const spec = PREF_SCHEMA[k];
    if (spec.type === 'bool') next[k] = !!patch[k];
    else if (spec.type === 'enum' && spec.values.includes(patch[k])) next[k] = patch[k];
  }
  try { kvSet(`user_prefs:${String(userId)}`, JSON.stringify(next)); } catch { /* 忽略 */ }
  return { ok: true, prefs: next };
}

/** 写账号语言（非法值拒绝） */
function setUserLang(userId, code) {
  const c = String(code || '');
  if (!LANG_CODES.includes(c)) return { ok: false, status: 400, error: '不支持的语言' };
  kvSet(`user_lang:${String(userId)}`, c);
  return { ok: true, lang: c };
}
function kvSet(k, v) { kvSetStmt.run(String(k), String(v)); }
/** 删除一个 kv 键（套餐撤销/清理用；键不存在时静默） */
function kvDel(k) { kvDelStmt.run(String(k)); }

// ---- 邮件模板（mail_templates：管理员自定义的邮件主题/正文；无行 = 用内置默认）----
// 2026-10-11 起按 (key, lang) 存储：同一封邮件可有 zh / en 两套自定义内容。
const upsertMailTpl = db.prepare(`
  INSERT INTO mail_templates (key, lang, subject, body, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(key, lang) DO UPDATE SET subject = excluded.subject, body = excluded.body, updated_at = excluded.updated_at
`);
const getMailTplStmt = db.prepare('SELECT * FROM mail_templates WHERE key = ? AND lang = ?');
const listMailTplStmt = db.prepare('SELECT * FROM mail_templates WHERE key = ?');
const delMailTpl = db.prepare('DELETE FROM mail_templates WHERE key = ? AND lang = ?');
const delMailTplAll = db.prepare('DELETE FROM mail_templates WHERE key = ?');

function saveMailTemplate(key, lang, subject, body) {
  upsertMailTpl.run(String(key), String(lang || 'zh'), String(subject), String(body), now());
}
function getMailTemplate(key, lang) {
  const r = getMailTplStmt.get(String(key), String(lang || 'zh'));
  return r ? { subject: r.subject, body: r.body, lang: r.lang, updatedAt: r.updated_at } : null;
}
/** 某模板的全部语言版本行（中台模板页回显用） */
function listMailTemplateRows(key) { return listMailTplStmt.all(String(key)); }
/** 删除：给了 lang 只删该语言版本；不给则删该模板的全部语言 */
function deleteMailTemplate(key, lang) {
  if (lang) delMailTpl.run(String(key), String(lang));
  else delMailTplAll.run(String(key));
}

// ---- 邀请码（invite_codes）----
const insInvite = db.prepare('INSERT OR REPLACE INTO invite_codes (code, note, group_id, created_at) VALUES (?, ?, ?, ?)');
const getInvite = db.prepare('SELECT * FROM invite_codes WHERE code = ?');
const allInvites = db.prepare('SELECT * FROM invite_codes ORDER BY created_at DESC');
const markInviteUsed = db.prepare('UPDATE invite_codes SET used_by = ?, used_at = ? WHERE code = ?');
const delInvite = db.prepare('DELETE FROM invite_codes WHERE code = ?');

/** 生成邀请码；groupId = 绑定的用户分组（空 = 不绑定，注册后归「未分组」） */
function createInvite(code, note, groupId) {
  insInvite.run(String(code), note || null, groupId || null, now());
  return getInvite.get(String(code));
}
function listInvites() { return allInvites.all(); }
/** 预检邀请码可用（不消费）——注册流程用，先验码后建号；同时带出绑定的分组 id */
function consumeInvitePrecheck(code) {
  const row = getInvite.get(String(code));
  if (!row) return { ok: false, error: '邀请码不存在，请核对后重试' };
  if (row.used_by) return { ok: false, error: '邀请码已被使用，请获取新码' };
  return { ok: true, groupId: row.group_id || null };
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
// 排序（2026-10-09）：**启用的模型置顶** → 其余按创建时间倒序
const allModels = db.prepare("SELECT * FROM model_configs ORDER BY (status = 'active') DESC, created_at DESC, rowid DESC");
const setModelDefault = db.prepare('UPDATE model_configs SET is_default = ?, updated_at = ? WHERE id = ?');
const delModel = db.prepare('DELETE FROM model_configs WHERE id = ?');
// 平台兜底 = **唯一启用的模型**（2026-10-09 起「单活跃」：启用一个自动停用其余，由 saveModel 保证不变式）
// is_default 列保留仅为兼容存量数据，不再参与判据
const getDefaultModel = db.prepare("SELECT * FROM model_configs WHERE status = 'active' LIMIT 1");

// 安全 P0 · C-3：平台兜底 Key 与用户 BYOK 一视同仁 —— 落库前 keyvault 加密（AES-256-GCM），
// 读出后解密，对上层（llm.cjs / admin-b.cjs）透明。
// keyvault.decrypt 对存量明文原样返回 → 老数据无需迁移即可继续工作。
function decryptModel(row) {
  if (!row) return null;
  return { ...row, api_key: row.api_key ? keyvault.decrypt(row.api_key) : row.api_key };
}

function saveModel(m) {
  const status = m.status === 'disabled' ? 'disabled' : 'active';
  insModel.run(String(m.id), m.provider, m.model, m.display_name || null, m.api_base || null,
    m.api_key ? keyvault.encrypt(m.api_key) : null, m.is_default ? 1 : 0, status, m.note || null,
    m.created_at || now(), m.updated_at || now());
  // 设默认时清掉其它默认（is_default 已废弃，仅兼容存量列）
  // ⚠️ 驱动是 node:sqlite：exec() **不支持参数绑定**（多传的参数被忽略 → 含 ? 的 SQL 静默失效），
  //    凡带参数必须走 prepare().run()（2026-10-09 修：此前三处 exec 带参均未生效）
  if (m.is_default) {
    db.prepare('UPDATE model_configs SET is_default = 0 WHERE id <> ?').run(String(m.id));
  }
  // 单活跃不变式（2026-10-09）：同一时间只允许一个 active 模型 —— 启用一个即自动停用其余，
  // 保证平台兜底唯一（defaultModel 只取 active）。
  if (status === 'active') {
    db.prepare("UPDATE model_configs SET status = 'disabled', updated_at = ? WHERE id <> ? AND status = 'active'")
      .run(now(), String(m.id));
  }
  return decryptModel(getModel.get(String(m.id)));
}
function findModel(id) { return decryptModel(getModel.get(String(id))); }
function listModels() { return allModels.all().map(decryptModel); }
function setDefaultModel(id, isDefault) {
  const row = getModel.get(String(id));
  if (!row) return null;
  if (isDefault) db.prepare('UPDATE model_configs SET is_default = 0, updated_at = ?').run(now());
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
  INSERT OR REPLACE INTO sensitive_words (id, level, word, category, group_id, enabled, note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
const getWord = db.prepare('SELECT * FROM sensitive_words WHERE id = ?');
const allWords = db.prepare('SELECT * FROM sensitive_words ORDER BY created_at DESC, rowid DESC'); // 全站列表统一：创建时间倒序（不再按违规等级分组）
const updWord = db.prepare('UPDATE sensitive_words SET level = ?, category = ?, group_id = ?, enabled = ?, note = ? WHERE id = ?');
const delWord = db.prepare('DELETE FROM sensitive_words WHERE id = ?');
const wordByText = db.prepare('SELECT * FROM sensitive_words WHERE word = ?');

// 系统兜底组「未分组」：不可删除/改名；词条 groupId 无效或为空时归入此组
const UNCATEGORIZED_GROUP_ID = 'wg_uncategorized';

function saveWord(w) {
  insWord.run(String(w.id), w.level || 'warn', String(w.word), w.category || null,
    w.group_id || UNCATEGORIZED_GROUP_ID,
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
    patch.groupId !== undefined ? (patch.groupId || UNCATEGORIZED_GROUP_ID) : (row.group_id || UNCATEGORIZED_GROUP_ID),
    patch.enabled === undefined ? row.enabled : (patch.enabled ? 1 : 0),
    patch.note ?? row.note, String(id));
  return getWord.get(String(id));
}
function deleteWord(id) { delWord.run(String(id)); return true; }
function wordsByLevel(level) {
  return db.prepare('SELECT * FROM sensitive_words WHERE level = ? AND enabled = 1').all(String(level));
}

// ---- 工作流分组（workflow_groups，2026-10-12）----
// 归属存在 workflows.data.groupId（工作流表无独立列）；分组仅作组织维度，权限仍由各工作流 audience 决定
const UNGROUPED_WF_GROUP_ID = 'wg_uncategorized';
const insWfGroup = db.prepare('INSERT INTO workflow_groups (id, name, sort, system, created_at) VALUES (?, ?, ?, ?, ?)');
const getWfGroup = db.prepare('SELECT * FROM workflow_groups WHERE id = ?');
const getWfGroupByName = db.prepare('SELECT * FROM workflow_groups WHERE name = ?');
const allWfGroups = db.prepare('SELECT * FROM workflow_groups ORDER BY system DESC, sort, created_at');
const maxWfGroupSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM workflow_groups');
const updWfGroup = db.prepare('UPDATE workflow_groups SET name = ?, sort = ? WHERE id = ?');
const delWfGroup = db.prepare('DELETE FROM workflow_groups WHERE id = ?');

function listWorkflowGroups() { return allWfGroups.all(); }
function findWorkflowGroupById(id) { return getWfGroup.get(String(id || '')) || null; }
function findWorkflowGroupByName(name) { return getWfGroupByName.get(String(name || '')) || null; }
/** 按名取组 id：存在即复用，否则新建（导入/批量场景用） */
function ensureWorkflowGroupByName(name) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) return UNGROUPED_WF_GROUP_ID;
  const hit = findWorkflowGroupByName(nm);
  if (hit) return hit.id;
  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insWfGroup.run(id, nm, (maxWfGroupSort.get().m || 0) + 10, 0, now());
  return id;
}
function saveWorkflowGroup(name) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  if (findWorkflowGroupByName(nm)) return { ok: false, status: 409, error: '分组名已存在' };
  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insWfGroup.run(id, nm, (maxWfGroupSort.get().m || 0) + 10, 0, now());
  return { ok: true, group: findWorkflowGroupById(id) };
}
function updateWorkflowGroup(id, patch) {
  const g = findWorkflowGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可修改' };
  let nm = g.name;
  if (patch && patch.name !== undefined) {
    nm = String(patch.name || '').trim().slice(0, 40);
    if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
    const dup = findWorkflowGroupByName(nm);
    if (dup && dup.id !== g.id) return { ok: false, status: 409, error: '分组名已存在' };
  }
  const sort = (patch && Number.isFinite(Number(patch.sort))) ? Number(patch.sort) : g.sort;
  updWfGroup.run(nm, sort, g.id);
  return { ok: true, group: findWorkflowGroupById(g.id) };
}
/** 删组：仅删组行（组内工作流的 groupId 由调用方清空 → 自动回到「未分组」） */
function deleteWorkflowGroup(id) {
  const g = findWorkflowGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  delWfGroup.run(g.id);
  return { ok: true };
}
/** 启动幂等：确保系统兜底组存在 */
function migrateWorkflowGroups() {
  if (!getWfGroup.get(UNGROUPED_WF_GROUP_ID)) insWfGroup.run(UNGROUPED_WF_GROUP_ID, '未分组', 0, 1, now());
}

// ---- Skill 分组（skill_groups，2026-10-15）----
// 归属存在 skills.group_id（独立列，非 JSON）；**仅组织维度** —— Skill 无受众/授权概念，
// 故不像工作流分组那样参与可见性；只用于中台与终端的左栏整理。
const UNGROUPED_SK_GROUP_ID = 'skg_uncategorized';
const insSkGroup = db.prepare('INSERT INTO skill_groups (id, name, sort, system, created_at) VALUES (?, ?, ?, ?, ?)');
const getSkGroup = db.prepare('SELECT * FROM skill_groups WHERE id = ?');
const getSkGroupByName = db.prepare('SELECT * FROM skill_groups WHERE name = ?');
const allSkGroups = db.prepare('SELECT * FROM skill_groups ORDER BY system DESC, sort, created_at');
const maxSkGroupSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM skill_groups');
const updSkGroup = db.prepare('UPDATE skill_groups SET name = ?, sort = ? WHERE id = ?');
const delSkGroup = db.prepare('DELETE FROM skill_groups WHERE id = ?');
const countSkInGroup = db.prepare('SELECT COUNT(*) AS c FROM skills WHERE group_id = ?');
const allSkillsBrief = db.prepare('SELECT id, group_id FROM skills');

/**
 * 分组列表 + 各组 Skill 数。
 * ⚠️ 系统兜底组「未分组」必须统计 **group_id 为 NULL** 的 Skill ——
 *    直接按 `group_id = 兜底组 id` 统计**恒为 0**（未归属 Skill 的 group_id 是 NULL，不是兜底组 id）。
 *    对照：工作流分组在 `admin-api.listWorkflowGroups` 里用「gid === '' 的数量」做了同样的加法。
 */
function listSkillGroups() {
  const ungrouped = allSkillsBrief.all().filter((r) => !r.group_id).length;
  return allSkGroups.all().map((g) => ({
    ...g,
    count: g.id === UNGROUPED_SK_GROUP_ID ? ungrouped : ((countSkInGroup.get(g.id) || {}).c || 0),
  }));
}
function findSkillGroupById(id) { return getSkGroup.get(String(id || '')) || null; }
function findSkillGroupByName(name) { return getSkGroupByName.get(String(name || '')) || null; }
function saveSkillGroup(name) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  if (findSkillGroupByName(nm)) return { ok: false, status: 409, error: '分组名已存在' };
  const id = `skg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insSkGroup.run(id, nm, (maxSkGroupSort.get().m || 0) + 10, 0, now());
  return { ok: true, group: findSkillGroupById(id) };
}
function updateSkillGroup(id, patch) {
  const g = findSkillGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可修改' };
  let nm = g.name;
  if (patch && patch.name !== undefined) {
    nm = String(patch.name || '').trim().slice(0, 40);
    if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
    const dup = findSkillGroupByName(nm);
    if (dup && dup.id !== g.id) return { ok: false, status: 409, error: '分组名已存在' };
  }
  const sort = (patch && Number.isFinite(Number(patch.sort))) ? Number(patch.sort) : g.sort;
  updSkGroup.run(nm, sort, g.id);
  return { ok: true, group: findSkillGroupById(g.id) };
}
/** 删组：仅删组行；组内 Skill 的 group_id 由调用方清空 → 自动回到「未分组」 */
function deleteSkillGroup(id) {
  const g = findSkillGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  delSkGroup.run(g.id);
  return { ok: true };
}
/** 把 Skill 移到分组（groupId 为空/未分组 → 置 null）；返回组内计数变化由调用方重拉 */
function setSkillGroup(id, groupId) {
  const row = getSkillRaw(id);
  if (!row) return { ok: false, status: 404, error: 'skill 不存在' };
  const gid = (groupId && groupId !== UNGROUPED_SK_GROUP_ID) ? String(groupId) : null;
  if (gid && !getSkGroup.get(gid)) return { ok: false, status: 400, error: '分组不存在' };
  db.prepare('UPDATE skills SET group_id = ?, updated_at = ? WHERE id = ?').run(gid, now(), String(id));
  return { ok: true, skill: publicSkill(getSkillRaw(id)) };
}
/** 某分组的 Skill id 清单（批量移动用） */
function skillIdsInGroup(groupId) {
  const gid = (groupId && groupId !== UNGROUPED_SK_GROUP_ID) ? String(groupId) : null;
  return allSkillsBrief.all().filter((r) => (r.group_id || null) === gid).map((r) => r.id);
}
/** 启动幂等：确保系统兜底组存在 */
function migrateSkillGroups() {
  if (!getSkGroup.get(UNGROUPED_SK_GROUP_ID)) insSkGroup.run(UNGROUPED_SK_GROUP_ID, '未分组', 0, 1, now());
}

// ---- 知识库分组（knowledge_groups，2026-10-17）----
// 归属存在 knowledge_bases.group_id（独立列）；**纯组织维度** —— 知识库被工作流按 id 挂载，
// 与分组无关（改组不影响任何挂载 / 授权 / 分发）。
const UNGROUPED_KB_GROUP_ID = 'kbg_uncategorized';
const insKbGroup = db.prepare('INSERT INTO knowledge_groups (id, name, sort, system, created_at) VALUES (?, ?, ?, ?, ?)');
const getKbGroup = db.prepare('SELECT * FROM knowledge_groups WHERE id = ?');
const getKbGroupByName = db.prepare('SELECT * FROM knowledge_groups WHERE name = ?');
const allKbGroups = db.prepare('SELECT * FROM knowledge_groups ORDER BY system DESC, sort, created_at');
const maxKbGroupSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM knowledge_groups');
const updKbGroup = db.prepare('UPDATE knowledge_groups SET name = ?, sort = ? WHERE id = ?');
const delKbGroup = db.prepare('DELETE FROM knowledge_groups WHERE id = ?');
const countKbInGroup = db.prepare('SELECT COUNT(*) AS c FROM knowledge_bases WHERE group_id = ?');
const countKbUngrouped = db.prepare('SELECT COUNT(*) AS c FROM knowledge_bases WHERE group_id IS NULL');
const updKbGroupOf = db.prepare('UPDATE knowledge_bases SET group_id = ?, updated_at = ? WHERE id = ?');

/**
 * 分组列表 + 各组知识库数。
 * ⚠️ 系统兜底组「未分组」必须统计 **group_id 为 NULL** 的知识库 —— 按 `group_id = 兜底组 id`
 *    统计**恒为 0**（未归属的 group_id 是 NULL）。与 Skill 分组同一坑。
 */
function listKnowledgeGroups() {
  const ungrouped = Number((countKbUngrouped.get() || {}).c) || 0;
  return allKbGroups.all().map((g) => ({
    ...g,
    count: g.id === UNGROUPED_KB_GROUP_ID ? ungrouped : ((countKbInGroup.get(g.id) || {}).c || 0),
  }));
}
function findKnowledgeGroupById(id) { return getKbGroup.get(String(id || '')) || null; }
function findKnowledgeGroupByName(name) { return getKbGroupByName.get(String(name || '')) || null; }

function saveKnowledgeGroup(name) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  if (findKnowledgeGroupByName(nm)) return { ok: false, status: 409, error: '分组名已存在' };
  const id = `kbg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insKbGroup.run(id, nm, (maxKbGroupSort.get().m || 0) + 10, 0, now());
  return { ok: true, group: findKnowledgeGroupById(id) };
}

function updateKnowledgeGroup(id, patch) {
  const g = findKnowledgeGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可修改' };
  let nm = g.name;
  if (patch && patch.name !== undefined) {
    nm = String(patch.name || '').trim().slice(0, 40);
    if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
    const dup = findKnowledgeGroupByName(nm);
    if (dup && dup.id !== g.id) return { ok: false, status: 409, error: '分组名已存在' };
  }
  const sort = (patch && Number.isFinite(Number(patch.sort))) ? Number(patch.sort) : g.sort;
  updKbGroup.run(nm, sort, g.id);
  return { ok: true, group: findKnowledgeGroupById(g.id) };
}

/** 删组：仅删组行；组内知识库的 group_id 由调用方清空 → 自动回到「未分组」 */
function deleteKnowledgeGroup(id) {
  const g = findKnowledgeGroupById(id);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  delKbGroup.run(g.id);
  return { ok: true };
}

/** 把知识库移到分组（groupId 空/兜底组 → 置 null） */
function setKnowledgeGroup(id, groupId) {
  const row = findKnowledgeBase(id);
  if (!row) return { ok: false, status: 404, error: '知识库不存在' };
  const gid = (groupId && groupId !== UNGROUPED_KB_GROUP_ID) ? String(groupId) : null;
  if (gid && !getKbGroup.get(gid)) return { ok: false, status: 400, error: '分组不存在' };
  updKbGroupOf.run(gid, now(), String(id));
  return { ok: true, kb: findKnowledgeBase(id) };
}

/** 某分组的知识库 id 清单（删组时批量回未分组用） */
function knowledgeIdsInGroup(groupId) {
  const gid = (groupId && groupId !== UNGROUPED_KB_GROUP_ID) ? String(groupId) : null;
  return db.prepare('SELECT id, group_id FROM knowledge_bases').all()
    .filter((r) => (r.group_id || null) === gid).map((r) => r.id);
}

/** 启动幂等：确保系统兜底组存在 */
function migrateKnowledgeGroups() {
  if (!getKbGroup.get(UNGROUPED_KB_GROUP_ID)) insKbGroup.run(UNGROUPED_KB_GROUP_ID, '未分组', 0, 1, now());
}

// ---- 敏感词分组（word_groups）----
const insGroup = db.prepare('INSERT INTO word_groups (id, name, sort, system, created_at) VALUES (?, ?, ?, ?, ?)');
const getGroup = db.prepare('SELECT * FROM word_groups WHERE id = ?');
const getGroupByName = db.prepare('SELECT * FROM word_groups WHERE name = ?');
const allGroups = db.prepare(`
  SELECT g.*, (SELECT COUNT(*) FROM sensitive_words w WHERE w.group_id = g.id) AS count
  FROM word_groups g ORDER BY g.system DESC, g.sort, g.created_at`);
const updGroupName = db.prepare('UPDATE word_groups SET name = ? WHERE id = ?');
const delGroup = db.prepare('DELETE FROM word_groups WHERE id = ?');
const moveWordsToGroup = db.prepare('UPDATE sensitive_words SET group_id = ? WHERE group_id = ?');

function listWordGroups() { return allGroups.all(); }
function findWordGroupByName(name) { return getGroupByName.get(String(name)) || null; }
function findWordGroupById(id) { return getGroup.get(String(id)) || null; }

// 按名取组，不存在则自动建（导入 / 预置词库共用；重名返回 null 由调用方提示）
function ensureWordGroupByName(name) {
  const n = String(name || '').trim();
  if (!n) return UNCATEGORIZED_GROUP_ID;
  const exist = getGroupByName.get(n);
  if (exist) return exist.id;
  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insGroup.run(id, n, 10, 0, now());
  return id;
}

function saveWordGroup(name) {
  const n = String(name || '').trim();
  if (!n) return { ok: false, status: 400, error: '分组名称必填' };
  if (getGroupByName.get(n)) return { ok: false, status: 409, error: '已存在同名分组' };
  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  insGroup.run(id, n, 10, 0, now());
  return { ok: true, group: getGroup.get(id) };
}

function updateWordGroup(id, patch) {
  const row = getGroup.get(String(id));
  if (!row) return { ok: false, status: 404, error: '分组不存在' };
  if (row.system) return { ok: false, status: 400, error: '系统分组不可改名' };
  const n = String(patch.name || '').trim();
  if (!n) return { ok: false, status: 400, error: '分组名称必填' };
  const dup = getGroupByName.get(n);
  if (dup && dup.id !== String(id)) return { ok: false, status: 409, error: '已存在同名分组' };
  updGroupName.run(n, String(id));
  return { ok: true, group: getGroup.get(String(id)) };
}

// 删除分组：组内词条自动移入「未分组」（不删词条）；系统组禁删
function deleteWordGroup(id) {
  const row = getGroup.get(String(id));
  if (!row) return { ok: false, status: 404, error: '分组不存在' };
  if (row.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  const moved = db.prepare('SELECT COUNT(*) AS n FROM sensitive_words WHERE group_id = ?').get(String(id)).n;
  moveWordsToGroup.run(UNCATEGORIZED_GROUP_ID, String(id));
  delGroup.run(String(id));
  return { ok: true, moved };
}

// 一次性迁移：category 自由文本 → 分组实体（幂等；只处理 group_id 为空的词条）
function migrateWordGroups() {
  if (!getGroup.get(UNCATEGORIZED_GROUP_ID)) {
    insGroup.run(UNCATEGORIZED_GROUP_ID, '未分组', 0, 1, now());
  }
  const pending = db.prepare('SELECT id, category FROM sensitive_words WHERE group_id IS NULL').all();
  for (const r of pending) {
    db.prepare('UPDATE sensitive_words SET group_id = ? WHERE id = ?')
      .run(ensureWordGroupByName(r.category), r.id);
  }
  if (pending.length) console.log(`[敏感词] 分组迁移完成：${pending.length} 条词条已按原分类归组`);
}

// ---- 用户分组（user_groups，15-用户分组与工作流授权）----
// 参照敏感词分组（word_groups）惯例；多 parent_id 支持子分组，树在内存构建（全表几十行，不用递归 SQL）
const UNGROUPED_USER_GROUP_ID = 'ug_uncategorized';
// 内测组：系统内置分组（不可改名/删除/改层级排序）；同名已存在则升级为系统组（保留 id 与成员，不改 id 免断链）
const INTERNAL_BETA_GROUP_ID = 'ug_internal_beta';
// AI 测试组（2026-10-09）：**内测组的子分组**（系统内置，不可改名/删除）。
// 放入该组的真实账号 = 授权 AI 以该账号身份跑平台功能测试；账号平时仍可正常登录使用。
// 挂在内测组下是为了复用「授权向下穿透」：新建工作流默认只授权内测组 → AI 组自动可见，无需改默认逻辑。
const AI_TEST_GROUP_ID = 'ug_ai_test';
const AI_TEST_GROUP_NAME = 'AI 测试组';
const insUserGroup = db.prepare('INSERT INTO user_groups (id, name, parent_id, sort, system, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const getUserGroup = db.prepare('SELECT * FROM user_groups WHERE id = ?');
const getUserGroupByName = db.prepare('SELECT * FROM user_groups WHERE name = ?');
const allUserGroups = db.prepare(`
  SELECT g.*, (SELECT COUNT(*) FROM users u WHERE u.group_id = g.id) AS count
  FROM user_groups g ORDER BY g.system DESC, g.sort, g.created_at`);
const updUserGroupRow = db.prepare('UPDATE user_groups SET name = ?, parent_id = ?, sort = ? WHERE id = ?');
const delUserGroupRow = db.prepare('DELETE FROM user_groups WHERE id = ?');
const moveUsersToGroup = db.prepare('UPDATE users SET group_id = ? WHERE group_id = ?');

// 播种「未分组」系统组 + 老用户归组（幂等，仅首次）
// ⚠️ 中台账号（role=admin）归「账号管理」管，不参与用户分组：迁移排除 + 每次启动强制清出（防历史脏数据回流）
function migrateUserGroups() {
  if (!getUserGroup.get(UNGROUPED_USER_GROUP_ID)) {
    insUserGroup.run(UNGROUPED_USER_GROUP_ID, '未分组', null, 0, 1, now());
  }
  // 内测组（系统内置）：存量同名普通分组 → 原地升级为 system=1（id 不变，成员不丢）；不存在则播种
  const beta = db.prepare("SELECT id, system FROM user_groups WHERE name = '内测组' ORDER BY created_at LIMIT 1").get();
  if (beta) {
    if (!beta.system) db.prepare('UPDATE user_groups SET system = 1 WHERE id = ?').run(beta.id);
  } else if (!getUserGroup.get(INTERNAL_BETA_GROUP_ID)) {
    insUserGroup.run(INTERNAL_BETA_GROUP_ID, '内测组', null, 10, 1, now());
  }
  // AI 测试组（2026-10-09，系统内置）：挂在内测组**下面**当子分组 ——
  //   新建工作流默认只授权「内测组」，而授权向下穿透（勾父组 = 子组全部可见，见 expandGroupsWithDescendants）
  //   → AI 组账号自动获得新工作流的可见性，**无需改默认授权逻辑**。
  //   存量同名普通分组 → 原地升级为系统组并挂到内测组下（保留 id 与成员）。
  const betaId = (beta && beta.id) || INTERNAL_BETA_GROUP_ID;
  const aiRow = db.prepare('SELECT id, system, parent_id FROM user_groups WHERE name = ? ORDER BY created_at LIMIT 1').get(AI_TEST_GROUP_NAME);
  if (aiRow) {
    if (!aiRow.system || aiRow.parent_id !== betaId) {
      db.prepare('UPDATE user_groups SET system = 1, parent_id = ? WHERE id = ?').run(betaId, aiRow.id);
    }
  } else if (getUserGroup.get(betaId)) {
    insUserGroup.run(AI_TEST_GROUP_ID, AI_TEST_GROUP_NAME, betaId, 10, 1, now());
  }
  const cleaned = db.prepare("UPDATE users SET group_id = NULL WHERE role = 'admin' AND group_id IS NOT NULL").run();
  if (cleaned.changes) console.log(`[用户分组] 已将 ${cleaned.changes} 个中台账号移出用户分组（中台账号不参与分组）`);
  const n = db.prepare("SELECT COUNT(*) AS n FROM users WHERE group_id IS NULL AND role != 'admin'").get().n;
  if (n) {
    db.prepare("UPDATE users SET group_id = ? WHERE group_id IS NULL AND role != 'admin'").run(UNGROUPED_USER_GROUP_ID);
    console.log(`[用户分组] 迁移完成：${n} 个存量用户已归入「未分组」`);
  }
}

function listUserGroups() { return allUserGroups.all(); }
function findUserGroupById(id) { return getUserGroup.get(String(id)) || null; }

/**
 * 解析「拟分配给某用户的分组 id」→ 实际可用的分组 id。
 * 分组存在则原样返回；空值或**分组已被删除**（悬空引用）一律回退系统「未分组」组。
 * 邀请码绑定的分组可能在注册前被删 → 注册时必须兜底，不能让用户的 group_id 悬空。
 */
function resolveUserGroupId(id) {
  const want = id ? String(id) : '';
  if (want && getUserGroup.get(want)) return want;
  return UNGROUPED_USER_GROUP_ID;
}

/**
 * 给定一组分组 id，返回「含全部后代」的 id 集合（授权向下穿透）。
 * 15 方案规则一：勾父组 = 其所有子组成员全部可见。
 */
function expandGroupsWithDescendants(groupIds) {
  const wanted = new Set((groupIds || []).map(String));
  if (!wanted.size) return wanted;
  const rows = db.prepare('SELECT id, parent_id FROM user_groups').all();
  // 反向索引：parent -> [children]；自顶向下扩散（几十行，O(n·深度) 足够）
  const childrenOf = new Map();
  for (const r of rows) {
    if (r.parent_id) {
      if (!childrenOf.has(r.parent_id)) childrenOf.set(r.parent_id, []);
      childrenOf.get(r.parent_id).push(r.id);
    }
  }
  const queue = [...wanted];
  while (queue.length) {
    const cur = queue.shift();
    for (const child of childrenOf.get(cur) || []) {
      if (!wanted.has(child)) { wanted.add(child); queue.push(child); }
    }
  }
  return wanted;
}

/**
 * 给定用户 group_id，返回「所在组 + 全部祖先」链（可见向上穿透）。
 * 15 方案规则二：挂在子组的成员，天然可见所有祖先组的工作流。断链（父组被意外删掉）按止于断点处理。
 */
function userGroupChain(groupId) {
  const chain = new Set();
  let cur = groupId ? String(groupId) : null;
  let guard = 0;
  while (cur && guard++ < 32) { // 层级上限保护，防脏数据成环
    chain.add(cur);
    const row = getUserGroup.get(cur);
    cur = row ? row.parent_id : null;
    if (chain.has(cur)) break;
  }
  return chain;
}

function saveUserGroup({ name, parent_id, sort }) {
  const n = String(name || '').trim();
  if (!n) return { ok: false, status: 400, error: '分组名称必填' };
  if (getUserGroupByName.get(n)) return { ok: false, status: 409, error: '已存在同名分组' };
  let parent = null;
  if (parent_id) {
    parent = getUserGroup.get(String(parent_id));
    if (!parent) return { ok: false, status: 400, error: '上级分组不存在' };
  }
  const id = `ug_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = Number.isFinite(Number(sort)) ? Number(sort) : 10;
  insUserGroup.run(id, n, parent ? parent.id : null, s, 0, now());
  return { ok: true, group: getUserGroup.get(id) };
}

function updateUserGroup(id, patch) {
  const row = getUserGroup.get(String(id));
  if (!row) return { ok: false, status: 404, error: '分组不存在' };
  const n = String(patch.name || row.name).trim();
  if (!n) return { ok: false, status: 400, error: '分组名称必填' };
  const dup = getUserGroupByName.get(n);
  if (dup && dup.id !== String(id)) return { ok: false, status: 409, error: '已存在同名分组' };
  if (row.system) return { ok: false, status: 400, error: '系统分组不可修改' };
  // 父级：显式传 parent_id 才动（不传保持原状）；不允许把自己挂到自己的后代上（成环）
  let parent = row.parent_id;
  if (patch.parent_id !== undefined) {
    const pid = patch.parent_id ? String(patch.parent_id) : null;
    if (pid === String(id)) return { ok: false, status: 400, error: '上级分组不能是自己' };
    if (pid) {
      const pRow = getUserGroup.get(pid);
      if (!pRow) return { ok: false, status: 400, error: '上级分组不存在' };
      const descendants = expandGroupsWithDescendants([id]);
      if (descendants.has(pid)) return { ok: false, status: 400, error: '上级分组不能是自己的子分组' };
    }
    parent = pid;
  }
  const sort = patch.sort === undefined ? row.sort : (Number.isFinite(Number(patch.sort)) ? Number(patch.sort) : row.sort);
  updUserGroupRow.run(n, parent, sort, String(id));
  return { ok: true, group: getUserGroup.get(String(id)) };
}

// 删除分组：组内用户自动移入「未分组」（不删用户）；有子分组拒绝（先删/移子组）；系统组禁删
function deleteUserGroup(id) {
  const row = getUserGroup.get(String(id));
  if (!row) return { ok: false, status: 404, error: '分组不存在' };
  if (row.system) return { ok: false, status: 400, error: '系统分组不可删除' };
  const hasChildren = db.prepare('SELECT COUNT(*) AS n FROM user_groups WHERE parent_id = ?').get(String(id)).n;
  if (hasChildren) return { ok: false, status: 400, error: '该分组下还有子分组，请先处理子分组' };
  const moved = db.prepare('SELECT COUNT(*) AS n FROM users WHERE group_id = ?').get(String(id)).n;
  moveUsersToGroup.run(UNGROUPED_USER_GROUP_ID, String(id));
  delUserGroupRow.run(String(id));
  return { ok: true, moved };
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

/** 批量删除某库下的条目（ids 必须属于该 kb，防跨库误删）；返回实际删除条数（单次上限 500） */
const delKbDocInKbStmt = db.prepare('DELETE FROM knowledge_docs WHERE kb_id = ? AND id = ?');
function deleteKnowledgeDocsBatch(kbId, ids) {
  const clean = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean).slice(0, 500);
  if (!String(kbId || '').trim() || !clean.length) return 0;
  let n = 0;
  for (const id of clean) n += delKbDocInKbStmt.run(String(kbId), id).changes;
  return n;
}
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
migrateWorkflowGroups(); // 工作流分组：确保系统兜底组「未分组」存在（幂等）
migrateSkillGroups(); // Skill 分组：同上（幂等）
migrateKnowledgeGroups(); // 知识库分组：同上（幂等；2026-10-17）

// 敏感词分组迁移（幂等；建「未分组」系统组 + category 文本 → 分组实体）
migrateWordGroups();

// 用户分组迁移（幂等；建「未分组」系统组 + 存量用户归组，见 15-用户分组与工作流授权）
migrateUserGroups();

// ---- 工单（tickets）----
// 分类用固定枚举：workflow 类带「自动建工作流」分支，做成动态类型会让处理分支不可控
const TICKET_TYPES = ['suggestion', 'workflow', 'bug', 'other'];
// 状态（2026-10-04 改版）：pending 待处理 / replied 已回复 / closed 关闭
//   · 中台回复（admin 评论）后由 pending 自动转 replied
//   · closed 由中台人工确认关闭；关闭后用户端只能查看，不能再发评论
const TICKET_STATUS = ['pending', 'replied', 'closed'];

// 存量迁移（2026-10-04 状态改版，幂等）：auto_created → replied；done / rejected → closed
try {
  db.exec("UPDATE tickets SET status = 'replied' WHERE status = 'auto_created'");
  db.exec("UPDATE tickets SET status = 'closed' WHERE status IN ('done', 'rejected')");
} catch { /* 忽略 */ }

// 存量迁移（2026-10-04 处理人改存昵称，幂等）：handler 由 username 刷成对应账号的昵称。
// 条件里的 handler = users.username 保证「已刷过的不再匹配」（刷完后 handler 是昵称，匹配不到 username）。
try {
  db.exec(`
    UPDATE tickets
       SET handler = (SELECT COALESCE(NULLIF(a.nickname, ''), a.username) FROM console_accounts a WHERE a.username = tickets.handler)
     WHERE handler IS NOT NULL
       AND EXISTS (SELECT 1 FROM console_accounts a WHERE a.username = tickets.handler AND a.nickname IS NOT NULL AND a.nickname <> '')
  `);
} catch { /* 忽略 */ }

const upsertTicket = db.prepare(`
  INSERT INTO tickets (id, user_id, type, title, content, content_polished, status, ai_result,
                       rule_hit, handler, admin_note, digest_at, attachments, user_read_at, admin_read_at,
                       created_at, updated_at, handled_at, support_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET type = excluded.type,
                                title = excluded.title,
                                content = excluded.content,
                                content_polished = excluded.content_polished,
                                status = excluded.status,
                                ai_result = excluded.ai_result,
                                rule_hit = excluded.rule_hit,
                                handler = excluded.handler,
                                support_id = excluded.support_id,
                                admin_note = excluded.admin_note,
                                digest_at = excluded.digest_at,
                                attachments = excluded.attachments,
                                user_read_at = excluded.user_read_at,
                                admin_read_at = excluded.admin_read_at,
                                updated_at = excluded.updated_at,
                                handled_at = excluded.handled_at
`);
const getTicketStmt = db.prepare('SELECT * FROM tickets WHERE id = ?');
const allTicketsStmt = db.prepare('SELECT * FROM tickets ORDER BY created_at DESC');
const ticketsByUserStmt = db.prepare('SELECT * FROM tickets WHERE user_id = ? ORDER BY created_at DESC');
const pendingTicketsStmt = db.prepare("SELECT * FROM tickets WHERE status = 'pending' ORDER BY created_at ASC");
const cntTicketsSinceStmt = db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE user_id = ? AND created_at >= ?');

/** 读出的 attachments 是 JSON 字符串 → 解析成数组，对上层透明 */
function decTicket(row) {
  if (!row) return null;
  if (typeof row.attachments === 'string') {
    try { row.attachments = JSON.parse(row.attachments) || []; } catch { row.attachments = []; }
  } else if (!Array.isArray(row.attachments)) {
    row.attachments = [];
  }
  return row;
}

function saveTicket(t) {
  if (!t || !t.id) return;
  const att = Array.isArray(t.attachments) ? JSON.stringify(t.attachments)
    : (typeof t.attachments === 'string' ? t.attachments : null);
  upsertTicket.run(
    String(t.id), String(t.user_id), String(t.type), String(t.title), String(t.content),
    t.content_polished || null, t.status || 'pending', t.ai_result || null,
    t.rule_hit || null, t.handler || null, t.admin_note || null, t.digest_at || null, att,
    t.user_read_at || null, t.admin_read_at || null,
    t.created_at || now(), t.updated_at || now(), t.handled_at || null,
    t.support_id || null,
  );
}
function getTicket(id) { return decTicket(getTicketStmt.get(String(id)) || null); }
function listTickets() { return allTicketsStmt.all().map(decTicket); }
function listTicketsByUser(userId) { return ticketsByUserStmt.all(String(userId)).map(decTicket); }
/** 未处理工单（12 小时汇总邮件用） */
function listPendingTickets() { return pendingTicketsStmt.all().map(decTicket); }
/** 某用户自某时刻起提交的工单数（提交配额用） */
function countTicketsByUserSince(userId, sinceIso) {
  return cntTicketsSinceStmt.get(String(userId), String(sinceIso)).n;
}

// ---- 工单评论（ticket_comments）：用户与中台的往来沟通 ----
const upsertTicketComment = db.prepare(`
  INSERT INTO ticket_comments (id, ticket_id, author_id, author_role, author_name, content, auto, attachments, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET content = excluded.content, attachments = excluded.attachments
`);
const commentsByTicketStmt = db.prepare('SELECT * FROM ticket_comments WHERE ticket_id = ? ORDER BY created_at ASC');
const cntCommentsByTicketStmt = db.prepare('SELECT COUNT(*) AS n FROM ticket_comments WHERE ticket_id = ?');
const allCommentsStmt = db.prepare('SELECT * FROM ticket_comments ORDER BY created_at ASC');

function saveTicketComment(c) {
  if (!c || !c.id || !c.ticket_id) return;
  upsertTicketComment.run(
    String(c.id), String(c.ticket_id), String(c.author_id), String(c.author_role || 'user'),
    c.author_name || null, String(c.content), 0,
    Array.isArray(c.attachments) && c.attachments.length ? JSON.stringify(c.attachments) : null,
    c.created_at || now(),
  );
}
/** 评论附件的 JSON 字符串 → 数组（对上层透明；与 decTicket 同款） */
function decComment(row) {
  if (!row) return row;
  if (typeof row.attachments === 'string') {
    try { row.attachments = JSON.parse(row.attachments) || []; } catch { row.attachments = []; }
  } else if (!Array.isArray(row.attachments)) {
    row.attachments = [];
  }
  return row;
}
function listTicketComments(ticketId) { return commentsByTicketStmt.all(String(ticketId)).map(decComment); }
function countTicketComments(ticketId) { return cntCommentsByTicketStmt.get(String(ticketId)).n; }
/** 全量评论（列表页一次性取回再分组，避免逐条查询） */
function listAllTicketComments() { return allCommentsStmt.all().map(decComment); }

// ---- 公告（announcements / announcement_reads）----
const insAnnouncement = db.prepare(`
  INSERT INTO announcements (id, title, content_html, publisher_id, publisher_name, scope, target_ids, status, created_at, updated_at, retracted_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, content_html = excluded.content_html,
    scope = excluded.scope, target_ids = excluded.target_ids, updated_at = excluded.updated_at
`);
const allAnnouncementsStmt = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC');
const getAnnouncementStmt = db.prepare('SELECT * FROM announcements WHERE id = ?');
const retractAnnStmt = db.prepare("UPDATE announcements SET status = 'retracted', retracted_at = ?, updated_at = ? WHERE id = ?");
const delAnnStmt = db.prepare('DELETE FROM announcements WHERE id = ?');
const readIdsStmt = db.prepare('SELECT announcement_id FROM announcement_reads WHERE user_id = ?');
const insReadStmt = db.prepare('INSERT INTO announcement_reads (announcement_id, user_id, read_at) VALUES (?, ?, ?) ON CONFLICT(announcement_id, user_id) DO NOTHING');
const delReadsStmt = db.prepare('DELETE FROM announcement_reads WHERE announcement_id = ?');

function saveAnnouncement(a) {
  if (!a || !a.id || !a.title) return;
  insAnnouncement.run(
    String(a.id), String(a.title), String(a.content_html || ''), String(a.publisher_id),
    a.publisher_name || null, String(a.scope || 'public'),
    a.target_ids || null, String(a.status || 'published'),
    a.created_at || now(), a.updated_at || now(), a.retracted_at || null,
  );
}
function listAnnouncements() { return allAnnouncementsStmt.all(); }
function getAnnouncement(id) { return getAnnouncementStmt.get(String(id)) || null; }
function retractAnnouncement(id) { retractAnnStmt.run(now(), now(), String(id)); return getAnnouncement(id); }
function deleteAnnouncement(id) { delReadsStmt.run(String(id)); delAnnStmt.run(String(id)); }
function markAnnouncementRead(annId, userId) { insReadStmt.run(String(annId), String(userId), now()); }
function readAnnouncementIds(userId) { return new Set(readIdsStmt.all(String(userId)).map((r) => r.announcement_id)); }

module.exports = {
  saveSession, loadSession, saveTask, loadTask, loadTasks, setTaskIgnored, getTaskRow, setTaskTerminalHash, saveAiRun, loadAiRun, listAiRuns, deleteAiRuns, loadTasksBySession, firstTaskIdBySession,
  loadTasksByOwner, loadSessionsByIds,
  deleteTask, deleteSession,
  countTasksByName,
  saveProject, loadProject, findProjectByName, listProjectsByOwner, deleteProjectRow, ensureProject,
  saveUser, findUserByUsername, findUserByEmail, findUserById, listUsers, publicUser,
  findConsoleAccountByUsername, findConsoleAccountByEmail,
  saveTicket, getTicket, listTickets, listTicketsByUser, listPendingTickets, countTicketsByUserSince,
  saveTicketComment, listTicketComments, countTicketComments, listAllTicketComments,
  saveAnnouncement, listAnnouncements, getAnnouncement, retractAnnouncement, deleteAnnouncement,
  markAnnouncementRead, readAnnouncementIds,
  TICKET_TYPES, TICKET_STATUS,
  listConsoleAccounts, findConsoleAccount, saveConsoleAccount, setConsoleMustChange, listEndUsers, findEndUser,
  listSupportAgents, parseSupportTypes,
  listUserGroups, findUserGroupById, resolveUserGroupId, saveUserGroup, updateUserGroup, deleteUserGroup,
  expandGroupsWithDescendants, userGroupChain, UNGROUPED_USER_GROUP_ID, AI_TEST_GROUP_ID,
  createInvite, listInvites, consumeInvite, consumeInvitePrecheck, deleteInvite,
  saveModel, findModel, listModels, setDefaultModel, deleteModel, defaultModel, publicModel,
  saveWord, findWordById, findWordByText, listWords, updateWord, deleteWord, wordsByLevel,
  listWordGroups, findWordGroupById, findWordGroupByName, ensureWordGroupByName,
  saveWordGroup, updateWordGroup, deleteWordGroup, UNCATEGORIZED_GROUP_ID,
  saveBrandSettings, getBrandSettings, saveMenuSettings, loadMenuSettings,
  saveMailSettings, getMailSettings,
  saveWorkflow, loadWorkflow, listWorkflows, deleteWorkflow, kvGet, kvSet, kvDel,
  getUserLang, setUserLang, LANG_CODES,
  getUserPrefs, setUserPrefs, PREF_SCHEMA,
  saveMailTemplate, getMailTemplate, listMailTemplateRows, deleteMailTemplate,
  listIndustryTemplates, findIndustryTemplate, saveIndustryTemplate, deleteIndustryTemplate,
  countIndustryTemplates, groupIndustryTemplates, seedIndustryTemplatesIfEmpty,
  listWorkflowGroups, findWorkflowGroupById, findWorkflowGroupByName, ensureWorkflowGroupByName,
  saveWorkflowGroup, updateWorkflowGroup, deleteWorkflowGroup, migrateWorkflowGroups, UNGROUPED_WF_GROUP_ID,
  // Skill 分组（2026-10-15）
  listSkillGroups, findSkillGroupById, findSkillGroupByName, saveSkillGroup, updateSkillGroup,
  deleteSkillGroup, setSkillGroup, skillIdsInGroup, migrateSkillGroups, UNGROUPED_SK_GROUP_ID,
  listKnowledgeBases, findKnowledgeBase, saveKnowledgeBase, deleteKnowledgeBase, countKnowledgeBases,
  // 知识库分组（2026-10-17）
  UNGROUPED_KB_GROUP_ID,
  listKnowledgeGroups, findKnowledgeGroupById, findKnowledgeGroupByName, saveKnowledgeGroup,
  updateKnowledgeGroup, deleteKnowledgeGroup, setKnowledgeGroup, knowledgeIdsInGroup, migrateKnowledgeGroups,
  listKnowledgeDocs, findKnowledgeDoc, saveKnowledgeDoc, deleteKnowledgeDoc, deleteKnowledgeDocsBatch, countKnowledgeDocs,
  loadKnowledgeText, KB_ITEM_MAX_CHARS, KB_BUDGET_CHARS,
  saveSkill, loadSkill, listSkills, deleteSkill, setSkillLocked, seedBuiltinSkills,
  getSkillRaw, setSkillTerminalHash, findKnowledgeBase, setKbTerminalHash,
  upsertTerminalSkill, upsertTerminalKb,
  db,
};
