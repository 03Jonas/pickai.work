#!/usr/bin/env node
/**
 * 项目重名拦截验证（2026-10-06）
 *
 * 用户反馈：同名的项目数据会混在一起，要求创建项目时不能同名。
 * 根因：项目身份在版本号体系里用的是「项目名 + 用户」而非 taskId
 *       （`db.countTasksByName` / `version.cjs:buildVersionMap` 都按这个 key 分组），
 *       两个不同项目一旦同名就被当成「同一项目的不同版本」——版本号互相顶掉。
 *
 * 覆盖：
 *   ① GET  /api/project-name-check?name=<已存在名> → taken:true
 *   ② GET  /api/project-name-check?name=<全新名>   → taken:false
 *   ③ POST /api/session 用已存在名 → 409 + code=PROJECT_NAME_TAKEN
 *   ④ POST /api/session 用全新名   → 放行（并即时清理掉该测试会话）
 *   ⑤ 「继续迭代」豁免：同名 iterate 会话**不**被拦（迭代本就要沿用原项目名）
 *
 * 前置：后端 3101 在跑。收尾：只删除本次新建的会话，不动任何既有数据。
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const BASE = process.env.JAI_BASE || 'http://127.0.0.1:3101';
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const postJson = async (p, body, token) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const getJson = async (p, token) => {
  const res = await fetch(`${BASE}${p}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

(async () => {
  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const token = auth.createToken(jonas);

  // 取一个该用户已有的项目名作为「重名样本」
  const mine = db.loadTasks().filter((t) => (t.userId ? String(t.userId) === String(jonas.id) : String(t.sessionUsername || '') === jonas.username));
  const existingName = (mine.find((t) => t.projectName) || {}).projectName;
  if (!existingName) { console.error('该用户名下没有可用项目名做样本'); process.exit(2); }
  console.log(`样本：已有项目名「${existingName}」（该用户名下共 ${mine.length} 个项目）`);

  const before = new Set(db.db.prepare('SELECT id FROM sessions').all().map((r) => r.id));
  const freshName = `重名校验测试-${Date.now().toString(36)}`;

  try {
    // ① 已有名 → taken（注意带 /api 前缀；BASE 不含前缀）
    const c1 = await getJson(`/api/project-name-check?name=${encodeURIComponent(existingName)}`, token);
    check('① 校验接口：已存在名 → taken=true', c1.status === 200 && c1.data.taken === true, JSON.stringify(c1.data));

    // ② 全新名 → 不占用
    const c2 = await getJson(`/api/project-name-check?name=${encodeURIComponent(freshName)}`, token);
    check('② 校验接口：全新名 → taken=false', c2.status === 200 && c2.data.taken === false, JSON.stringify(c2.data));

    // ③ 创建同名项目 → 被拦
    const s1 = await postJson('/api/session', {
      meta: { type: 'site', type_name: '官网', project_name: existingName, description: '' },
    }, token);
    check('③ 创建同名项目被拒（409）', s1.status === 409, `status=${s1.status} ${JSON.stringify(s1.data).slice(0, 120)}`);
    check('③ 返回明确错误码 PROJECT_NAME_TAKEN', s1.data.code === 'PROJECT_NAME_TAKEN', JSON.stringify(s1.data).slice(0, 140));
    check('③ 错误文案点名了冲突的项目名', String(s1.data.error || '').includes(existingName), String(s1.data.error || ''));

    // ④ 全新名 → 放行（随后清理）
    const s2 = await postJson('/api/session', {
      meta: { type: 'site', type_name: '官网', project_name: freshName, description: '' },
    }, token);
    check('④ 全新名创建放行（200）', s2.status === 200 && !!s2.data.sessionId, `status=${s2.status} ${JSON.stringify(s2.data).slice(0, 120)}`);

    // ⑤ 迭代豁免：同名 + type=iterate 不应被拦
    const s3 = await postJson('/api/session', {
      meta: { type: 'iterate', type_name: '继续迭代', project_name: existingName, iterateOf: mine[0].taskId, description: '' },
    }, token);
    check('⑤ 继续迭代豁免：同名 iterate 不被拦', s3.status !== 409, `status=${s3.status} ${JSON.stringify(s3.data).slice(0, 140)}`);
  } finally {
    // 清理：只删本次新建的会话
    const after = db.db.prepare('SELECT id FROM sessions').all().map((r) => r.id);
    const added = after.filter((id) => !before.has(id));
    for (const id of added) db.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    console.log(`  （已清理本次新建的 ${added.length} 个测试会话）`);
  }

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
})();
