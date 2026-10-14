/** 用户管理：新增系统分组「内测组」（不可删除、不可修改）——2026-10-02 */
const fs = require('fs');
const BASE = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';

// ---------- 1) db.cjs：幂等播种/升级「内测组」为系统分组 ----------
const dbp = BASE + 'server/db.cjs';
let db = fs.readFileSync(dbp, 'utf8');
if (db.includes('INTERNAL_BETA_GROUP_ID')) { console.log('db already patched'); } else {
  const A1 = "const UNGROUPED_USER_GROUP_ID = 'ug_uncategorized';";
  if (!db.includes(A1)) { console.log('A1 MISSING'); process.exit(1); }
  db = db.replace(A1, A1 + "\n// 内测组：系统内置分组（不可改名/删除/改层级排序）；同名已存在则升级为系统组（保留 id 与成员，不改 id 免断链）\nconst INTERNAL_BETA_GROUP_ID = 'ug_internal_beta';");

  const A2 = `  if (!getUserGroup.get(UNGROUPED_USER_GROUP_ID)) {
    insUserGroup.run(UNGROUPED_USER_GROUP_ID, '未分组', null, 0, 1, now());
  }`;
  if (!db.includes(A2)) { console.log('A2 MISSING'); process.exit(1); }
  const INJECT = A2 + `
  // 内测组（系统内置）：存量同名普通分组 → 原地升级为 system=1（id 不变，成员不丢）；不存在则播种
  const beta = db.prepare("SELECT id, system FROM user_groups WHERE name = '内测组' ORDER BY created_at LIMIT 1").get();
  if (beta) {
    if (!beta.system) db.prepare('UPDATE user_groups SET system = 1 WHERE id = ?').run(beta.id);
  } else if (!getUserGroup.get(INTERNAL_BETA_GROUP_ID)) {
    insUserGroup.run(INTERNAL_BETA_GROUP_ID, '内测组', null, 10, 1, now());
  }`;
  db = db.replace(A2, INJECT);

  // 系统分组：禁止任何修改（改名/层级/排序）——用户要求「不可修改」
  const A3 = "  if (row.system && n !== row.name) return { ok: false, status: 400, error: '系统分组不可改名' };";
  if (!db.includes(A3)) { console.log('A3 MISSING'); process.exit(1); }
  db = db.replace(A3, "  if (row.system) return { ok: false, status: 400, error: '系统分组不可修改' };");

  fs.writeFileSync(dbp, db);
  console.log('db.cjs patched');
}

// ---------- 2) UsersPage：系统分组按真实名称显示（原来所有 system 组都显示「未分组」） ----------
const up = BASE + 'console/src/pages/UsersPage.jsx';
let u = fs.readFileSync(up, 'utf8');
if (u.includes('g.id === GROUP_NONE ? t(')) { console.log('UsersPage already patched'); } else {
  const A4 = "  const groupNameOf = (g) => (g.system ? t('ugroup_none') : g.name);";
  if (!u.includes(A4)) { console.log('A4 MISSING'); process.exit(1); }
  u = u.replace(A4,
    "  // 「未分组」是系统组且有自己的固定文案；其他系统组（如内测组）显示真实名称\n"
    + "  const groupNameOf = (g) => (g.id === GROUP_NONE ? t('ugroup_none') : g.name);");
  fs.writeFileSync(up, u);
  console.log('UsersPage patched');
}
