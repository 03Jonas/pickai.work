#!/usr/bin/env node
/**
 * 一次性回归验证：模型「单活跃」不变式（2026-10-09）
 * 运行：node QA/jai-work-v1.0/tests/model-single-active-verify.cjs
 *
 * 规则：model_configs 同一时间只允许一个 status='active'（平台兜底唯一）——
 *      启用一个自动停用其余；defaultModel() 取唯一 active（不再看 is_default）。
 * 手法：直调 db / admin-b 层；测试前**快照现有模型状态**，测试后按快照 SQL 还原（绕过业务互斥）。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const adminB = require(path.join(ROOT, 'server/admin-b.cjs'));

const T1 = 'm_singleact_1';
const T2 = 'm_singleact_2';
const T3 = 'm_singleact_3';
let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// 快照真实模型状态（测试期间会被临时改动，结束后按快照还原）
const snapshot = db.listModels().map((m) => ({ id: m.id, status: m.status }));
const actives = () => db.listModels().filter((m) => m.status === 'active').map((m) => m.id);
function restore() {
  for (const id of [T1, T2, T3]) { try { db.db.prepare('DELETE FROM model_configs WHERE id = ?').run(id); } catch { /* 忽略 */ } }
  for (const s of snapshot) { try { db.db.prepare('UPDATE model_configs SET status = ? WHERE id = ?').run(s.status, s.id); } catch { /* 忽略 */ } }
}

(async () => {
  // 1) 新增 active 模型 → 成为唯一 active
  db.saveModel({ id: T1, provider: 'deepseek', model: 'test-a', api_key: 'sk-test-a', status: 'active' });
  const a1 = actives();
  check('新增 active 模型后仅它一个 active', a1.length === 1 && a1[0] === T1, a1.join(','));

  // 2) 新增 disabled 模型 → 不影响当前 active
  db.saveModel({ id: T2, provider: 'openai', model: 'test-b', api_key: 'sk-test-b', status: 'disabled' });
  const a2 = actives();
  check('新增 disabled 模型不影响 active', a2.length === 1 && a2[0] === T1, a2.join(','));

  // 3) 启用 T2 → T1 自动停用（核心：新的启动，旧的禁用）
  db.saveModel({ ...db.findModel(T2), status: 'active' });
  const a3 = actives();
  check('启用新的 → 旧的自动停用', a3.length === 1 && a3[0] === T2, a3.join(','));
  check('旧模型确实变 disabled', db.findModel(T1)?.status === 'disabled', db.findModel(T1)?.status);

  // 4) defaultModel() = 唯一 active
  check('defaultModel() 取唯一 active', db.defaultModel()?.id === T2, db.defaultModel()?.id);

  // 4b) 启用的模型置顶（列表第一位）
  check('启用的模型排在列表第一位', db.listModels()[0]?.id === T2, db.listModels()[0]?.id);

  // 5) 编辑不传 status → 保留原状态（原实现缺省 active，会把已停用的模型误启用）
  const s1 = adminB.saveModel({ ...db.findModel(T2), id: T2, model: 'test-b2', status: undefined, api_key: '' });
  check('编辑（不传 status）保留 active', !!s1.ok && db.findModel(T2)?.status === 'active', db.findModel(T2)?.status);
  db.saveModel({ id: T3, provider: 'openai', model: 'test-c', api_key: 'sk-test-c', status: 'disabled' });
  const s2 = adminB.saveModel({ ...db.findModel(T3), id: T3, model: 'test-c2', status: undefined, api_key: '' });
  check('编辑已停用模型 → 保持停用', !!s2.ok && db.findModel(T3)?.status === 'disabled', db.findModel(T3)?.status);

  restore();
  const left = [T1, T2, T3].filter((id) => !!db.findModel(id)).length;
  check('测试模型已清理', left === 0, String(left));
  check('真实模型状态已还原', snapshot.every((s) => db.findModel(s.id)?.status === s.status));

  console.log(`\n单活跃模型验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); restore(); process.exit(1); });
