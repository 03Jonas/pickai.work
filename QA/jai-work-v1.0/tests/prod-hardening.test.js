/**
 * QA · 生产加固验证（2026-09-30）
 * 覆盖：BYOK Key 加密落库（users.api_key）/ 速率限制 / SQLite WAL + busy_timeout
 * 运行：node QA/jai-work-v1.0/tests/prod-hardening.test.js
 */
const assert = require('node:assert');
const path = require('node:path');

const S = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const keyvault = require(path.join(S, 'keyvault.cjs'));
const rl = require(path.join(S, 'rate-limit.cjs'));
const db = require(path.join(S, 'db.cjs'));

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass++; }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); fail++; }
}

console.log('== keyvault 加解密 ==');
t('密文带 enc:v1: 前缀', () => {
  const c = keyvault.encrypt('sk-test-1234567890');
  assert.ok(c.startsWith('enc:v1:'), c);
});
t('往返解密一致', () => {
  const plain = 'sk-abcdef0123456789';
  assert.strictEqual(keyvault.decrypt(keyvault.encrypt(plain)), plain);
});
t('两次加密结果不同（随机 IV）', () => {
  assert.notStrictEqual(keyvault.encrypt('same'), keyvault.encrypt('same'));
});
t('存量明文读取兼容（不破坏旧数据）', () => {
  assert.strictEqual(keyvault.decrypt('sk-plain-old'), 'sk-plain-old');
});
t('空值处理', () => {
  assert.strictEqual(keyvault.encrypt(''), '');
  assert.strictEqual(keyvault.decrypt(''), '');
  assert.strictEqual(keyvault.encrypt(null), null);
});

console.log('== rate-limit ==');
t('窗口内允许 limit 次', () => {
  let r;
  for (let i = 0; i < 3; i++) r = rl.check('qa:rl1', 3, 60_000);
  assert.ok(r.ok);
});
t('超限拒绝并给 retryAfterMs', () => {
  for (let i = 0; i < 3; i++) rl.check('qa:rl2', 3, 60_000);
  const r = rl.check('qa:rl2', 3, 60_000);
  assert.strictEqual(r.ok, false);
  assert.ok(r.retryAfterMs > 0);
});
// 安全 P0 · H-1：XFF 客户端可伪造，默认不再采信；仅在显式信任反代时取最后一段
t('clientIp 默认忽略 XFF（用 socket 地址）', () => {
  const ip = rl.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '10.0.0.9' } });
  assert.strictEqual(ip, '10.0.0.9');
});
t('clientIp 信任代理时取 XFF 最后一段', () => {
  process.env.JAI_TRUST_PROXY = '1';
  try {
    const ip = rl.clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '10.0.0.9' } });
    assert.strictEqual(ip, '5.6.7.8');
  } finally {
    delete process.env.JAI_TRUST_PROXY;
  }
});

console.log('== db 并发 pragma ==');
t('journal_mode = wal', () => {
  const r = db.db.prepare('PRAGMA journal_mode').get();
  assert.strictEqual(String(r.journal_mode).toLowerCase(), 'wal');
});
t('busy_timeout >= 5000', () => {
  const r = db.db.prepare('PRAGMA busy_timeout').get();
  assert.ok(Number(r.timeout) >= 5000, JSON.stringify(r));
});

console.log('== db BYOK 加密透明 ==');
const uid = 'u_qa_hardening_' + Date.now();
t('落库为密文 / 读出为明文', () => {
  db.saveUser({ id: uid, username: uid, password_hash: 'x', role: 'user', status: 'active', api_key: 'sk-secret-qa-123', created_at: new Date().toISOString() });
  const raw = db.db.prepare('SELECT api_key FROM users WHERE id = ?').get(uid);
  assert.ok(String(raw.api_key).startsWith('enc:v1:'), '库内应为密文: ' + raw.api_key);
  assert.strictEqual(db.findUserById(uid).api_key, 'sk-secret-qa-123', '读出应为明文');
});
t('对外掩码不泄露明文', () => {
  const pub = db.publicUser(db.findUserById(uid));
  assert.ok(!String(pub.apiKeyMasked).includes('secret-qa'), pub.apiKeyMasked);
});
db.db.prepare('DELETE FROM users WHERE id = ?').run(uid);

console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
