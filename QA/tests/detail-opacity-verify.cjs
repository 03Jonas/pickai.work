/**
 * pickai.work · 首页右栏（版本详情）底色不透明度 · 回归
 * 运行：node QA/tests/detail-opacity-verify.cjs
 *
 * 背景（2026-10-26）：用户要求首页第三块（右栏「版本详情 / 新建表单」）也能调透明度，
 * 口径与左栏 barOpacity / 中栏 versOpacity 完全一致（0-100，空 = 100 不透明）。
 *
 * 覆盖：
 *  1. 迁移：users 表存在 detail_opacity 列（建表 + ALTER 幂等）
 *  2. db 往返：saveUser(detail_opacity) → findUserById → publicUser.detailOpacity
 *  3. 清空：detail_opacity = null → publicUser.detailOpacity 为 null（前端回落 1 = 不透明）
 *  4. 隔离：本脚本用 JAI_DATA_DIR 指向临时目录，绝不碰真实 server/data/jai-work.db
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-detail-opacity-'));
process.env.JAI_DATA_DIR = TMP; // ⚠️ 必须在 require db.cjs 之前设，否则会写到真实库

const SRV = path.join(__dirname, '../../server');
const db = require(path.join(SRV, 'db.cjs'));

console.log('— 右栏底色不透明度回归 —');

// 1. 列存在（db.cjs 不导出原始连接 → 用 node:sqlite 打开同一临时库文件看表结构）
const userCols = (() => {
  // 通过公共读接口反查：表结构用 node:sqlite 直接看同一库文件
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(path.join(TMP, 'jai-work.db'));
  const names = raw.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  raw.close();
  return names;
})();
assert.ok(userCols.includes('detail_opacity'), 'users 表缺少 detail_opacity 列');
assert.ok(userCols.includes('bar_opacity') && userCols.includes('vers_opacity'), '对照列缺失（前两栏字段应已存在）');
console.log('✓ users.detail_opacity 列已存在');

// 2. 往返
const id = `qa_detail_${Date.now().toString(36)}`;
db.saveUser({
  id, username: id, password_hash: 'x', role: 'user', status: 'active',
  created_at: new Date().toISOString(),
  bar_opacity: '100', vers_opacity: '80', detail_opacity: '40',
});
const pu = db.publicUser(db.findUserById(id));
assert.strictEqual(pu.detailOpacity, '40', 'detailOpacity 未按写入值返回');
assert.strictEqual(pu.versOpacity, '80', 'versOpacity 被顺带写错（对照）');
console.log('✓ detailOpacity 写入 → 读取一致（40）');

// 3. 清空回默认
db.saveUser({ ...db.findUserById(id), detail_opacity: null });
const pu2 = db.publicUser(db.findUserById(id));
assert.strictEqual(pu2.detailOpacity, null, 'detailOpacity 清空后应为 null');
console.log('✓ detailOpacity 清空后为 null（前端回落 100% 不透明）');

// 清理测试用户 + 临时库（db.cjs 的连接仍持有库句柄 → Windows 上删不掉，属正常；临时目录交给系统清理）
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* EBUSY：库文件被连接占用，忽略 */ }
console.log('✅ 全部通过');
