/** 「是否为客服」+ 客服负责的工单类型 —— 数据层（2026-10-05） */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('is_support')) { console.log('already patched'); process.exit(0); }

// ---------- 1) 建表 SQL 加两列（新库直接带） ----------
const T = `    avatar TEXT,
    background TEXT,
    bg_opacity TEXT
  );`;
if (!s.includes(T)) { console.log('TABLE ANCHOR MISSING'); process.exit(1); }
s = s.replace(T, `    avatar TEXT,
    background TEXT,
    bg_opacity TEXT,
    is_support INTEGER NOT NULL DEFAULT 0, -- 是否为客服（可被用户端选择为客户支持人员）
    support_types TEXT                       -- 客服负责的工单类型（JSON 数组；NULL/空 = 全类型）
  );`);

// ---------- 2) 幂等迁移：老库补列 ----------
const M = '// ---- 用户分组（user_groups，15-用户分组与工作流授权）----';
if (!s.includes(M)) { console.log('MIGRATE ANCHOR MISSING'); process.exit(1); }
s = s.replace(M, `// 客服字段迁移（2026-10-05，幂等）：老库补 is_support / support_types 两列
try {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('is_support')) db.exec('ALTER TABLE users ADD COLUMN is_support INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('support_types')) db.exec('ALTER TABLE users ADD COLUMN support_types TEXT');
} catch { /* 列已存在 / 并发迁移时忽略 */ }

` + M);

// ---------- 3) upsertUser：写两列 ----------
const U = `  INSERT INTO users (id, username, password_hash, nickname, role, status, created_at,
                     byok_required, api_key, api_key_meta, menu_permissions, last_login_at, email, avatar, background, bg_opacity, group_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
if (!s.includes(U)) { console.log('UPSERT ANCHOR MISSING'); process.exit(1); }
s = s.replace(U, `  INSERT INTO users (id, username, password_hash, nickname, role, status, created_at,
                     byok_required, api_key, api_key_meta, menu_permissions, last_login_at, email, avatar, background, bg_opacity, group_id,
                     is_support, support_types)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

// ON CONFLICT 段补更新（找到 group_id = excluded.group_id 行）
const C = '                                group_id = excluded.group_id';
if (!s.includes(C)) { console.log('CONFLICT ANCHOR MISSING'); process.exit(1); }
s = s.replace(C, C + `,
                                is_support = excluded.is_support,
                                support_types = excluded.support_types`);

// ---------- 4) saveUser：传参 ----------
const SA = `  upsertUser.run(String(user.id), String(user.username), user.password_hash,
    user.nickname || null, user.role || 'user', user.status || 'active', user.created_at || now(),
    user.byok_required ? 1 : 0, user.api_key ? keyvault.encrypt(user.api_key) : null, meta, perms, user.last_login_at || null,
    user.email || null, user.avatar || null, user.background || null, user.bg_opacity || null,
    user.group_id || null);`;
if (!s.includes(SA)) { console.log('SAVEUSER ANCHOR MISSING'); process.exit(1); }
s = s.replace(SA, `  const supportTypes = user.support_types == null ? null
    : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));
  upsertUser.run(String(user.id), String(user.username), user.password_hash,
    user.nickname || null, user.role || 'user', user.status || 'active', user.created_at || now(),
    user.byok_required ? 1 : 0, user.api_key ? keyvault.encrypt(user.api_key) : null, meta, perms, user.last_login_at || null,
    user.email || null, user.avatar || null, user.background || null, user.bg_opacity || null,
    user.group_id || null, user.is_support ? 1 : 0, supportTypes);`);

// ---------- 5) publicUser：对外暴露 ----------
const PU = '    lastLoginAt: row.last_login_at || null,\n  };\n}';
if (!s.includes(PU)) { console.log('PUBLICUSER ANCHOR MISSING'); process.exit(1); }
s = s.replace(PU, `    lastLoginAt: row.last_login_at || null,
    isSupport: !!row.is_support,                       // 是否为客服（用户端提交工单时可选）
    supportTypes: parseSupportTypes(row.support_types), // 客服负责的工单类型；null = 全部类型
  };
}`);

// 解析辅助（放 publicUser 之前）
s = s.replace('function publicUser(row) {', `/** 客服负责类型解析：NULL/空/非法 → null（表示全类型） */
function parseSupportTypes(raw) {
  if (raw == null) return null;
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(arr) && arr.length ? arr.map(String) : null;
  } catch { return null; }
}

/** 列出可作为工单客服的中台账号（启用中 + is_support），可选按工单类型过滤 */
function listSupportAgents(type) {
  return allUsers.all()
    .map(decUser)
    .filter((u) => u.role === 'admin' && u.status === 'active' && u.is_support)
    .filter((u) => {
      if (!type) return true;
      const ts = parseSupportTypes(u.support_types);
      return !ts || ts.includes(String(type)); // 未配置 = 全部类型
    })
    .map((u) => ({
      id: u.id,
      username: u.username,
      nickname: u.nickname || u.username,
      avatarUrl: u.avatar || null,
      supportTypes: parseSupportTypes(u.support_types),
    }));
}

function publicUser(row) {`);

// ---------- 6) 导出 ----------
const E = '  listUserGroups, findUserGroupById, saveUserGroup, updateUserGroup, deleteUserGroup,';
if (!s.includes(E)) { console.log('EXPORT ANCHOR MISSING'); process.exit(1); }
s = s.replace(E, `  listSupportAgents, parseSupportTypes,
${E}`);

fs.writeFileSync(p, s);
console.log('db.cjs patched');
