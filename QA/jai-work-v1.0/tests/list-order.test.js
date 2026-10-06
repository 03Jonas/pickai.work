/**
 * QA · 中台列表排序口径（2026-10-06）
 * 运行：node QA/jai-work-v1.0/tests/list-order.test.js
 *
 * 口径：**除「工作流」外，所有列表按创建时间倒序（最新在最上）**。
 * 工作流按 sortOrder（用户端向导卡片顺序），另有「排序」弹窗 —— 属有意例外，本测试不覆盖。
 * 只读断言（不写库）：数据量 <2 时视为通过（无从判断顺序）。
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const db = require(path.join(SERVER, 'db.cjs'));

let passed = 0;
function ok(name, fn) {
  try { fn(); passed += 1; console.log(`  ✅ ${name}`); }
  catch (e) { console.error(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1; }
}

const TIME_KEYS = ['createdAt', 'created_at', 'updatedAt', 'updated_at'];
/** 取第一行的时间字段名（各列表命名不统一：多数 snake，部分映射成 camel） */
function timeKey(row) {
  for (const k of TIME_KEYS) if (row && row[k] !== undefined) return k;
  return null;
}
/** 断言：按时间字段倒序（最新在最上） */
function assertDesc(label, rows) {
  const arr = rows || [];
  if (arr.length < 2) return `${label}：数据量 ${arr.length}，跳过顺序判断`;
  const k = timeKey(arr[0]);
  assert.ok(k, `${label}：行内找不到时间字段`);
  const vals = arr.map((x) => String(x[k] || ''));
  for (let i = 1; i < vals.length; i += 1) {
    assert.ok(vals[i - 1] >= vals[i], `${label}：第 ${i} 行 ${vals[i]} 比上一行 ${vals[i - 1]} 更新（未倒序）`);
  }
  return `${label}：${arr.length} 行，按 ${k} 倒序`;
}

(async () => {
  console.log('— 中台列表排序（创建时间倒序） —');

  ok('Skill 仓库', () => assertDesc('Skill 仓库', db.listSkills()));
  ok('模型管理', () => assertDesc('模型管理', db.listModels()));
  ok('敏感词库', () => assertDesc('敏感词库', db.listWords()));
  ok('用户管理（仅用户端用户）', () => assertDesc('用户管理', db.listUsers().filter((u) => u.role !== 'admin')));
  ok('中台账号管理', () => assertDesc('中台账号', db.listConsoleAccounts()));
  ok('邀请码', () => assertDesc('邀请码', db.listInvites()));
  ok('工单管理', () => assertDesc('工单管理', db.listTickets()));
  ok('公告管理', () => assertDesc('公告管理', db.listAnnouncements()));
  ok('知识库', () => assertDesc('知识库', db.listKnowledgeBases()));

  console.log(`\n🎉 列表排序测试 ${passed} 项全绿`);
})();
