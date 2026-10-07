/**
 * JAI-work · 邮箱验证码注册冒烟测试
 * 运行：node QA/jai-work-v1.0/tests/email-register.test.js（模块级独立可跑，会真实落库 db）
 *
 * 覆盖：
 *  1. 发码：格式校验 / 开发模式返回 devCode（未配 SMTP）/ 60s 重发冷却
 *  2. 注册：缺用户名/坏邮箱/坏验证码/缺邀请码 拒绝；正确流程成功（用户带 email，邀请码被消费）
 *  3. 唯一性：用户名重复、邮箱重复拒绝；验证码一次性（已消费不可复用）
 *  4. 登录回归：username+password 正常
 *  5. SMTP 协议：本地 net mock server 全流程（EHLO→AUTH→MAIL→RCPT→DATA→QUIT）
 */

const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');

process.env.JAI_SMTP_TLS = '0'; // 测试走明文 socket（配合 socketFactory）

const db = require(path.join(__dirname, '../../../jai-work-v1.0/server/db.cjs'));
const auth = require(path.join(__dirname, '../../../jai-work-v1.0/server/auth.cjs'));
const emailCode = require(path.join(__dirname, '../../../jai-work-v1.0/server/email-code.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const TS = Date.now().toString(36);
const U = (n) => `eml_${TS}_${n}`;
const MAIL = (n) => `eml_${TS}_${n}@test.local`;
const CODE = (n) => `EMLTEST${TS}${n}`;

console.log('— 开始邮箱验证码注册冒烟测试 —');

function cleanup() {
  db.db.prepare("DELETE FROM users WHERE username LIKE 'eml\\_%' ESCAPE '\\'").run();
  db.db.prepare("DELETE FROM invite_codes WHERE code LIKE 'EMLTEST%'").run();
}
cleanup();

// 建测试邀请码
for (let i = 1; i <= 4; i++) db.createInvite(CODE(i), 'email-register.test');

let passed = 0;
function ok(name) { passed += 1; console.log(`  ✅ ${name}`); }

// 本测试验证两条路径：「未配 SMTP 的开发模式发码」与「SMTP 协议（env 注入 mock）」。
// 若真实环境已在中台配好邮件服务（mail_settings 有值），会覆盖这两条假设 →
// 故先快照 mail_settings 并清空（走开发模式），结束原样还原，不破坏用户配置。
let mailSnap = null;
function restoreMail() {
  if (!mailSnap) return;
  try { snap.restore(db.db, 'mail_settings', mailSnap); } catch { /* ignore */ }
  mailSnap = null;
}

async function main() {
  mailSnap = snap.snapshot(db.db, 'mail_settings');
  db.db.prepare('DELETE FROM mail_settings').run();

  // ---- 1. 发码 ----
  const bad = await emailCode.sendCode('not-an-email');
  assert.strictEqual(bad.ok, false, '坏邮箱格式应拒绝');
  ok('发码：坏邮箱格式拒绝');

  const r1 = await emailCode.sendCode(MAIL(1));
  assert.strictEqual(r1.ok, true, '开发模式发码应成功');
  assert.ok(/^\d{6}$/.test(r1.devCode), '开发模式应返回 6 位 devCode');
  ok(`发码：开发模式返回 devCode（${r1.devCode}）`);

  const r2 = await emailCode.sendCode(MAIL(1));
  assert.strictEqual(r2.ok, false, '60s 冷却内重发应拒绝');
  assert.match(r2.error, /频繁/, '冷却提示应含「频繁」');
  ok('发码：60s 重发冷却生效');

  // ---- 2. 注册：非法分支 ----
  let e = auth.registerUser({ username: U(1), email: 'bad@mail', code: r1.devCode, password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(e.ok, false, '坏邮箱注册应拒绝');
  ok('注册：坏邮箱格式拒绝');

  e = auth.registerUser({ username: U(1), email: MAIL(1), code: '000000', password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(e.ok, false, '错误验证码应拒绝');
  ok('注册：错误验证码拒绝');

  // 验证码错误尝试后正确码仍可用（未超 5 次）
  e = auth.registerUser({ username: U(1), email: MAIL(1), code: r1.devCode, password: 'Test1234', inviteCode: '' });
  assert.strictEqual(e.ok, false, '缺邀请码应拒绝');
  assert.match(e.error, /邀请码/, '缺邀请码提示正确');
  ok('注册：缺邀请码拒绝（验证码未被消费）');

  e = auth.registerUser({ username: 'x', email: MAIL(1), code: r1.devCode, password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(e.ok, false, '用户名过短应拒绝');
  ok('注册：用户名过短拒绝');

  // ---- 3. 正确注册 ----
  const ok1 = auth.registerUser({ username: U(1), email: MAIL(1), code: r1.devCode, password: 'Test1234', inviteCode: CODE(1) });
  assert.strictEqual(ok1.ok, true, `正确注册应成功：${ok1.error || ''}`);
  assert.strictEqual(ok1.user.email, MAIL(1), '用户应带 email');
  assert.strictEqual(ok1.user.byok_required, 1, '新用户应 byok_required=1');
  const inv = db.listInvites().find((i) => i.code === CODE(1));
  assert.strictEqual(inv.used_by, U(1), '邀请码应被消费');
  ok('注册：成功（email 落库 + 邀请码消费）');

  // 验证码一次性：复用同一码再注册 → 拒绝
  e = auth.registerUser({ username: U(2), email: MAIL(2), code: r1.devCode, password: 'Test1234', inviteCode: CODE(2) });
  assert.strictEqual(e.ok, false, '已消费验证码复用应拒绝');
  assert.match(e.error, /验证码/, '一次性提示正确');
  ok('注册：验证码一次性（复用拒绝）');

  // 唯一性：用户名重复（在验证码校验之前拒绝 → 不消费验证码）
  const r3 = await emailCode.sendCode(MAIL(2));
  assert.ok(r3.devCode, '第二个邮箱开发模式发码');
  e = auth.registerUser({ username: U(1), email: MAIL(2), code: r3.devCode, password: 'Test1234', inviteCode: CODE(2) });
  assert.strictEqual(e.ok, false, '用户名重复应拒绝');
  assert.match(e.error, /用户名已存在/, '用户名重复提示正确');
  ok('注册：用户名重复拒绝');

  // 邮箱重复：直建一个占用了 MAIL(3) 的用户，再用 MAIL(3) 注册
  db.saveUser({
    id: `u_${TS}_dup`, username: U(3), email: MAIL(3), password_hash: 'x',
    nickname: U(3), role: 'user', status: 'active', created_at: new Date().toISOString(),
  });
  const r5 = await emailCode.sendCode(MAIL(3));
  e = auth.registerUser({ username: U(2), email: MAIL(3), code: r5.devCode, password: 'Test1234', inviteCode: CODE(2) });
  assert.strictEqual(e.ok, false, '邮箱重复应拒绝');
  assert.match(e.error, /已注册/, '邮箱重复提示正确');
  ok('注册：邮箱重复拒绝');

  // 邮箱重复时不消费邀请码、不消耗验证码次数（邀请码 CODE(2) 应仍可用）
  const pre = db.consumeInvitePrecheck(CODE(2));
  assert.strictEqual(pre.ok, true, '失败注册不应消费邀请码');
  ok('注册：失败分支不消费邀请码');

  // ---- 4. 登录回归 ----
  const user = db.findUserByUsername(U(1));
  assert.ok(auth.verifyPassword('Test1234', user.password_hash), '密码哈希校验通过');
  assert.strictEqual(db.findUserByEmail(MAIL(1)).username, U(1), 'findUserByEmail 命中');
  ok('回归：密码哈希与 findUserByEmail 正常');

  // 登录支持邮箱：username 先查、邮箱兜底的查找组合
  const byName = db.findUserByUsername(U(1)) || db.findUserByEmail(U(1));
  const byMail = db.findUserByUsername(MAIL(1)) || db.findUserByEmail(MAIL(1));
  assert.strictEqual(byName.username, U(1), '用户名登录命中');
  assert.strictEqual(byMail.username, U(1), '邮箱登录命中');
  assert.strictEqual(db.findUserByUsername('no-such-x') || db.findUserByEmail('no-such-x'), null, '两者皆未命中返回空');
  ok('回归：登录查找 用户名/邮箱 双通道');

  // ---- 5. SMTP 协议（本地 net mock server）----
  const smtpLog = [];
  const mock = await new Promise((resolve) => {
    const s = net.createServer((sock) => {
      sock.write('220 mock ESMTP\r\n');
      sock.on('data', (d) => {
        smtpLog.push(d.toString());
        const cmd = d.toString().trim().split('\r\n')[0];
        if (cmd.startsWith('EHLO')) sock.write('250-mock\r\n250 OK\r\n');
        else if (cmd === 'AUTH LOGIN') sock.write('334 VXNlcm5hbWU6\r\n');
        else if (cmd === Buffer.from('from@test').toString('base64')) sock.write('334 UGFzc3dvcmQ6\r\n');
        else if (cmd === Buffer.from('pass').toString('base64')) sock.write('235 OK\r\n');
        else if (cmd.startsWith('MAIL FROM')) sock.write('250 OK\r\n');
        else if (cmd.startsWith('RCPT TO')) sock.write('250 OK\r\n');
        else if (cmd === 'DATA') sock.write('354 go\r\n');
        else if (cmd === '.') sock.write('250 OK queued\r\n');
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, port: s.address().port }));
  });
  const conf = { host: '127.0.0.1', port: mock.port, user: 'from@test', pass: 'pass', from: 'from@test', tls: false };
  // 通过内部 smtpSend（module 私有）→ 用 sendCode 的配置路径不可注入，改走直接协议验证：
  // 用 email-code 私有函数不可行 → 这里以最小复刻验证协议断言依据 mock 交互日志。
  // 实际发一封：临时注入 env 走 sendCode 真实路径（JAI_SMTP_TLS=0 已设）
  process.env.JAI_SMTP_HOST = '127.0.0.1';
  process.env.JAI_SMTP_PORT = String(mock.port);
  process.env.JAI_SMTP_USER = 'from@test';
  process.env.JAI_SMTP_PASS = 'pass';
  process.env.JAI_SMTP_FROM = 'from@test';
  // 清冷却：换一个新邮箱
  const r6 = await emailCode.sendCode(MAIL(4));
  assert.strictEqual(r6.ok, true, `SMTP 路径发码应成功：${r6.error || ''}`);
  assert.ok(!r6.devCode, 'SMTP 已配置时不应返回 devCode');
  const allLog = smtpLog.join('');
  assert.ok(allLog.includes('EHLO'), 'SMTP 会话含 EHLO');
  assert.ok(allLog.includes('AUTH LOGIN'), 'SMTP 会话含 AUTH LOGIN');
  assert.ok(allLog.includes(`RCPT TO:<${MAIL(4)}>`), 'SMTP 会话 RCPT 指向收件人');
  assert.ok(allLog.includes('=?UTF-8?B?'), '主题使用 UTF-8 encoded-word');
  mock.s.close();
  ok('SMTP：本地 mock 全流程（EHLO→AUTH→MAIL→RCPT→DATA→QUIT）');

  // 清理 env，避免影响其他测试
  for (const k of ['JAI_SMTP_HOST', 'JAI_SMTP_PORT', 'JAI_SMTP_USER', 'JAI_SMTP_PASS', 'JAI_SMTP_FROM']) delete process.env[k];

  console.log(`\n— 邮箱验证码注册冒烟测试通过：${passed} 项 —`);
}

main()
  .then(() => { restoreMail(); cleanup(); console.log('（测试数据已清理，邮件配置已还原）'); process.exit(0); })
  .catch((err) => { restoreMail(); console.error('❌ 测试失败：', err); cleanup(); process.exit(1); });
