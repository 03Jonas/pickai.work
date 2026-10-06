/**
 * QA · 工作流「创建时间」（created_at，2026-10-06）
 * 运行：node QA/jai-work-v1.0/tests/workflow-created-at.test.js
 *
 * 覆盖：
 *  1. workflows 表存在 created_at 列（老库迁移已加）
 *  2. listWorkflows() 返回 createdAt
 *  3. listModes() 每行带 createdAt
 *  4. 语义：首次保存写入 created_at；再次保存 **created_at 不变**、updated_at 更新
 * 写库用例用 db-snapshot 快照还原，**不污染生产库**。
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const db = require(path.join(SERVER, 'db.cjs'));
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const { snapshot, restore } = require('./helpers/db-snapshot.cjs');

let passed = 0;
async function ok(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✅ ${name}`); }
  catch (e) { console.error(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1; }
}

const PROBE = '__qa_created_at_probe__';

(async () => {
  console.log('— 工作流创建时间 —');

  await ok('workflows 表含 created_at 列', () => {
    const cols = db.db.prepare('PRAGMA table_info(workflows)').all().map((c) => c.name);
    assert.ok(cols.includes('created_at'), `列缺失，现有：${cols.join(', ')}`);
  });

  await ok('listWorkflows() 返回 createdAt', () => {
    const rows = db.listWorkflows();
    assert.ok(rows.length > 0, '库里应至少有一个工作流');
    for (const r of rows) assert.ok('createdAt' in r, `${r.type} 缺 createdAt 字段`);
  });

  await ok('listModes() 每行带 createdAt', () => {
    const modes = admin.listModes().modes;
    assert.ok(modes.length > 0);
    for (const m of modes) assert.ok('createdAt' in m, `${m.mode} 缺 createdAt`);
  });

  const snap = snapshot(db.db, 'workflows');
  try {
    await ok('语义：首次写入 created_at；再次保存不改 created_at、只更新 updated_at', () => {
      db.saveWorkflow(PROBE, { meta: { name: 'probe' } });
      const a = db.db.prepare('SELECT created_at, updated_at FROM workflows WHERE type = ?').get(PROBE);
      assert.ok(a.created_at, '首次保存应写入 created_at');

      const wait = (ms) => { const t = Date.now(); while (Date.now() - t < ms); };
      wait(1100); // 拉开 1s，确保 updated_at 可观测地变化
      db.saveWorkflow(PROBE, { meta: { name: 'probe-2' } });
      const b = db.db.prepare('SELECT created_at, updated_at FROM workflows WHERE type = ?').get(PROBE);

      assert.equal(b.created_at, a.created_at, 'created_at 不应被后续保存覆盖');
      assert.notEqual(b.updated_at, a.updated_at, 'updated_at 应随保存更新');
    });
  } finally {
    restore(db.db, 'workflows', snap);
    const left = db.db.prepare('SELECT COUNT(*) AS n FROM workflows WHERE type = ?').get(PROBE).n;
    if (left) { console.error(`  ❌ 清理失败：探针行残留 ${left}`); process.exitCode = 1; }
  }

  console.log(`\n🎉 工作流创建时间测试 ${passed} 项全绿`);
})();
