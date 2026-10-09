#!/usr/bin/env node
/**
 * 一次性回归验证：项目置顶 + 容量占用（按版本）+ 删除单个版本（2026-10-08）
 * 运行：node QA/jai-work-v1.0/tests/project-pin-storage-verify.cjs
 *
 * 覆盖：
 *   1) gc.taskUsageByOwner：同 projectId 多版本**共享同一 workdir** → 只计一次（不重复计数）
 *   2) userUsageBytes = 各版本占用之和（与头像菜单「空间使用」自洽）
 *   3) GET /api/my/tasks 下发 sizeBytes + pinnedProjects
 *   4) POST /api/my/projects/pin 置顶 / 取消（幂等、按用户隔离）
 *   5) DELETE /api/my/tasks/:taskId 删单个版本；删到项目最后一个版本时置顶残留被清理
 *
 * 手法：**临时端口起一份新代码实例**（默认 3199，与常驻 3101 隔离），
 *      直接写 DB 造「同 projectId 的两个版本」+ 临时 workdir，用真实 HTTP 断言。
 *      临时服务与测试同一命令生命周期，结束即 kill。
 * 收尾：删本次造的 task 行与临时目录、还原 kv 置顶项，不污染数据。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const gc = require(path.join(ROOT, 'server/gc.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3199);
const API = `http://127.0.0.1:${PORT}/api`;
const TAG = 't_pintest_';
const PROJ = '置顶容量验证项目';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

let proc = null;
let tmpDir = null;
let zipPath = null;
let user = null;
let kvBefore = null;
let kvKey = null;

function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM tasks WHERE id LIKE ?').run(TAG + '%'); } catch { /* 忽略 */ }
  try {
    if (kvKey) {
      if (kvBefore === null) db.db.prepare('DELETE FROM kv WHERE k = ?').run(kvKey);
      else db.kvSet(kvKey, kvBefore);
    }
  } catch { /* 忽略 */ }
  try { if (zipPath && fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch { /* 忽略 */ }
  try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

(async () => {
  // ---- 造临时 workdir（两个版本共享同一目录）+ 交付 zip ----
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-pintest-'));
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'src', 'a.txt'), 'x'.repeat(1000)); // workdir = 1000B
  zipPath = path.join(os.tmpdir(), `jai-pintest-${Date.now()}.zip`);
  fs.writeFileSync(zipPath, 'y'.repeat(500)); // zip = 500B

  user = db.findUserByUsername('Jonas') || db.findUserByUsername('admin');
  if (!user) { console.error('未找到测试用户'); cleanup(); process.exit(2); }
  kvKey = `pinned_projects:${user.id}`;
  kvBefore = db.kvGet(kvKey);

  const t1 = TAG + 'v1'; const t2 = TAG + 'v2';
  const mk = (id, at, pkg) => ({
    taskId: id, sessionId: null, userId: user.id, sessionUsername: user.username,
    projectName: PROJ, projectId: 'p_pintest_shared', version: id.slice(-2),
    status: 'DELIVERED', flow: 'full', mode: 'site',
    startedAt: at, createdAt: at, packagePath: pkg,
    c3Result: { workdir: tmpDir }, // 两个版本指向**同一** workdir
  });
  db.saveTask(mk(t1, '2026-10-08T10:00:00.000Z', zipPath)); // 旧版本：有交付 zip
  db.saveTask(mk(t2, '2026-10-08T11:00:00.000Z', null));    // 新版本：无 zip（workdir 归它）

  // ---- 1) 单元：workdir 去重 ----
  const sizes = gc.taskUsageByOwner(user.id, user.username, { maxAgeMs: 0 });
  check('去重：旧版本只计交付 zip（500B）', sizes.get(t1) === 500, `实际 ${sizes.get(t1)}`);
  check('去重：新版本计 workdir（1000B）', sizes.get(t2) === 1000, `实际 ${sizes.get(t2)}`);
  const total = gc.userUsageBytes(user.id, user.username);
  check('userUsageBytes = 各版本之和（1500B，workdir 不重复计）', total === 1500, `实际 ${total}`);

  // ---- 2) 起临时服务（新代码）----
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    // TTL 调大：避免临时实例启动时的一次 GC 误清真实产物
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_DEMO_DELAY: '0', JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { cleanup(); console.log(`\n置顶/容量验证：${passed} 通过 / ${failed} 失败`); process.exit(1); }

  const token = auth.createToken(user);
  const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const getTasks = async () => (await (await fetch(`${API}/my/tasks`, { headers: H })).json());
  const pin = async (pinned) => (await (await fetch(`${API}/my/projects/pin`, {
    method: 'POST', headers: H, body: JSON.stringify({ name: PROJ, pinned }),
  })).json());

  // ---- 3) sizeBytes / pinnedProjects 下发 ----
  let d = await getTasks();
  const row1 = (d.tasks || []).find((x) => x.taskId === t1);
  const row2 = (d.tasks || []).find((x) => x.taskId === t2);
  check('my/tasks 下发 sizeBytes（旧版本 500）', !!row1 && row1.sizeBytes === 500, `实际 ${row1 && row1.sizeBytes}`);
  check('my/tasks 下发 sizeBytes（新版本 1000）', !!row2 && row2.sizeBytes === 1000, `实际 ${row2 && row2.sizeBytes}`);
  check('my/tasks 下发 pinnedProjects 字段', Array.isArray(d.pinnedProjects));

  // ---- 4) 置顶 ----
  let r = await pin(true);
  check('置顶成功且返回列表含项目', !!r.ok && (r.pinnedProjects || []).includes(PROJ));
  d = await getTasks();
  check('置顶持久化：my/tasks 的 pinnedProjects 含项目', (d.pinnedProjects || []).includes(PROJ));
  r = await pin(false);
  check('取消置顶成功', !!r.ok && !(r.pinnedProjects || []).includes(PROJ));
  r = await pin(false);
  check('取消置顶幂等（重复取消不报错）', !!r.ok);
  r = await pin(true);
  check('重新置顶成功（用于后续删除清理断言）', !!r.ok && (r.pinnedProjects || []).includes(PROJ));

  // ---- 5) 删除单个版本 ----
  let del = await fetch(`${API}/my/tasks/${t1}`, { method: 'DELETE', headers: H });
  check('删除单个版本返回 200', del.status === 200, `状态 ${del.status}`);
  d = await getTasks();
  check('删除后该版本不在列表', !(d.tasks || []).some((x) => x.taskId === t1));
  check('删除后同项目另一版本仍在', (d.tasks || []).some((x) => x.taskId === t2));
  check('删单版本后置顶保留（项目仍存在）', (d.pinnedProjects || []).includes(PROJ));

  del = await fetch(`${API}/my/tasks/${t2}`, { method: 'DELETE', headers: H });
  check('删除最后一个版本返回 200', del.status === 200, `状态 ${del.status}`);
  d = await getTasks();
  check('项目整体消失', !(d.tasks || []).some((x) => x.projectName === PROJ));
  check('删到最后一个版本 → 置顶残留被清理', !(d.pinnedProjects || []).includes(PROJ));

  cleanup();
  console.log(`\n置顶/容量/删单版本验证：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('验证异常：', e);
  cleanup();
  process.exit(1);
});
