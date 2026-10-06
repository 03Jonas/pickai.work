/**
 * 账号物理分表（2026-10-05）：users（用户端）+ console_accounts（中台）
 *  原则：零数据丢失、可回滚、登录链路行为不变（跨表查重保证用户名/邮箱仍全局唯一）
 *  策略：users 表结构**不动**（role 列保留作兼容标记，恒为 'user'）；中台账号搬进新表并从 users 删除
 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('console_accounts')) { console.log('已拆分'); process.exit(0); }

// ---------- 1) 建新表 + 迁移（必须在所有 prepare 之前） ----------
const A1 = `// 客服字段迁移（2026-10-05，幂等）：老库补 is_support / support_types 两列`;
if (!s.includes(A1)) { console.log('A1 MISSING'); process.exit(1); }
s = s.replace(A1, `// ===== 账号物理分表（2026-10-05）=====
// 中台账号独立成表：字段（菜单权限 / 是否客服 / 负责工单类型）与用户端用户零重叠，
// 生命周期与权限模型完全不同。用户端 users 表结构保持不变（role 列保留作兼容标记，恒为 'user'）。
db.exec(\`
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
    support_types    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_console_support ON console_accounts(is_support, status);
\`);

// 迁移：users 里的中台账号（role='admin'）搬进 console_accounts，再从 users 删除。
// 幂等：搬完 users 里就没有 role='admin' 了，重跑为空操作；INSERT OR IGNORE 防重复搬运。
try {
  const admins = db.prepare("SELECT * FROM users WHERE role = 'admin'").all();
  const ins = db.prepare(\`INSERT OR IGNORE INTO console_accounts
    (id, username, password_hash, nickname, email, avatar, status, created_at, last_login_at, menu_permissions, is_support, support_types)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)\`);
  for (const r of admins) {
    ins.run(String(r.id), String(r.username), String(r.password_hash), r.nickname || null, r.email || null,
      r.avatar || null, r.status || 'active', String(r.created_at), r.last_login_at || null,
      r.menu_permissions || null, r.is_support ? 1 : 0, r.support_types || null);
  }
  if (admins.length) {
    db.prepare("DELETE FROM users WHERE role = 'admin'").run();
    console.log(\`[db] 账号分表迁移：\${admins.length} 个中台账号已迁移至 console_accounts\`);
  }
} catch (e) { console.warn('[db] 账号分表迁移异常（可重跑）：' + e.message); }

${A1}`);

// ---------- 2) prepared statements ----------
const A2 = `const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');`;
if (!s.includes(A2)) { console.log('A2 MISSING'); process.exit(1); }
s = s.replace(A2, `// 中台账号（console_accounts）
const upsertConsoleRow = db.prepare(\`
  INSERT INTO console_accounts (id, username, password_hash, nickname, email, avatar, status, created_at,
                                last_login_at, menu_permissions, is_support, support_types)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET username = excluded.username,
                                password_hash = excluded.password_hash,
                                nickname = excluded.nickname,
                                email = excluded.email,
                                avatar = excluded.avatar,
                                status = excluded.status,
                                last_login_at = excluded.last_login_at,
                                menu_permissions = excluded.menu_permissions,
                                is_support = excluded.is_support,
                                support_types = excluded.support_types
\`);
const getConsoleById = db.prepare('SELECT * FROM console_accounts WHERE id = ?');
const getConsoleByUsername = db.prepare('SELECT * FROM console_accounts WHERE username = ?');
const getConsoleByEmail = db.prepare('SELECT * FROM console_accounts WHERE email = ?');
const allConsoles = db.prepare('SELECT * FROM console_accounts ORDER BY created_at DESC');

// 用户端用户（users）
const getUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');`);

// ---------- 3) 通用查询：两表兜底（用户名/邮箱仍全局唯一，登录无歧义） ----------
const A3 = `function findUserByUsername(username) {
  return decUser(getUserByUsername.get(String(username)) || null);
}`;
if (!s.includes(A3)) { console.log('A3 MISSING'); process.exit(1); }
s = s.replace(A3, `function findUserByUsername(username) {
  // 跨两张表：登录、注册查重都靠它（用户名/邮箱保持全局唯一 → 登录入口无歧义）
  return decUser(getUserByUsername.get(String(username)) || null)
    || decConsole(getConsoleByUsername.get(String(username)) || null);
}`);

const A4 = `function findUserByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return e ? decUser(getUserByEmail.get(e) || null) : null;
}`;
if (!s.includes(A4)) { console.log('A4 MISSING'); process.exit(1); }
s = s.replace(A4, `function findUserByEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  return decUser(getUserByEmail.get(e) || null) || decConsole(getConsoleByEmail.get(e) || null);
}`);

const A5 = `function findUserById(id) {
  return decUser(getUserById.get(String(id)) || null);
}`;
if (!s.includes(A5)) { console.log('A5 MISSING'); process.exit(1); }
s = s.replace(A5, `function findUserById(id) {
  // 跨两张表：token 里的 uid 不区分端（先查用户端——量更大，再查中台）
  return decUser(getUserById.get(String(id)) || null)
    || decConsole(getConsoleById.get(String(id)) || null);
}`);

const A6 = `function listUsers() {
  return allUsers.all().map(decUser);
}`;
if (!s.includes(A6)) { console.log('A6 MISSING'); process.exit(1); }
s = s.replace(A6, `function listUsers() {
  return [...allUsers.all().map(decUser), ...allConsoles.all().map(decConsole)];
}`);

// ---------- 4) saveUser 分流 ----------
const A7 = `function saveUser(user) {
  if (!user || !user.id) return;`;
if (!s.includes(A7)) { console.log('A7 MISSING'); process.exit(1); }
s = s.replace(A7, `/** 中台账号行：补齐 publicUser 期望的字段（BYOK / 背景等中台账号没有 → 给中性默认） */
function decConsole(row) {
  if (!row) return null;
  return { ...row, role: 'admin', byok_required: 0, api_key: null, api_key_meta: null, background: null, bg_opacity: null, group_id: null };
}

function saveUser(user) {
  if (!user || !user.id) return;
  // 物理分表后按角色分流：中台账号写 console_accounts，用户端用户写 users
  if (user.role === 'admin') {
    const permsC = user.menu_permissions == null ? null
      : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));
    const stC = user.support_types == null ? null
      : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));
    upsertConsoleRow.run(String(user.id), String(user.username), user.password_hash,
      user.nickname || null, user.email || null, user.avatar || null, user.status || 'active',
      user.created_at || now(), user.last_login_at || null, permsC,
      user.is_support ? 1 : 0, stC);
    return;
  }`);

// ---------- 5) 语义入口直查各自表 ----------
const A8 = `function listConsoleAccounts() {
  return allUsers.all().map(decUser).filter((u) => u.role === 'admin');
}
function findConsoleAccount(id) {
  const u = decUser(getUserById.get(String(id)) || null);
  return u && u.role === 'admin' ? u : null;
}`;
if (!s.includes(A8)) { console.log('A8 MISSING'); process.exit(1); }
s = s.replace(A8, `function listConsoleAccounts() {
  return allConsoles.all().map(decConsole); // 直查 console_accounts
}
function findConsoleAccount(id) {
  return decConsole(getConsoleById.get(String(id)) || null);
}`);

const A9 = `function listEndUsers() {
  return allUsers.all().map(decUser).filter((u) => u.role !== 'admin');
}
function findEndUser(id) {
  const u = decUser(getUserById.get(String(id)) || null);
  return u && u.role !== 'admin' ? u : null;
}`;
if (!s.includes(A9)) { console.log('A9 MISSING'); process.exit(1); }
s = s.replace(A9, `function listEndUsers() {
  return allUsers.all().map(decUser); // users 表现已只含用户端用户
}
function findEndUser(id) {
  return decUser(getUserById.get(String(id)) || null);
}`);

// ---------- 6) 工单 handler 回填：handler 存的是中台账号用户名 → 查新表 ----------
const A10 = `       SET handler = (SELECT COALESCE(NULLIF(u.nickname, ''), u.username) FROM users u WHERE u.username = tickets.handler)
     WHERE handler IS NOT NULL
       AND EXISTS (SELECT 1 FROM users u WHERE u.username = tickets.handler AND u.nickname IS NOT NULL AND u.nickname <> '')`;
if (s.includes(A10)) {
  s = s.replace(A10, `       SET handler = (SELECT COALESCE(NULLIF(a.nickname, ''), a.username) FROM console_accounts a WHERE a.username = tickets.handler)
     WHERE handler IS NOT NULL
       AND EXISTS (SELECT 1 FROM console_accounts a WHERE a.username = tickets.handler AND a.nickname IS NOT NULL AND a.nickname <> '')`);
  console.log('  ✓ 工单 handler 回填改查 console_accounts');
}

// ---------- 7) 用户分组的 count：users 表已无中台账号，去掉 role 条件 ----------
s = s.replace("(SELECT COUNT(*) FROM users u WHERE u.group_id = g.id AND u.role != 'admin') AS count",
  '(SELECT COUNT(*) FROM users u WHERE u.group_id = g.id) AS count');

fs.writeFileSync(p, s);
console.log('db.cjs 物理分表改造完成');
