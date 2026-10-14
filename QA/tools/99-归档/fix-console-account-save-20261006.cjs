/**
 * 修复：中台账号改昵称/邮箱不生效（2026-10-06）
 * 根因：console_accounts 无 role 列 → `{...target}` 缺 role → saveUser 走用户端分支 → 静默失败。
 * 修复：① db 加语义写入 saveConsoleAccount（不做 role 判断，直接 upsert console_accounts）；
 *       ② saveUser 加防御（id 已在中台账号表 → 一律按中台账号写回）；
 *       ③ admin-api 三处中台账号写入统一走语义入口。
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);

// ---------- 1) db.cjs：saveUser 防御 + saveConsoleAccount 语义函数 + 导出 ----------
{
  const f = p('server/db.cjs');
  let s = fs.readFileSync(f, 'utf8');

  // 1a) saveUser 分流加防御
  const oldHead = [
    'function saveUser(user) {',
    '  if (!user || !user.id) return;',
    '  // 物理分表后按角色分流：中台账号写 console_accounts，用户端用户写 users',
    "  if (user.role === 'admin') {",
  ].join('\n');
  const newHead = [
    'function saveUser(user) {',
    '  if (!user || !user.id) return;',
    '  // 物理分表后按角色分流：中台账号写 console_accounts，用户端用户写 users',
    '  // 防御（2026-10-06）：console_accounts 无 role 列，从该表读出的记录（改昵称/邮箱）不带 role ——',
    "  // 若只认 user.role==='admin'，这类记录会走用户端分支被静默写错表。故 id 已存在于中台账号表时一律按中台账号写回。",
    "  const isConsole = user.role === 'admin' || !!getConsoleById.get(String(user.id));",
    '  if (isConsole) {',
  ].join('\n');
  if (!s.includes(oldHead)) { console.log('✗ db.cjs saveUser 锚点缺失'); process.exit(1); }
  s = s.replace(oldHead, newHead);

  // 1b) 语义写入函数（插在 saveUser 之后、decUser 之前）
  const anchor = '// 读出的 api_key 为密文 → 解密后返回，对上层（publicUser / llm.cjs）透明';
  if (!s.includes(anchor)) { console.log('✗ db.cjs 插入锚点缺失'); process.exit(1); }
  const fn = [
    '/** 中台账号语义写入（与 listConsoleAccounts/findConsoleAccount 对称）：不做 role 判断，直接 upsert console_accounts */',
    'function saveConsoleAccount(user) {',
    '  if (!user || !user.id) return;',
    '  const permsC = user.menu_permissions == null ? null',
    "    : (typeof user.menu_permissions === 'string' ? user.menu_permissions : JSON.stringify(user.menu_permissions));",
    '  const stC = user.support_types == null ? null',
    "    : (typeof user.support_types === 'string' ? user.support_types : JSON.stringify(user.support_types));",
    '  upsertConsoleRow.run(String(user.id), String(user.username), user.password_hash,',
    "    user.nickname || null, user.email || null, user.avatar || null, user.status || 'active',",
    '    user.created_at || now(), user.last_login_at || null, permsC,',
    '    user.is_support ? 1 : 0, stC);',
    '}',
    '',
    anchor,
  ].join('\n');
  s = s.replace(anchor, fn);

  // 1c) 导出
  const exp = '  saveSkill, loadSkill, listSkills, deleteSkill, setSkillLocked, seedBuiltinSkills,';
  if (!s.includes(exp)) { console.log('✗ db.cjs 导出锚点缺失'); process.exit(1); }
  // 在导出清单里加 saveConsoleAccount（找 findConsoleAccount 附近）
  const expAnchor = /(  listConsoleAccounts, findConsoleAccount,)/;
  if (expAnchor.test(s)) {
    s = s.replace(expAnchor, '$1 saveConsoleAccount,');
  } else {
    const alt = '  saveUser,';
    if (!s.includes(alt)) { console.log('✗ db.cjs 导出锚点2 缺失'); process.exit(1); }
    s = s.replace(alt, '  saveUser, saveConsoleAccount,');
  }
  fs.writeFileSync(f, s);
  done('server/db.cjs：saveUser 防御 + saveConsoleAccount + 导出');
}

// ---------- 2) admin-api.cjs：三处中台账号写入改走语义入口 ----------
{
  const f = p('server/admin-api.cjs');
  let s = fs.readFileSync(f, 'utf8');
  const before = s;
  // 创建中台账号（227）
  s = s.replace("  db.saveUser({\n    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,\n    username,\n    email,",
    "  db.saveConsoleAccount({\n    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,\n    username,\n    email,");
  // 改昵称/权限/客服（278）
  s = s.replace('  db.saveUser(patch);\n  return { ok: true, user: db.publicUser(db.findConsoleAccount(String(id))) };',
    '  db.saveConsoleAccount(patch); // 语义入口：直接写 console_accounts（见 db.saveUser 的 role 分流坑）\n  return { ok: true, user: db.publicUser(db.findConsoleAccount(String(id))) };');
  // 改邮箱（698）
  s = s.replace('  db.saveUser({ ...target, email });', '  db.saveConsoleAccount({ ...target, email }); // 同上：目标必为中台账号');
  if (s === before) { console.log('✗ admin-api 三处替换均未命中'); process.exit(1); }
  fs.writeFileSync(f, s);
  const left = (s.match(/db\.saveUser\(/g) || []).length;
  done('server/admin-api.cjs：三处改语义入口（剩余 db.saveUser 调用 ' + left + ' 处）');
}

console.log('\n修复完成');
