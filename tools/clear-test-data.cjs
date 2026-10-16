#!/usr/bin/env node
/**
 * 清空测试数据（物理删除）—— pickai.work 运维脚本
 *
 * 清空范围（默认全清，可 --tasks/--users/--invites 单独指定）：
 *   1. 任务       tasks 表全删 + **项目产物目录**（os.tmpdir()/jai-gen/*）物理删除
 *   2. 用户       users 表删全部普通用户（admin 默认保留，否则谁都登不进去；--include-admin 可连 admin 删）
 *                 + 其**头像/背景图**（uploads/avatar-*、uploads/userbg-*）物理删除，DB 字段置空
 *   3. 邀请码     invite_codes 表全删
 * 附带：清任务时一并清用户端会话（sessions）——会话是任务的影子，留着是脏数据
 *
 * 不动的：品牌资源（uploads/brand-*，中台 Logo 与背景）、工作流 / Skill / 知识库 / 敏感词等配置表
 *        （--with-brand-uploads 可强制连品牌图片一起清，一般不需要）
 *
 * 安全护栏（破坏性操作）：
 *   · 执行前自动备份 data/jai-work.db（WAL 落盘后完整快照）→ data/jai-work.db.bak-clear-<时间戳>
 *   · 交互式二次确认（输入 yes 才继续）；--yes 跳过
 *   · --dry-run 只预览，不动任何数据
 *   · DB 删除在单个事务内完成，任一步失败整体回滚
 *
 * ⚠️ 执行后必须重启 server（3101）：运行中的进程内存里还持有任务/会话缓存。
 *
 * 用法：
 *   node tools/clear-test-data.cjs --dry-run            # 先看会删什么（建议先跑这个）
 *   node tools/clear-test-data.cjs                      # 交互确认后清空全部
 *   node tools/clear-test-data.cjs --tasks --users      # 只清任务和用户
 *   node tools/clear-test-data.cjs --yes                # 不询问直接执行
 *   node tools/clear-test-data.cjs --include-admin      # 连 admin 一起删（之后无法登录中台）
 *   node tools/clear-test-data.cjs --with-brand-uploads # 连品牌图片一起清（谨慎）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

(async () => {
  const ROOT = path.resolve(__dirname, '..');
  const DB = path.join(ROOT, 'server', 'data', 'jai-work.db');
  const UPLOADS = path.join(ROOT, 'server', 'data', 'uploads');
  const GEN_DIR = path.join(os.tmpdir(), 'jai-gen');

  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  const DRY = has('--dry-run');
  const YES = has('--yes');
  const WITH_ADMIN = has('--include-admin');
  const WITH_BRAND = has('--with-brand-uploads');
  const explicitCat = ['--tasks', '--users', '--invites'].some(has);
  const only = (f) => !explicitCat || has(f);
  const DO_TASKS = only('--tasks');
  const DO_USERS = only('--users');
  const DO_INVITES = only('--invites');

  if (!fs.existsSync(DB)) {
    console.error('✗ 找不到数据库：' + DB);
    process.exit(1);
  }

  const db = new DatabaseSync(DB);
  db.exec('PRAGMA busy_timeout = 5000');
  const count = (table, where = '') => db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get().n;

  // uploads 里要删的用户图片（avatar- / userbg-；brand- 是中台品牌资源，默认保留）
  const uploadFiles = fs.existsSync(UPLOADS) ? fs.readdirSync(UPLOADS) : [];
  const userUploads = DO_USERS
    ? uploadFiles.filter((f) => /^(avatar|userbg)-/i.test(f) || (WITH_BRAND && /^brand-/i.test(f)))
    : [];
  const brandKept = uploadFiles.length - userUploads.length;

  const plan = {
    tasks: DO_TASKS ? count('tasks') : 0,
    users: DO_USERS ? count('users', WITH_ADMIN ? '' : "WHERE role != 'admin'") : 0,
    invites: DO_INVITES ? count('invite_codes') : 0,
    sessions: DO_TASKS ? count('sessions') : 0,
    genDirs: DO_TASKS && fs.existsSync(GEN_DIR) ? fs.readdirSync(GEN_DIR).length : 0,
    userUploads: userUploads.length,
    brandKept,
  };
  const keptAdmins = DO_USERS && !WITH_ADMIN
    ? db.prepare("SELECT username FROM users WHERE role = 'admin'").all().map((r) => r.username)
    : [];

  console.log('\n=== 将要物理删除的数据 ===');
  console.log(`  任务         ${plan.tasks} 条`);
  console.log(`  项目产物目录 ${plan.genDirs} 个（${GEN_DIR}）`);
  console.log(`  用户         ${plan.users} 个${keptAdmins.length ? `（保留 admin：${keptAdmins.join('、')}）` : ' ⚠️ 含 admin，清空后无法登录中台'}`);
  console.log(`  用户图片     ${plan.userUploads} 个（头像/背景${WITH_BRAND ? ' + 品牌图片' : ''}）`);
  console.log(`  邀请码       ${plan.invites} 条`);
  console.log(`  用户会话     ${plan.sessions} 条`);
  console.log(`  保留         品牌图片 ${plan.brandKept} 个、工作流/Skill/知识库等配置表不动`);

  if (DRY) {
    console.log('\n--dry-run：仅预览，未做任何改动。');
    process.exit(0);
  }

  // ---- 交互确认 ----
  if (!YES) {
    if (!process.stdin.isTTY) {
      console.error('\n✗ 非交互环境请显式加 --yes（或先 --dry-run 预览）。');
      process.exit(1);
    }
    process.stdout.write('\n⚠️  以上数据将被【物理删除】，不可撤销。确认继续？(输入 yes 继续) ');
    const answer = await new Promise((resolve) => {
      process.stdin.setEncoding('utf8');
      process.stdin.once('data', (d) => resolve(String(d).trim()));
      process.stdin.resume();
    });
    process.stdin.pause();
    if (answer !== 'yes') {
      console.log('已取消，未做任何改动。');
      process.exit(0);
    }
  }

  // ---- 1) 备份（WAL 先落盘，保证是完整快照） ----
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backup = DB + '.bak-clear-' + stamp;
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* 无 WAL 时忽略 */ }
  fs.copyFileSync(DB, backup);
  console.log('\n✓ 已备份数据库 → ' + backup);

  // ---- 2) DB 删除（单事务） ----
  const done = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (DO_TASKS) {
      done.push('任务 ' + db.prepare('DELETE FROM tasks').run().changes + ' 条');
      done.push('会话 ' + db.prepare('DELETE FROM sessions').run().changes + ' 条');
    }
    if (DO_USERS) {
      // 图片删掉后，DB 里指向它们的字段一并置空（保留 admin 的其他字段）
      db.prepare("UPDATE users SET avatar = NULL, background = NULL WHERE avatar IS NOT NULL OR background IS NOT NULL").run();
      const sql = WITH_ADMIN ? 'DELETE FROM users' : "DELETE FROM users WHERE role != 'admin'";
      done.push('用户 ' + db.prepare(sql).run().changes + ' 个');
    }
    if (DO_INVITES) {
      done.push('邀请码 ' + db.prepare('DELETE FROM invite_codes').run().changes + ' 条');
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('\n✗ 删除失败，已回滚：' + e.message);
    console.error('  数据库未变更；备份仍在 ' + backup);
    process.exit(1);
  }

  // ---- 3) 文件物理删除（DB 之外） ----
  let removedFiles = 0;
  for (const f of userUploads) {
    fs.rmSync(path.join(UPLOADS, f), { force: true });
    removedFiles += 1;
  }
  let removedDirs = 0;
  if (DO_TASKS && fs.existsSync(GEN_DIR)) {
    for (const name of fs.readdirSync(GEN_DIR)) {
      fs.rmSync(path.join(GEN_DIR, name), { recursive: true, force: true });
      removedDirs += 1;
    }
  }

  console.log('✓ 已删除：' + done.join('，'));
  console.log('✓ 已删除文件：用户图片 ' + removedFiles + ' 个、项目产物目录 ' + removedDirs + ' 个');

  // ---- 4) 复核 ----
  console.log('✓ 复核：任务 ' + count('tasks') + ' 条、用户 ' + count('users') + ' 个、邀请码 ' + count('invite_codes') + ' 条');

  if (count('users') === 0) {
    console.log('\n⚠️  用户已清空（含 admin）：现在无法登录中台。恢复方式：用备份文件替换 ' + DB);
  } else {
    console.log('\n⚠️  请重启 server（3101）：运行中的进程内存里还持有旧任务/会话缓存，重启后才会彻底清空。');
  }
  console.log('   备份文件：' + backup + '\n');
  db.close();
})().catch((e) => {
  console.error('✗ 脚本异常：' + e.message);
  process.exit(1);
});
