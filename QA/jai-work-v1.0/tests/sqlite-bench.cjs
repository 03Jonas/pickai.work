/**
 * QA · SQLite 写入吞吐基准（WAL）—— 评估 jai-work 单机生产的写承载能力
 * 运行：node QA/jai-work-v1.0/tests/sqlite-bench.cjs
 * 用临时库，不触碰生产数据。
 */
const { DatabaseSync } = require('node:sqlite');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-bench-'));
const db = new DatabaseSync(path.join(dir, 'bench.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('CREATE TABLE tasks (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, updated_at TEXT)');
db.exec('CREATE INDEX idx_s ON tasks(session_id)');

const upsert = db.prepare(`INSERT INTO tasks (id, session_id, data, updated_at) VALUES (?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`);
const getOne = db.prepare('SELECT data FROM tasks WHERE id = ?');
// 模拟一条任务 JSON（含 PRD + 日志）
const payload = JSON.stringify({ prd: { desc: 'x'.repeat(2000) }, logs: Array(20).fill('[12:00:00] 阶段推进') });
const NOW = new Date().toISOString();

const N = 10000;

let t = Date.now();
for (let i = 0; i < N; i++) upsert.run('t' + i, 's' + (i % 500), payload, NOW);
let dt = Date.now() - t;
console.log(`[纯写] ${N} 条（约 ${(payload.length / 1024).toFixed(1)}KB/条）耗时 ${dt}ms → ${(N / (dt / 1000)).toFixed(0)} 写/秒`);

t = Date.now();
for (let i = 0; i < N; i++) {
  getOne.get('t' + (i % N));
  if (i % 5 === 0) upsert.run('m' + i, 's1', payload, NOW);
}
dt = Date.now() - t;
console.log(`[混合 4读:1写] ${N} 次操作耗时 ${dt}ms → ${(N / (dt / 1000)).toFixed(0)} 操作/秒`);

t = Date.now();
for (let i = 0; i < N; i++) getOne.get('t' + (i % N));
dt = Date.now() - t;
console.log(`[纯读] ${N} 次耗时 ${dt}ms → ${(N / (dt / 1000)).toFixed(0)} 读/秒`);

db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('临时库已清理');
