/**
 * QA 冒烟 · 邮箱验证码登录 / 忘记密码（2026-10-05）
 *
 * 覆盖：
 *   ① 验证码**用途隔离**：login 用途发的码，不能用 register 用途消费
 *   ② 验证码**一次性**：验过一次即失效
 *   ③ resetPasswordByEmail 的前置校验（弱密码）失败时**不消费**验证码
 *   ④ resetPasswordByEmail 成功路径 → 新密码可用；测完**恢复原哈希**（不留痕）
 *
 * 不发真邮件：脚本把 db.getMailSettings 打成 mail_enabled=0 并清空 JAI_SMTP_* 环境变量，
 * 让 email-code 走 dev 模式（验证码只在返回值里给，不走 SMTP）。
 * 运行：node QA/jai-work-v1.0/tests/auth-code-login-verify.cjs
 */
const path = require('node:path');

const SERVER = path.resolve(__dirname, '../../../jai-work-v1.0/server');

// 强制 dev 模式：不走 SMTP，sendCode 直接回 devCode
process.env.JAI_SMTP_HOST = '';
process.env.JAI_SMTP_USER = '';
process.env.JAI_SMTP_PASS = '';

const db = require(path.join(SERVER, 'db.cjs'));
db.getMailSettings = () => ({ mail_enabled: '0' });

const emailCode = require(path.join(SERVER, 'email-code.cjs'));
const auth = require(path.join(SERVER, 'auth.cjs'));

let pass = 0;
let fail = 0;
const ok = (cond, label) => {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

(async () => {
  const TEST_MAIL = 'qa-code-verify@example.com';

  console.log('\n① 验证码用途隔离 + 一次性');
  const s1 = await emailCode.sendCode(TEST_MAIL, 'login');
  ok(s1.ok && !!s1.devCode, 'login 用途发码成功（dev 模式返回 devCode）');
  const code1 = s1.devCode;
  ok(!emailCode.verifyCode(TEST_MAIL, code1, 'register').ok, 'login 的码不能按 register 用途消费（隔离生效）');
  ok(emailCode.verifyCode(TEST_MAIL, code1, 'login').ok, 'login 的码按 login 用途消费成功');
  ok(!emailCode.verifyCode(TEST_MAIL, code1, 'login').ok, '同一码不能二次消费（一次性）');

  console.log('\n② 未注册邮箱');
  const r1 = auth.resetPasswordByEmail('nobody-registered@example.com', '123456', 'Abcd1234');
  ok(!r1.ok && r1.status === 404 && /未注册/.test(String(r1.error)), '未注册邮箱 → 404「该邮箱未注册」');

  const admin = db.listUsers().find((u) => u.role === 'admin' && String(u.email || '').trim());
  if (!admin) {
    console.log('\n（库中无可用于测试的管理员账号，跳过 ③④）');
  } else {
    const mail = admin.email;
    const beforeHash = admin.password_hash;
    try {
      console.log(`\n③ 前置校验失败不消费验证码（账号：${mail}）`);
      const s2 = await emailCode.sendCode(mail, 'reset');
      ok(s2.ok && !!s2.devCode, 'reset 用途发码成功');
      const resetCode = s2.devCode;

      const weak = auth.resetPasswordByEmail(mail, resetCode, 'weak');
      ok(!weak.ok && /8 位/.test(String(weak.error)), '弱密码被拒（要求 ≥8 位且含字母+数字）');

      console.log('\n④ 成功路径 + 还原');
      const good = auth.resetPasswordByEmail(mail, resetCode, 'QaReset123');
      ok(good.ok, '合法新密码 → 重置成功');
      const after = db.findUserById(admin.id);
      ok(auth.verifyPassword('QaReset123', after.password_hash), '新密码可通过校验（哈希已更新）');
      ok(!emailCode.verifyCode(mail, resetCode, 'reset').ok, 'reset 码已被消费（不能复用）');
    } finally {
      const cur = db.findUserById(admin.id);
      if (cur && cur.password_hash !== beforeHash) {
        db.saveUser({ ...cur, password_hash: beforeHash });
        const back = db.findUserById(admin.id);
        console.log('');
        ok(back.password_hash === beforeHash, '原密码哈希已还原（测试不留痕）');
      }
    }
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e); process.exit(1); });
