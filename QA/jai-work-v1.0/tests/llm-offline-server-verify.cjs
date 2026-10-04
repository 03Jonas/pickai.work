#!/usr/bin/env node
/**
 * 服务端契约验证：模型连接中断时，步骤 3 / 步骤 4 必须返回明确错误，绝不下发兜底内容。
 *
 * 覆盖用户要求：
 *   · 步骤 3（确认需求摘要）：POST /api/summary/regenerate 断线 → { ok:false, errorCode }，无 summaryView
 *   · 步骤 4（查看需求书并确认）：POST /api/prd 断线 → 带 aiError（前端据此不渲染规则版骨架）
 *
 * 断线模拟：把测试用户的 BYOK 临时换成无效 Key —— caller 仍能构造（不是「无 Key」那条路），
 *          但真实调用必然失败，等价于「模型连接中断」。**用完在 finally 里原样恢复**。
 * 前置：后端 3101 在跑。
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const keyvault = require(path.join(ROOT, 'server/keyvault.cjs'));

const BASE = process.env.JAI_BASE || 'http://127.0.0.1:3101';
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const post = async (p, body, token) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

(async () => {
  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const token = auth.createToken(jonas);

  // 找一个归属 jonas、且已收敛（有 answerJson）的会话做样本
  let sessionId = null;
  for (const r of db.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 50').all()) {
    const s = db.loadSession(r.id);
    if (s && s.answerJson && s.meta && (s.meta.userId === jonas.id || s.meta.username === jonas.username)) {
      sessionId = r.id; break;
    }
  }
  if (!sessionId) { console.error('找不到可用样本会话（需要已收敛的 jonas 会话）'); process.exit(2); }
  console.log(`样本会话：${sessionId}`);

  // 备份 BYOK（api_key 为密文，原样恢复）
  const before = db.db.prepare('SELECT api_key, api_key_meta FROM users WHERE id = ?').get(jonas.id);
  const backup = { api_key: before ? before.api_key : null, api_key_meta: before ? before.api_key_meta : null };
  const setKey = (v) => db.db.prepare('UPDATE users SET api_key = ? WHERE id = ?').run(v, jonas.id);

  let restored = false;
  const restore = () => {
    if (restored) return;
    db.db.prepare('UPDATE users SET api_key = ?, api_key_meta = ? WHERE id = ?')
      .run(backup.api_key, backup.api_key_meta, jonas.id);
    restored = true;
  };

  try {
    check('前置：样本会话可用（带 answerJson）', !!sessionId);

    // ---- 断线：换成无效 Key（caller 仍可构造，但调用必失败）----
    setKey(keyvault.encrypt('sk-invalid-key-for-offline-verify'));
    console.log('  （已临时替换为无效 Key 模拟模型断线）');

    // ---- 步骤 3：重新生成 AI 摘要 ----
    const r3 = await post('/api/summary/regenerate', { sessionId }, token);
    check('步骤3 断线：HTTP 200 且 ok=false', r3.status === 200 && r3.data.ok === false, JSON.stringify(r3.data).slice(0, 160));
    check('步骤3 断线：返回明确 errorCode', !!r3.data.errorCode, JSON.stringify(r3.data).slice(0, 160));
    check('步骤3 断线：不下发任何兜底摘要', !r3.data.summaryView, JSON.stringify(r3.data).slice(0, 160));

    // ---- 步骤 4：生成需求书 ----
    const r4 = await post('/api/prd', { sessionId, edits: {} }, token);
    check('步骤4 断线：响应带 aiError 标记', !!r4.data.aiError, JSON.stringify(r4.data).slice(0, 200));
    check('步骤4 断线：aiError 带 code', !!(r4.data.aiError && r4.data.aiError.code), JSON.stringify(r4.data.aiError));
    check('步骤4 断线：aiError 带可读 message', !!(r4.data.aiError && r4.data.aiError.message), JSON.stringify(r4.data.aiError));
    check('步骤4 断线：错误码属于连接类', ['LLM_UNAVAILABLE', 'LLM_BAD_RESPONSE'].includes(r4.data.aiError && r4.data.aiError.code), String(r4.data.aiError && r4.data.aiError.code));
  } finally {
    restore();
    const after = db.db.prepare('SELECT api_key FROM users WHERE id = ?').get(jonas.id);
    const ok = (after ? after.api_key : null) === backup.api_key;
    console.log(ok ? '  ✅ 已恢复原 BYOK' : '  ❌ BYOK 恢复失败，请手工检查！');
    if (!ok) failed += 1;
  }

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
})();
