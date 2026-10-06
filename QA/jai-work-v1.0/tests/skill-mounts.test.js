/**
 * QA · Skill 挂载统计（2026-10-06）
 * 运行：node QA/jai-work-v1.0/tests/skill-mounts.test.js
 *
 * 覆盖 listSkills() 新增的挂载统计：
 *  · mountCount    挂载点数量（工作流 × 节点，同一工作流挂多节点算多）
 *  · workflowCount 被多少个工作流挂载
 *  · mounts        明细 [{mode, name, node}]
 * 用 db-snapshot 快照 skills + workflows 两表，结束还原，**不污染生产库**。
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const db = require(path.join(SERVER, 'db.cjs'));
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const build = require(path.join(SERVER, 'build-orchestrator.cjs'));
const { snapshot, restore } = require('./helpers/db-snapshot.cjs');

let passed = 0;
async function ok(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✅ ${name}`); }
  catch (e) { console.error(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1; }
}

(async () => {
  console.log('— Skill 挂载统计 —');

  await ok('listSkills() 每行都带 mountCount / workflowCount / mounts', () => {
    const skills = admin.listSkills().skills;
    for (const s of skills) {
      assert.equal(typeof s.mountCount, 'number', `${s.name} 缺 mountCount`);
      assert.equal(typeof s.workflowCount, 'number', `${s.name} 缺 workflowCount`);
      assert.ok(Array.isArray(s.mounts), `${s.name} 缺 mounts`);
    }
  });

  const skSnap = snapshot(db.db, 'skills');
  const wfSnap = snapshot(db.db, 'workflows');
  try {
    await ok('挂载计数正确：同一工作流挂 chat+generate 两节点 → mountCount=2 / workflowCount=1', () => {
      const groupId = (db.listUserGroups()[0] || {}).id;
      const sk = db.saveSkill({ name: 'QA挂载统计-知识包', description: 'qa', content: '# QA', enabled: true });
      assert.ok(sk && sk.ok && sk.skill && sk.skill.id, '创建 Skill 失败');
      const skillId = sk.skill.id;

      const created = admin.createMode({ name: 'QA挂载统计-工作流', audience: { scope: 'group', groupIds: [groupId] } });
      assert.ok(created.ok, created.error);

      const cfg = build.getWorkflowConfig(created.mode);
      cfg.nodeSkills = { ...(cfg.nodeSkills || {}), chat: [skillId], generate: [skillId], prd: [], fix: [] };
      db.saveWorkflow(created.mode, cfg);

      const row = admin.listSkills().skills.find((s) => s.id === skillId);
      assert.ok(row, '新建的 Skill 应出现在列表里');
      assert.equal(row.mountCount, 2, `mountCount 应为 2，实际 ${row.mountCount}`);
      assert.equal(row.workflowCount, 1, `workflowCount 应为 1，实际 ${row.workflowCount}`);
      assert.deepEqual(row.mounts.map((m) => m.node).sort(), ['chat', 'generate'], 'mounts 明细节点应含 chat/generate');
      assert.ok(row.mounts.every((m) => m.name === 'QA挂载统计-工作流'), 'mounts 应带工作流显示名');
    });

    await ok('未挂载的 Skill → mountCount=0 / mounts=[]', () => {
      const sk = db.saveSkill({ name: 'QA挂载统计-未挂载', description: 'qa', content: '# QA2', enabled: true });
      const row = admin.listSkills().skills.find((s) => s.id === sk.skill.id);
      assert.equal(row.mountCount, 0);
      assert.equal(row.workflowCount, 0);
      assert.deepEqual(row.mounts, []);
    });
  } finally {
    restore(db.db, 'workflows', wfSnap);
    restore(db.db, 'skills', skSnap);
    const left = db.db.prepare("SELECT COUNT(*) AS n FROM skills WHERE name LIKE 'QA挂载统计%'").get().n;
    if (left) { console.error(`  ❌ 清理失败：残留 ${left} 个测试 Skill`); process.exitCode = 1; }
  }

  console.log(`\n🎉 Skill 挂载统计测试 ${passed} 项全绿`);
})();
