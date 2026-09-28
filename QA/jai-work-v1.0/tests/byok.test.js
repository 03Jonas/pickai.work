/**
 * JAI-work · BYOK（新注册用户强制绑定 API Key）冒烟测试
 * 运行：node QA/jai-work-v1.0/tests/byok.test.js（模块级独立可跑，会真实落库 db）
 *
 * 覆盖：
 *  1. 存量库迁移：老结构用户行 byokRequired=false（「仅新注册用户生效」的核心保障）
 *  2. registerUser：缺码/错码/重名失败；成功注册 byokRequired=true
 *  3. verifyKey：本地假 provider 三态（200 通过 / 401 明确报错 / 地址不通网络错）
 *  4. HTTP 全流程（server.listen(0) 随机端口）：
 *     注册 → me 门禁态 → 坏 Key 验证失败（明确提示）→ 好 Key 验证通过 → me 已验证
 *  5. admin 代开账号（不打标）不受门禁影响
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const db = require(path.join(__dirname, '../../../jai-work-v1.0/server/db.cjs'));
const auth = require(path.join(__dirname, '../../../jai-work-v1.0/server/auth.cjs'));
const byok = require(path.join(__dirname, '../../../jai-work-v1.0/server/byok.cjs'));
const { server } = require(path.join(__dirname, '../../../jai-work-v1.0/server/index.cjs'));

const TS = Date.now().toString(36);
const U = (n) => `byok_${TS}_${n}`;
const CODE = (n) => `BYOKTEST${TS}${n}`;

console.log('— 开始 BYOK 冒烟测试 —');

// ---- 清理残留（上次失败可能遗留）----
function cleanup() {
  db.db.prepare("DELETE FROM users WHERE username LIKE 'byok\\_%' ESCAPE '\\'").run();
  db.db.prepare("DELETE FROM invite_codes WHERE code LIKE 'BYOKTEST%'").run();
}

// ---- 假 provider（OpenAI 兼容）----
function fakeProvider(status, body) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
    s.listen(0, '127.0.0.1', () => resolve({ server: s, port: s.address().port }));
  });
}

async function main() {
  cleanup();

  // 1. 存量迁移：模拟老结构行（不写新列）
  const legacyId = `u_legacy_${TS}`;
  db.db.prepare(
    'INSERT INTO users (id, username, password_hash, nickname, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(legacyId, U('legacy'), 'x:y', '老用户', 'user', 'active', new Date().toISOString());
  const legacy = db.publicUser(db.findUserById(legacyId));
  assert.strictEqual(legacy.byokRequired, false, '老用户不应被要求绑定（迁移默认 0）');
  assert.strictEqual(byok.needsByok(legacy), false, '老用户不应被门禁拦截');
  console.log('✅ 存量迁移：老用户 byokRequired=false，不受门禁影响');

  // 2. registerUser 三态
  db.createInvite(CODE(1), '测试');
  assert.strictEqual(auth.registerUser({ username: U('a'), password: '123456', inviteCode: '' }).ok, false, '缺邀请码应失败');
  assert.strictEqual(auth.registerUser({ username: U('a'), password: '123456', inviteCode: 'NOPE' }).ok, false, '错误邀请码应失败');
  db.saveUser({ id: `u_dup_${TS}`, username: U('dup'), password_hash: 'x:y', created_at: new Date().toISOString() });
  assert.strictEqual(auth.registerUser({ username: U('dup'), password: '123456', inviteCode: CODE(1) }).ok, false, '重名应失败');
  const reg = auth.registerUser({ username: U('newbie'), password: '123456', inviteCode: CODE(1) });
  assert.strictEqual(reg.ok, true, `正常注册应成功: ${reg.error || ''}`);
  const newbie = db.publicUser(reg.user);
  assert.strictEqual(newbie.byokRequired, true, '新注册用户应被要求绑定');
  assert.strictEqual(newbie.apiKeyVerified, false, '新注册用户初始未验证');
  console.log('✅ 注册：邀请码三态正确，新用户 byokRequired=true');

  // 3. verifyKey 三态（本地假 provider）
  const ok200 = await fakeProvider(200, { choices: [] });
  const r1 = await byok.verifyKey({ provider: 'custom', model: 'test-model', apiKey: 'sk-good', apiBase: `http://127.0.0.1:${ok200.port}/v1` });
  assert.strictEqual(r1.ok, true, '200 应验证通过');
  ok200.server.close();

  const e401 = await fakeProvider(401, { error: { message: 'bad key' } });
  const r2 = await byok.verifyKey({ provider: 'custom', model: 'test-model', apiKey: 'sk-bad', apiBase: `http://127.0.0.1:${e401.port}/v1` });
  assert.strictEqual(r2.ok, false, '401 应验证失败');
  assert.ok(r2.error.includes('无效'), `401 错误提示应明确: ${r2.error}`);
  e401.server.close();

  const deadPort = 1; // 保留端口，连接必失败
  const r3 = await byok.verifyKey({ provider: 'custom', model: 'test-model', apiKey: 'sk-x', apiBase: `http://127.0.0.1:${deadPort}/v1` });
  assert.strictEqual(r3.ok, false, '地址不通应验证失败');
  assert.ok(r3.error.includes('连接'), `网络错误提示应友好: ${r3.error}`);
  const r4 = await byok.verifyKey({ provider: 'nope', model: 'm', apiKey: 'k' });
  assert.strictEqual(r4.ok, false, '非法 provider 应被拦截');
  console.log('✅ verifyKey：200 通过 / 401 明确报错 / 地址不通网络错 / 非法 provider 拦截');

  // 4. saveUserKey + needsByok
  const saved = byok.saveUserKey(reg.user, { apiKey: 'sk-good' }, r1);
  const savedPub = db.publicUser(db.findUserById(saved.id));
  assert.strictEqual(byok.needsByok(savedPub), false, '验证通过后门禁应解除');
  assert.ok(savedPub.apiKeyMasked && savedPub.apiKeyMasked.includes('***'), 'Key 应只回掩码');
  assert.ok(!savedPub.apiKeyMasked.includes('sk-good'), '掩码不应泄露完整 Key');
  assert.strictEqual(savedPub.apiKeyMeta.model, 'test-model', 'meta 应含模型名');
  console.log('✅ 落库：验证后 needsByok=false，Key 只回掩码，meta 完整');

  // 5. HTTP 全流程
  db.createInvite(CODE(2), '测试');
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const j = (r) => r.json();

  const regRes = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: U('flow'), password: '123456', inviteCode: CODE(2) }),
  });
  const flow = await j(regRes);
  assert.strictEqual(regRes.status, 200, `HTTP 注册应 200: ${JSON.stringify(flow)}`);
  assert.strictEqual(flow.user.byokRequired, true, 'HTTP 注册用户应带门禁标');
  const flowHeader = { 'Content-Type': 'application/json', Authorization: `Bearer ${flow.token}` };

  const me1 = await j(await fetch(`${base}/api/auth/me`, { headers: flowHeader }));
  assert.strictEqual(me1.user.byokRequired, true, 'me 应返回门禁标');
  assert.strictEqual(me1.user.apiKeyVerified, false, 'me 初始未验证');

  const bad = await fetch(`${base}/api/byok/verify`, {
    method: 'POST', headers: flowHeader,
    body: JSON.stringify({ provider: 'custom', model: 'm', apiKey: 'sk-bad', apiBase: `http://127.0.0.1:${(await fakeProvider(401, {})).port}/v1` }),
  });
  assert.ok(bad.status >= 400, '坏 Key 应失败');
  const badData = await j(bad);
  assert.ok(badData.error, '失败应有明确错误提示');

  const goodSrv = await fakeProvider(200, { choices: [] });
  const good = await fetch(`${base}/api/byok/verify`, {
    method: 'POST', headers: flowHeader,
    body: JSON.stringify({ provider: 'custom', model: 'm', apiKey: 'sk-good', apiBase: `http://127.0.0.1:${goodSrv.port}/v1` }),
  });
  const goodData = await j(good);
  assert.strictEqual(good.status, 200, `好 Key 应验证通过: ${JSON.stringify(goodData)}`);
  assert.strictEqual(goodData.user.apiKeyVerified, true, '验证通过后应标记已验证');
  goodSrv.server.close();

  const me2 = await j(await fetch(`${base}/api/auth/me`, { headers: flowHeader }));
  assert.strictEqual(me2.user.apiKeyVerified, true, 'me 复查应为已验证（门禁解除）');

  // 6. admin 代开账号不打标（豁免）
  db.saveUser({
    id: `u_admin_open_${TS}`, username: U('adminopen'), password_hash: 'x:y',
    role: 'user', status: 'active', created_at: new Date().toISOString(),
  });
  const adminOpen = db.publicUser(db.findUserByUsername(U('adminopen')));
  assert.strictEqual(adminOpen.byokRequired, false, '代开账号不应被要求绑定');
  console.log('✅ HTTP 全流程：注册 → 门禁 → 坏 Key 明确报错 → 好 Key 通过 → 门禁解除；代开账号豁免');

  server.close();
  cleanup();
  console.log('🎉 BYOK 冒烟测试全部通过');
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ 测试失败:', e.message);
  try { server.close(); } catch { /* 忽略 */ }
  process.exit(1);
});
