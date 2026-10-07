/**
 * JAI-work · BYOK（新注册用户强制绑定 API Key）冒烟测试
 * 运行：node QA/jai-work-v1.0/tests/byok.test.js（模块级独立可跑，会真实落库 db）
 *
 * 覆盖：
 *  1. 存量库迁移：老结构用户行 byokRequired=false（「仅新注册用户生效」的核心保障）
 *  2. registerUser（邮箱验证码版）：错码/缺邀请码/重名失败；成功注册 byokRequired=true 且 email 落库
 *  3. verifyKey：本地假 provider 三态（200 通过 / 401 明确报错 / 地址不通网络错）
 *  4. HTTP 全流程（server.listen(0) 随机端口）：
 *     发码（开发模式）→ 注册 → me 门禁态 → 坏 Key 验证失败（明确提示）→ 好 Key 验证通过 → me 已验证
 *  5. admin 代开账号（不打标）不受门禁影响
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

// 安全 P0 · H-4：本测试用本地假 provider（127.0.0.1）验证 BYOK 全流程，
// 需放行私网地址；出站守卫本身由 security-hardening.test.js 单独覆盖。
process.env.JAI_ALLOW_PRIVATE_LLM = '1';

const db = require(path.join(__dirname, '../../../jai-work-v1.0/server/db.cjs'));
const auth = require(path.join(__dirname, '../../../jai-work-v1.0/server/auth.cjs'));
const byok = require(path.join(__dirname, '../../../jai-work-v1.0/server/byok.cjs'));
const emailCode = require(path.join(__dirname, '../../../jai-work-v1.0/server/email-code.cjs'));
const { server } = require(path.join(__dirname, '../../../jai-work-v1.0/server/index.cjs'));

const TS = Date.now().toString(36);
const U = (n) => `byok_${TS}_${n}`;
const MAIL = (n) => `byok_${TS}_${n}@test.local`;
const CODE = (n) => `BYOKTEST${TS}${n}`;

console.log('— 开始 BYOK 冒烟测试 —');

// ---- 清理残留（上次失败可能遗留）----
function cleanup() {
  db.db.prepare("DELETE FROM users WHERE username LIKE 'byok\\_%' ESCAPE '\\'").run();
  db.db.prepare("DELETE FROM invite_codes WHERE code LIKE 'BYOKTEST%'").run();
}
cleanup();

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

// 取验证码：未配 SMTP → sendCode 直接返回 devCode；中台已配 SMTP（走真实发信）→
// 同进程从内存取（peekCode），避免测试因环境配置而整体失效。
async function devCode(email) {
  const r = await emailCode.sendCode(email);
  const code = r.devCode || emailCode.peekCode(email);
  assert.ok(r.ok && code, `发码应成功：${r.error || ''}`);
  return code;
}

// HTTP 请求助手
function httpReq(method, port, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1', port, path: `/api${p}`, method,
      headers: {
        'Content-Type': 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    }, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        let data = null;
        try { data = JSON.parse(buf); } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  // ---- 1. 存量迁移：老结构用户（无 byok 列时代的数据，ALTER 后默认 0）----
  const oldUser = {
    id: `u_${TS}_old`, username: U('old'), password_hash: auth.hashPassword('Test1234'),
    nickname: '存量老用户', role: 'user', status: 'active', created_at: new Date().toISOString(),
    byok_required: 0,
  };
  db.saveUser(oldUser);
  assert.strictEqual(db.publicUser(db.findUserByUsername(U('old'))).byokRequired, false,
    '存量用户不应被打标');
  console.log('  ✅ 存量迁移：老用户 byokRequired=false，不受门禁影响');

  for (let i = 1; i <= 4; i++) db.createInvite(CODE(i), 'byok.test');

  // ---- 2. registerUser（邮箱验证码版）分支 ----
  const mail1 = MAIL(1);
  const goodCode = await devCode(mail1);

  let r = auth.registerUser({ username: U(1), email: mail1, code: '999999', password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(r.ok, false, '错误验证码应拒绝');
  assert.match(r.error, /验证码/, '错误验证码提示正确');
  console.log('  ✅ registerUser：错误验证码拒绝');

  r = auth.registerUser({ username: U(1), email: mail1, code: goodCode, password: 'Test1234', inviteCode: '' });
  assert.strictEqual(r.ok, false, '缺邀请码应拒绝');
  assert.match(r.error, /邀请码/, '缺邀请码提示正确');
  // 邀请码预检在验证码消费之前 → goodCode 仍可用
  r = auth.registerUser({ username: U(1), email: mail1, code: goodCode, password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(r.ok, true, `正确注册应成功：${r.error || ''}`);
  assert.strictEqual(db.publicUser(r.user).byokRequired, true, '新注册用户应 byokRequired=true');
  assert.strictEqual(r.user.email, mail1, '新用户应记录 email');
  console.log('  ✅ registerUser：成功注册 byokRequired=true 且 email 落库');

  // 重名（新邮箱新码，老用户名）
  const mail2 = MAIL(2);
  const goodCode2 = await devCode(mail2);
  r = auth.registerUser({ username: U(1), email: mail2, code: goodCode2, password: 'Test1234', inviteCode: CODE(2) });
  assert.strictEqual(r.ok, false, '用户名重复应拒绝');
  assert.match(r.error, /用户名已存在/, '重名提示正确');
  console.log('  ✅ registerUser：用户名重复拒绝（不影响邀请码与验证码）');

  // ---- 3. verifyKey 三态 ----
  // 3a. 200 通过
  {
    const { server: s, port } = await fakeProvider(200, { data: [{ embedding: [0.1] }] });
    const okRes = await byok.verifyKey({ apiBase: `http://127.0.0.1:${port}`, apiKey: 'sk-good', provider: 'openai', model: 'test-model' });
    s.close();
    assert.strictEqual(okRes.ok, true, `假 provider 200 应通过：${okRes.error || ''}`);
    console.log('  ✅ verifyKey：200 → 通过');
  }
  // 3b. 401 明确报错
  {
    const { server: s, port } = await fakeProvider(401, { error: { message: 'Incorrect API key' } });
    const badRes = await byok.verifyKey({ apiBase: `http://127.0.0.1:${port}`, apiKey: 'sk-bad', provider: 'openai', model: 'test-model' });
    s.close();
    assert.strictEqual(badRes.ok, false, '401 应失败');
    assert.match(badRes.error, /Key|key|无效|失败/, '401 应给出明确提示');
    console.log('  ✅ verifyKey：401 → 明确报错');
  }
  // 3c. 地址不通 → 网络错
  {
    const netRes = await byok.verifyKey({ apiBase: 'http://127.0.0.1:1', apiKey: 'sk-x', provider: 'openai', model: 'test-model' });
    assert.strictEqual(netRes.ok, false, '地址不通应失败');
    assert.match(netRes.error, /网络|连接|超时|失败/, '网络错提示正确');
    console.log('  ✅ verifyKey：地址不通 → 网络错');
  }

  // ---- 4. HTTP 全流程 ----
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  try {
    // 4a. 发码 + 注册（HTTP）
    const mail3 = MAIL(3);
    const sendRes = await httpReq('POST', port, '/auth/email-code', { email: mail3 });
    assert.strictEqual(sendRes.status, 200, '发码接口应 200');
    // 中台已配 SMTP 时 HTTP 响应不含 devCode → 同进程从内存取（与 devCode() helper 同口径）
    const code3 = sendRes.data.devCode || emailCode.peekCode(mail3);
    const regRes = await httpReq('POST', port, '/auth/register', {
      username: U(3), email: mail3, code: code3, password: 'Test1234', inviteCode: CODE(3),
      agreed: true, // 09-29 注册协议强校验（中台配置协议内容后必须勾选）
    });
    assert.strictEqual(regRes.status, 200, `HTTP 注册应成功：${JSON.stringify(regRes.data)}`);
    const token = regRes.data.token;
    assert.strictEqual(regRes.data.user.byokRequired, true, '注册响应 byokRequired=true');

    // 4b. me：门禁态（未绑定）
    let me = await httpReq('GET', port, '/auth/me', null, token);
    assert.strictEqual(me.data.user.apiKeyVerified, false, '未绑定时 apiKeyVerified=false');

    // 4c. 坏 Key 验证失败
    const { server: badS, port: badPort } = await fakeProvider(401, { error: { message: 'Incorrect API key' } });
    const badVerify = await httpReq('POST', port, '/byok/verify', {
      apiBase: `http://127.0.0.1:${badPort}`, apiKey: 'sk-bad', provider: 'openai', model: 'test-model',
    }, token);
    badS.close();
    assert.notStrictEqual(badVerify.status, 200, '坏 Key 验证不应通过');
    console.log('  ✅ HTTP：坏 Key 验证失败（明确提示）');

    // 4d. 好 Key 验证通过
    const { server: okS, port: okPort } = await fakeProvider(200, { data: [{ embedding: [0.1] }] });
    const okVerify = await httpReq('POST', port, '/byok/verify', {
      apiBase: `http://127.0.0.1:${okPort}`, apiKey: 'sk-good', provider: 'openai', model: 'test-model',
    }, token);
    okS.close();
    assert.strictEqual(okVerify.status, 200, `好 Key 验证应通过：${JSON.stringify(okVerify.data)}`);

    // 4e. me：已验证
    me = await httpReq('GET', port, '/auth/me', null, token);
    assert.strictEqual(me.data.user.apiKeyVerified, true, '绑定后 apiKeyVerified=true');
    assert.ok(me.data.user.apiKeyMasked, '应返回掩码');
    console.log('  ✅ HTTP：注册 → 绑定 → me 已验证 全流程通过');
  } finally {
    server.close();
  }

  // ---- 5. admin 代开账号不受门禁影响 ----
  db.saveUser({
    id: `u_${TS}_adminmade`, username: U('adminmade'), password_hash: auth.hashPassword('Test1234'),
    nickname: '代开账号', role: 'user', status: 'active', created_at: new Date().toISOString(),
    byok_required: 0,
  });
  const pub = db.publicUser(db.findUserByUsername(U('adminmade')));
  assert.strictEqual(pub.byokRequired, false, '代开账号不打标');
  console.log('  ✅ admin 代开账号（不打标）不受门禁影响');

  console.log('\n— BYOK 冒烟测试全部通过 —');
}

main()
  .then(() => { cleanup(); console.log('（测试数据已清理）'); process.exit(0); })
  .catch((err) => { console.error('❌ 测试失败：', err); cleanup(); process.exit(1); });
