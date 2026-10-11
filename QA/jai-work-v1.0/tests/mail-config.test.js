/**
 * JAI-work · 邮件服务冒烟测试（中台 SMTP 配置 + 真实发信链路）
 * 运行：node QA/jai-work-v1.0/tests/mail-config.test.js（模块级独立可跑，会真实落库 db）
 *
 * 用自建假 SMTP 服务器（明文口，协议级对话）验证「配配置 → 真发信」：
 *  1. 权限守卫：无 token 401
 *  2. 保存配置 → source=db、configured=true；GET 不回显授权码（mail_pass='' + mail_passSet=true）
 *  3. 发送测试邮件：用页面上未保存的表单值直接试发 → 假服务器收到该邮件
 *  4. 注册验证码：真实发信（响应不含 devCode）→ 假服务器收到含 6 位验证码的邮件 → 该码可完成注册
 *  5. 关闭启用开关 → 回退开发模式（无 SMTP 时 devCode 恢复）
 *  6. 环境变量兜底优先级：中台配置优先于 JAI_SMTP_*
 *
 * ⚠️ 会临时改写 mail_settings 表，测试结束按备份原样恢复（不破坏已配好的真实配置）。
 */

const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const S = (f) => path.join(__dirname, '../../../jai-work-v1.0/server', f);
const db = require(S('db.cjs'));
const auth = require(S('auth.cjs'));
const emailCode = require(S('email-code.cjs'));
const { server } = require(S('index.cjs'));

const TS = Date.now().toString(36);
const U = (n) => `mailcfg_${TS}_${n}`;
const MAIL = (n) => `mailcfg_${TS}_${n}@test.local`;
const CODE = `MAILCFG${TS}`;

console.log('— 开始邮件服务冒烟测试 —');

// ---- 备份现有邮件配置（避免测试破坏真实配置）----
const backup = db.getMailSettings();

// ---- 假 SMTP 服务器（明文口；协议：EHLO → AUTH LOGIN → MAIL/RCPT → DATA）----
function fakeSmtp() {
  return new Promise((resolve) => {
    const mails = [];
    const srv = net.createServer((sock) => {
      let buf = '';
      let inData = false;
      let acc = '';
      let authStep = 0;   // 0=未开始 1=已收用户名 2=已收密码
      const w = (s) => sock.write(`${s}\r\n`);
      w('220 fake.local ESMTP ready');

      sock.on('data', (d) => {
        buf += d.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\r\n')) !== -1) { // eslint-disable-line no-cond-assign
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (inData) {
            if (line === '.') {
              inData = false;
              mails.push(acc);
              acc = '';
              w('250 OK queued');
            } else {
              acc += `${line}\n`;
            }
            continue;
          }
          const up = line.toUpperCase();
          if (authStep === 1) { authStep = 2; w('334 UGFzc3dvcmQ6'); continue; }
          if (authStep === 2) { authStep = 0; w('235 Authentication successful'); continue; }
          if (up.startsWith('EHLO')) { w('250-fake.local'); w('250 AUTH LOGIN'); continue; }
          if (up === 'AUTH LOGIN') { authStep = 1; w('334 VXNlcm5hbWU6'); continue; }
          if (up.startsWith('MAIL FROM')) { w('250 OK'); continue; }
          if (up.startsWith('RCPT TO')) { w('250 OK'); continue; }
          if (up === 'DATA') { inData = true; acc = ''; w('354 End data with <CR><LF>.<CR><LF>'); continue; }
          if (up === 'QUIT') { w('221 Bye'); sock.end(); continue; }
          w('250 OK');
        }
      });
      sock.on('error', () => { /* ignore */ });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, mails }));
  });
}

/** 从原始邮件中解出正文（Content-Transfer-Encoding: base64） */
function mailBody(raw) {
  const i = raw.indexOf('\n\n');
  const b64 = (i === -1 ? raw : raw.slice(i + 2)).replace(/\s+/g, '');
  try { return Buffer.from(b64, 'base64').toString('utf8'); } catch { return ''; }
}

/** 解出 From 头的显示名（=?UTF-8?B?...?= 编码） */
function fromName(raw) {
  const m = /^From: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/m.exec(raw);
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : '';
}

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

/** 等一个邮件到达（假服务器是本地回环，通常瞬时；给 3s 上限） */
async function waitMail(ctx, n = 1) {
  for (let i = 0; i < 60; i += 1) {
    if (ctx.mails.length >= n) return ctx.mails[n - 1];
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`假 SMTP 未在 3s 内收到第 ${n} 封邮件`);
}

/** 清本测试产生的数据行（用户 / 邀请码） */
function clearTestData() {
  db.db.prepare("DELETE FROM users WHERE username LIKE 'mailcfg\\_%' ESCAPE '\\'").run();
  db.db.prepare("DELETE FROM invite_codes WHERE code LIKE 'MAILCFG%'").run();
}

/** 收尾：清测试数据 + 还原测试前的真实邮件配置（不破坏用户已配好的 SMTP） */
function cleanup() {
  clearTestData();
  db.db.prepare('DELETE FROM mail_settings').run();
  if (Object.keys(backup).length) db.saveMailSettings(backup);
}

async function main() {
  // 起点：清残留 + 清空邮件配置，确保「未配置」初始态
  // （真实配置已在 backup 捕获，收尾由 cleanup() 还原 —— 原实现此处误调 cleanup() 会把配置又还原回来，
  //   导致环境已配 SMTP 时「初始应未配置」断言必失败）
  clearTestData();
  db.db.prepare('DELETE FROM mail_settings').run();

  // ---- 0. 准备 admin token ----
  db.saveUser({
    id: `u_${TS}_admin`, username: U('admin'), password_hash: auth.hashPassword('123456'),
    nickname: '邮件测试管理员', role: 'admin', status: 'active', created_at: new Date().toISOString(),
  });
  const adminRow = db.findUserByUsername(U('admin'));
  const token = auth.createToken(adminRow);

  const smtp = await fakeSmtp();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  try {
    // ---- 1. 权限守卫 ----
    const noTok = await httpReq('GET', port, '/admin/mail');
    assert.strictEqual(noTok.status, 401, '无 token 应 401');
    console.log('  ✅ 权限：无 token → 401');

    // ---- 2. 初始态：未配置（测试进程未设 JAI_SMTP_*）----
    let cfg = await httpReq('GET', port, '/admin/mail', null, token);
    assert.strictEqual(cfg.status, 200, 'admin 读配置应 200');
    assert.strictEqual(cfg.data.configured, false, '初始应未配置');
    assert.strictEqual(cfg.data.source, null, '初始来源应为 null');
    assert.ok(Array.isArray(cfg.data.presets) && cfg.data.presets.length >= 5, '应返回服务商预设');
    assert.ok(cfg.data.settings.mail_pass === '', '授权码字段不应回显明文');
    console.log('  ✅ 初始态：未配置（开发模式），预设与脱敏字段正常');

    // ---- 3. 保存配置 → source=db ----
    const save = await httpReq('POST', port, '/admin/mail', {
      settings: {
        mail_enabled: '1',
        mail_host: '127.0.0.1',
        mail_port: String(smtp.port),
        mail_secure: '0',            // 假服务器是明文口
        mail_user: 'sender@test.local',
        mail_pass: 'SECRET-AUTH-CODE',
        mail_from: 'sender@test.local',
        mail_from_name: 'JAI 测试发件人',
      },
    }, token);
    assert.strictEqual(save.status, 200, `保存应 200：${JSON.stringify(save.data)}`);
    assert.strictEqual(save.data.source, 'db', '保存后来源应为 db');
    assert.strictEqual(save.data.configured, true, '保存后应已配置');
    assert.notStrictEqual(save.data.settings.mail_pass, 'SECRET-AUTH-CODE', '响应不得回显授权码');

    cfg = await httpReq('GET', port, '/admin/mail', null, token);
    assert.strictEqual(cfg.data.settings.mail_pass, '', 'GET 不得回显授权码');
    assert.strictEqual(cfg.data.settings.mail_passSet, true, '应标记已有授权码');
    assert.strictEqual(cfg.data.settings.mail_host, '127.0.0.1', '服务器地址应回显');
    console.log('  ✅ 保存配置：source=db，授权码脱敏（不回显，仅 passSet 标记）');

    // ---- 4. 发送测试邮件（用未保存的表单值：换个发件人显示名）----
    const test = await httpReq('POST', port, '/admin/mail/test', {
      to: MAIL('probe'),
      settings: {
        mail_host: '127.0.0.1', mail_port: String(smtp.port), mail_secure: '0',
        mail_user: 'sender@test.local', mail_pass: 'SECRET-AUTH-CODE',
        mail_from: 'sender@test.local', mail_from_name: '表单未保存值',
      },
    }, token);
    assert.strictEqual(test.status, 200, `测试发信应成功：${JSON.stringify(test.data)}`);
    const t1 = await waitMail(smtp, 1);
    assert.ok(t1.includes(MAIL('probe')), `假服务器应收到该收件人：${t1.slice(0, 200)}`);
    assert.strictEqual(fromName(t1), '表单未保存值', '应使用表单里未保存的发件人显示名');
    assert.match(mailBody(t1), /测试邮件/, '测试邮件正文应含「测试邮件」');
    console.log('  ✅ 测试发信：未保存的表单值也能直接试发，正文与发件人正确');

    // ---- 5. 注册验证码：真实发信（不再返回 devCode）----
    const mailNew = MAIL('newuser');
    const send = await httpReq('POST', port, '/auth/email-code', { email: mailNew });
    assert.strictEqual(send.status, 200, `发码应 200：${JSON.stringify(send.data)}`);
    assert.ok(!send.data.devCode, '已配置邮件服务后不应再返回 devCode');
    const t2 = await waitMail(smtp, 2);
    const body = mailBody(t2);
    const m = /(\d{6})/.exec(body);
    assert.ok(m, `验证码邮件正文应含 6 位数字：${body}`);
    assert.strictEqual(fromName(t2), 'JAI 测试发件人', '注册验证码邮件应使用保存的发件人显示名');
    assert.ok(t2.includes(mailNew), '收件人应为请求注册的邮箱');
    console.log('  ✅ 注册验证码：真实发信（响应无 devCode），邮件正文含 6 位码');

    // ---- 6. 真收到的码能走完注册（端到端闭合）----
    db.createInvite(CODE, 'mail-config.test');
    const reg = auth.registerUser({
      // 口令需满足统一强度策略（≥8 位且含字母+数字，L-① 2026-10-07）—— 原用 '123456' 已被策略拒绝
      username: U('reg'), email: mailNew, code: m[1], password: 'Test1234', inviteCode: CODE,
    });
    assert.strictEqual(reg.ok, true, `用邮件里收到的码应能注册成功：${reg.error || ''}`);
    console.log('  ✅ 端到端：邮件中读出的验证码可直接完成注册');

    // ---- 7. 授权码留空 = 不改（再次保存不覆盖）----
    const save2 = await httpReq('POST', port, '/admin/mail', {
      settings: { mail_host: '127.0.0.1', mail_port: String(smtp.port), mail_secure: '0', mail_user: 'sender@test.local' },
    }, token);
    assert.strictEqual(save2.data.settings.mail_passSet, true, '留空授权码应保留原值');
    const probe2 = await httpReq('POST', port, '/admin/mail/test', { to: MAIL('probe2') }, token);
    assert.strictEqual(probe2.status, 200, `保留的授权码应仍可发信：${JSON.stringify(probe2.data)}`);
    console.log('  ✅ 授权码留空保存：不覆盖原值，仍可发信');

    // ---- 8. 关闭启用开关 → 回退开发模式 ----
    await httpReq('POST', port, '/admin/mail', { settings: { mail_enabled: '0' } }, token);
    const send2 = await httpReq('POST', port, '/auth/email-code', { email: MAIL('dev') });
    assert.ok(send2.data.devCode, '关闭中台配置后应回退开发模式（返回 devCode）');
    console.log('  ✅ 关闭启用开关：回退开发模式（devCode 恢复）');

    // ---- 9. 环境变量兜底优先级（中台配置 > env）----
    process.env.JAI_SMTP_HOST = 'env.example.com';
    process.env.JAI_SMTP_USER = 'env@example.com';
    process.env.JAI_SMTP_PASS = 'env-pass';
    assert.strictEqual(emailCode.smtpSource(), 'env', '中台配置关闭时应回退 env');
    await httpReq('POST', port, '/admin/mail', { settings: { mail_enabled: '1' } }, token);
    assert.strictEqual(emailCode.smtpSource(), 'db', '中台配置开启时优先于 env');
    console.log('  ✅ 优先级：中台配置 > 环境变量兜底');
  } finally {
    delete process.env.JAI_SMTP_HOST;
    delete process.env.JAI_SMTP_USER;
    delete process.env.JAI_SMTP_PASS;
    server.close();
    smtp.srv.close();
  }

  console.log('\n— 邮件服务冒烟测试全部通过 —');
}

main()
  .then(() => { cleanup(); console.log('（测试数据与邮件配置已还原）'); process.exit(0); })
  .catch((err) => { console.error('❌ 测试失败：', err); cleanup(); process.exit(1); });
