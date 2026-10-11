#!/usr/bin/env node
/**
 * 回归验证：「工作流指令化 → AI 断线重试设置」**默认 5**（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/ai-retry-default-verify.cjs
 *
 * 背景（修复的 bug）：`db.kvGet()` 对**不存在的 key 返回 null**，而 `Number(null) === 0`，
 *   原实现 `const n = Number(db.kvGet(KEY))` 会把「从未设置」误判成「用户设为 0（不重试）」
 *   → **默认 5 永不生效**（本地库恰好存着 "5" 才掩盖了它）。修复后必须先显式判空。
 *
 * 覆盖：
 *   · ★ 从未设置 → 默认 5（核心）
 *   · 空串 / 非数字 / 负数 → 默认 5（非法值一律回退，不静默变 0）
 *   · 显式 0 → 0（合法语义：不重试，不能被当成「未设置」）
 *   · 正常值 3 → 3；超上限 20 → 截断 10；小数 2.9 → 取整 2
 *   · setRetryMax：-1 / 11 → 400；4 / 0 → ok 且回读一致
 *   · 只动 kv 表 `ai_test_retry_max` 一个键，测试前后快照还原
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const ai = require(path.join(ROOT, 'server/ai-test.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const KEY = 'ai_test_retry_max';
const WHERE = 'k = ?';

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 写/清该 kv 键（null = 删除，模拟「从未设置」） */
const setKv = (v) => {
  if (v === null) db.db.prepare('DELETE FROM kv WHERE k = ?').run(KEY);
  else db.db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(KEY, String(v));
};

console.log('AI 断线重试设置 · 默认值回归');
const before = snap.snapshot(db.db, 'kv', WHERE, [KEY]);

try {
  // ---- ★ 核心：从未设置 → 默认 5（修复前这里会得到 0）----
  setKv(null);
  check('★ 从未设置 → 默认 5', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);

  // ---- 非法值一律回退默认 5（不得静默变成 0）----
  setKv('');
  check('空串 → 默认 5', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);
  setKv('   ');
  check('纯空白 → 默认 5', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);
  setKv('abc');
  check('非数字 → 默认 5', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);
  setKv('-1');
  check('负数 → 默认 5', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);

  // ---- 显式 0 是合法值：不重试（关键区分点）----
  setKv('0');
  check('显式 0 → 0（不重试，区别于「未设置」）', ai.getRetryMax() === 0, `实得 ${ai.getRetryMax()}`);

  // ---- 正常值与边界 ----
  setKv('3');
  check('设为 3 → 3', ai.getRetryMax() === 3, `实得 ${ai.getRetryMax()}`);
  setKv('20');
  check('设为 20 → 截断为上限 10', ai.getRetryMax() === 10, `实得 ${ai.getRetryMax()}`);
  setKv('10');
  check('设为 10 → 10（上限本身合法）', ai.getRetryMax() === 10, `实得 ${ai.getRetryMax()}`);
  setKv('2.9');
  check('设为 2.9 → 取整 2', ai.getRetryMax() === 2, `实得 ${ai.getRetryMax()}`);

  // ---- setRetryMax 入参校验 ----
  const rNeg = ai.setRetryMax(-1);
  check('setRetryMax(-1) → 400 拒绝', rNeg.ok === false && rNeg.status === 400, JSON.stringify(rNeg));
  const rBig = ai.setRetryMax(11);
  check('setRetryMax(11) → 400 拒绝（超上限）', rBig.ok === false && rBig.status === 400, JSON.stringify(rBig));
  const rNan = ai.setRetryMax('abc');
  check('setRetryMax("abc") → 400 拒绝', rNan.ok === false && rNan.status === 400, JSON.stringify(rNan));
  const rOk = ai.setRetryMax(4);
  check('setRetryMax(4) → ok 且回读 4', rOk.ok === true && rOk.retryMax === 4, JSON.stringify(rOk));
  const rZero = ai.setRetryMax(0);
  check('setRetryMax(0) → ok 且回读 0（0 合法）', rZero.ok === true && rZero.retryMax === 0, JSON.stringify(rZero));

  // ---- 保存后立即回读一致 ----
  ai.setRetryMax(5);
  check('保存 5 后 getRetryMax() = 5（写读闭环）', ai.getRetryMax() === 5, `实得 ${ai.getRetryMax()}`);
} finally {
  snap.restore(db.db, 'kv', before, WHERE, [KEY]);
}

// ---- 还原校验：测试不得留下痕迹 ----
const after = snap.snapshot(db.db, 'kv', WHERE, [KEY]);
const same = JSON.stringify(after) === JSON.stringify(before);
check('测试后 kv 已快照还原（零残留）', same, `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);

console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}`);
process.exit(fail ? 1 : 0);
