/**
 * JAI-work · 邮箱验证码模块（零依赖：node:tls / node:net / node:crypto）
 * 职责：
 *   sendCode(email)      —— 生成 6 位验证码并发送到邮箱（60s 重发冷却，10 分钟有效，最多 5 次尝试）
 *   verifyCode(email, c) —— 校验并消费（一次性）
 *   isSmtpConfigured()   —— 是否已配置 SMTP（环境变量）
 * 发信：自研极简 SMTP 客户端（隐式 TLS 465 / 可配置明文口用于测试，AUTH LOGIN）。
 * 配置（环境变量）：
 *   JAI_SMTP_HOST / JAI_SMTP_PORT(默认465) / JAI_SMTP_USER / JAI_SMTP_PASS / JAI_SMTP_FROM
 *   JAI_SMTP_TLS=0 关闭 TLS（仅本地联调/测试用）
 * 未配置 SMTP 时为开发模式：验证码打印到服务端控制台，并在 API 响应中带 devCode（仅限体验环境）。
 */

const tls = require('node:tls');
const net = require('node:net');
const crypto = require('node:crypto');

const CODE_TTL_MS = 10 * 60 * 1000;      // 验证码有效期 10 分钟
const RESEND_COOLDOWN_MS = 60 * 1000;    // 重发冷却 60s
const MAX_ATTEMPTS = 5;                  // 每个码最多尝试次数

// 进程内验证码存储（重启清空 → 未发送的码失效，可接受）
const store = new Map(); // key: email → { code, exp, lastSent, attempts }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function smtpConf() {
  const host = process.env.JAI_SMTP_HOST;
  const user = process.env.JAI_SMTP_USER;
  const pass = process.env.JAI_SMTP_PASS;
  if (!host || !user || !pass) return null;
  return {
    host,
    port: parseInt(process.env.JAI_SMTP_PORT, 10) || 465,
    user, pass,
    from: process.env.JAI_SMTP_FROM || user,
    tls: process.env.JAI_SMTP_TLS !== '0',
  };
}

function isSmtpConfigured() { return !!smtpConf(); }

// ---- 极简 SMTP 客户端（命令-响应状态机，多行响应以「码+空格」结尾判定）----
function smtpSend({ conf, to, subject, text }) {
  return new Promise((resolve, reject) => {
    const factory = conf.tls
      ? (cb) => tls.connect({ host: conf.host, port: conf.port, servername: conf.host }, cb)
      : (cb) => { const s = net.connect({ host: conf.host, port: conf.port }, cb); return s; };
    let sock;
    try { sock = factory(() => {}); } catch (e) { return reject(e); }
    sock.setTimeout(15000, () => { sock.destroy(); reject(new Error('SMTP 连接超时')); });
    let buf = '';
    let queue = [];        // 待发送命令序列 [{expect, data}]
    let step = 'greet';
    const fail = (e) => { try { sock.destroy(); } catch { /* ignore */ } reject(e instanceof Error ? e : new Error(String(e))); };

    const readResp = () => {
      // 完整响应：最后一行为「XXX 」（空格结尾）；「XXX-」表示还有后续行
      let m;
      while ((m = /^(\d{3})[- ]/.exec(buf))) {
        const idx = buf.indexOf('\r\n');
        if (idx === -1) return null;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (line[3] === ' ') return { code: m[1], line };
        // 多行中间行，继续读
      }
      return null;
    };

    const send = (data) => sock.write(data + '\r\n');
    const b64 = (s) => Buffer.from(s).toString('base64');

    const finish = () => { try { sock.destroy(); } catch { /* ignore */ } resolve(); };

    const steps = [
      { key: 'greet',  expect: '220' },
      { key: 'ehlo',   expect: '250', data: () => `EHLO jai-work` },
      { key: 'auth1',  expect: '334', data: () => 'AUTH LOGIN' },
      { key: 'auth2',  expect: '334', data: () => b64(conf.user) },
      { key: 'auth3',  expect: '235', data: () => b64(conf.pass) },
      { key: 'mail',   expect: '250', data: () => `MAIL FROM:<${conf.from}>` },
      { key: 'rcpt',   expect: '250', data: () => `RCPT TO:<${to}>` },
      { key: 'data',   expect: '354', data: () => 'DATA' },
      { key: 'body',   expect: '250', data: () => payload() },
      { key: 'quit',   expect: '221', data: () => 'QUIT', done: true },
    ];
    let i = 0;

    function payload() {
      const head = [
        `From: =?UTF-8?B?${b64('JAI-work')}?= <${conf.from}>`,
        `To: <${to}>`,
        `Subject: =?UTF-8?B?${b64(subject)}?=`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
      ].join('\r\n');
      const body = b64(text).replace(/(.{76})/g, '$1\r\n');
      // 结束点号单独一行；base64 body 无行首点问题
      return `${head}\r\n\r\n${body}\r\n.`;
    }

    sock.on('data', (d) => {
      buf += d.toString('utf8');
      const resp = readResp();
      if (!resp) return;
      const cur = steps[i];
      if (!cur) return finish();
      if (resp.code !== cur.expect) {
        return fail(new Error(`SMTP ${cur.key} 响应异常：${resp.code} ${resp.line}`));
      }
      i += 1;
      const next = steps[i];
      if (!next || cur.done) return finish();
      send(typeof next.data === 'function' ? next.data() : next.data);
    });
    sock.on('error', fail);
    sock.on('close', () => { if (i < steps.length) fail(new Error('SMTP 连接被提前关闭')); });
  });
}

/**
 * 发送验证码。返回 { ok, dev?, devCode?, error?, status? }
 * dev 模式（未配 SMTP）：devCode 随响应返回 + 打印控制台，便于无邮件服务的体验环境。
 */
async function sendCode(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  const rec = store.get(email);
  if (rec && Date.now() - rec.lastSent < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - rec.lastSent)) / 1000);
    return { ok: false, status: 429, error: `发送太频繁，请 ${wait} 秒后再试` };
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  store.set(email, { code, exp: Date.now() + CODE_TTL_MS, lastSent: Date.now(), attempts: 0 });

  const conf = smtpConf();
  if (!conf) {
    console.log(`[email-code] 开发模式（未配置 SMTP）→ ${email} 验证码：${code}`);
    return { ok: true, dev: true, devCode: code, message: '未配置邮件服务，验证码已显示在页面（开发模式）' };
  }
  const text = `你的 JAI-work 邮箱验证码是：${code}\n\n10 分钟内有效。如果不是你本人操作，请忽略本邮件。`;
  try {
    await smtpSend({ conf, to: email, subject: 'JAI-work 注册验证码', text });
  } catch (e) {
    store.delete(email); // 发送失败不占用冷却，可立即重试
    return { ok: false, status: 502, error: `验证码邮件发送失败：${e.message}` };
  }
  return { ok: true, message: '验证码已发送，请查收邮箱（注意垃圾邮件箱）' };
}

/** 校验并消费验证码。返回 { ok, error?, status? } */
function verifyCode(rawEmail, rawCode) {
  const email = String(rawEmail || '').trim().toLowerCase();
  const code = String(rawCode || '').trim();
  const rec = store.get(email);
  if (!rec) return { ok: false, status: 400, error: '请先获取邮箱验证码' };
  if (Date.now() > rec.exp) { store.delete(email); return { ok: false, status: 400, error: '验证码已过期，请重新获取' }; }
  rec.attempts += 1;
  if (rec.attempts > MAX_ATTEMPTS) { store.delete(email); return { ok: false, status: 429, error: '尝试次数过多，请重新获取验证码' }; }
  if (rec.code !== code) return { ok: false, status: 400, error: '验证码不正确' };
  store.delete(email); // 一次性
  return { ok: true };
}

module.exports = { sendCode, verifyCode, isSmtpConfigured, EMAIL_RE };
