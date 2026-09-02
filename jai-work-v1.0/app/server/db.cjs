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

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'jai-work.db'));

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
`);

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

module.exports = { saveSession, loadSession, saveTask, loadTask, loadTasks, loadTasksBySession, db };
