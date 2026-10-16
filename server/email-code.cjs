/**
 * pickai.work · 邮箱验证码 / 通用发信模块（零依赖：node:tls / node:net / node:crypto）
 * 职责：
 *   sendCode(email)      —— 生成 6 位验证码并发送到邮箱（60s 重发冷却，10 分钟有效，最多 5 次尝试）
 *   verifyCode(email, c) —— 校验并消费（一次性）
 *   sendMail(to, sub, text) —— 通用发信（notify.cjs 任务通知复用）
 *   sendTestMail(to, override) —— 中台配置页「发送测试」用，可用未保存的表单值直接试发
 *   isSmtpConfigured()   —— 是否已配置 SMTP；smtpSource() —— 配置来源 db | env
 * 发信：自研极简 SMTP 客户端（隐式 TLS 465 / 可配置明文口用于测试，AUTH LOGIN）。
 * 配置优先级：
 *   ① 中台「邮件服务」页写入 mail_settings 表（推荐，改配置不用重启）
 *   ② 环境变量兜底：JAI_SMTP_HOST / JAI_SMTP_PORT(默认465) / JAI_SMTP_USER / JAI_SMTP_PASS / JAI_SMTP_FROM / JAI_SMTP_FROM_NAME
 *      JAI_SMTP_TLS=0 关闭 TLS（仅本地联调/测试用）
 * 两者都没有 → 开发模式：验证码打印到服务端控制台，并在 API 响应中带 devCode（仅限体验环境）。
 */

const tls = require('node:tls');
const net = require('node:net');
const crypto = require('node:crypto');
const db = require('./db.cjs');

/**
 * 生产判定（与 `index.cjs` / `auth.cjs` 同口径）。
 * 安全复审 2026-10-11 H-B：**生产环境绝不下发明文验证码** —— 见 `sendCode` 中的守卫。
 */
const IS_PROD = process.env.NODE_ENV === 'production' || process.env.JAI_PROD === '1';

const CODE_TTL_MS = 10 * 60 * 1000;      // 验证码有效期 10 分钟
const RESEND_COOLDOWN_MS = 60 * 1000;    // 重发冷却 60s
const MAX_ATTEMPTS = 5;                  // 每个码最多尝试次数

// 进程内验证码存储（重启清空 → 未发送的码失效，可接受）
// key: `${purpose}:${email}` → { code, exp, lastSent, attempts }
// 2026-10-05 起按**用途隔离**：注册码不能拿去登录、登录码不能拿去重置密码
const store = new Map();

const PURPOSES = ['register', 'login', 'reset', 'aigroup'];
// 每种用途的邮件文案：中文（默认）+ en 英文；用于「模板渲染失败」时的兜底主题与正文，以及 {{code_note}} 小字
const PURPOSE_COPY = {
  register: {
    subject: 'pickai.work 注册验证码', label: '注册账号', note: '该代码用于注册账号，有效时间 10 分钟。',
    en: { subject: 'pickai.work sign-up code', label: 'creating your account', note: 'This code is for creating your account. Valid for 10 minutes.' },
  },
  login: {
    subject: 'pickai.work 登录验证码', label: '登录账号', note: '该代码用于登录账号，有效时间 10 分钟。',
    en: { subject: 'pickai.work sign-in code', label: 'signing in', note: 'This code is for signing in. Valid for 10 minutes.' },
  },
  reset: {
    subject: 'pickai.work 重置密码验证码', label: '重置登录密码', note: '该代码用于重置登录密码，有效时间 10 分钟。',
    en: { subject: 'pickai.work password reset code', label: 'resetting your password', note: 'This code is for resetting your password. Valid for 10 minutes.' },
  },
  // 加入「AI 测试组」的安全校验（2026-10-11）：发到操作管理员邮箱，与注册/登录/重置分桶、互不通用
  aigroup: {
    subject: 'pickai.work 加入 AI 测试组验证码', label: '将账号加入 AI 测试组', note: '该代码用于将账号加入 AI 测试组，有效时间 10 分钟。',
    en: { subject: 'pickai.work AI-test group code', label: 'adding an account to the AI test group', note: 'This code is for adding an account to the AI test group. Valid for 10 minutes.' },
  },
};
/** 归一化用途：未知值回落到 register（兼容不传 purpose 的老前端） */
const normPurpose = (p) => (PURPOSES.includes(String(p)) ? String(p) : 'register');
const storeKey = (email, purpose) => `${purpose}:${email}`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 收件人语言（用于选邮件模板语言版本）：按邮箱反查已注册用户的语言偏好。
 * 查不到（如注册前的验证码）→ null，由 mail-template 回落到「默认发送语言」。
 * 2026-10-15 三端账号独立后：用户端与中台账号都可能收验证码 → 先查 users 再兜底 console_accounts
 * （仅用于选模板语言，不涉及登录寻址，跨表无安全风险）。
 */
function recipientLang(rawEmail) {
  try {
    const e = String(rawEmail || '').trim().toLowerCase();
    const u = db.findUserByEmail(e) || db.findConsoleAccountByEmail(e);
    return u ? (db.getUserLang(u.id) || null) : null;
  } catch { return null; }
}

/**
 * 把一份「扁平配置对象」规整成发信参数；host / user / pass 三者齐才算有效。
 * 字段名与中台表单、环境变量、mail_settings 三处保持一致（host/port/user/pass/from/fromName/secure）。
 */
function normalizeConf(s = {}) {
  const host = String(s.host || '').trim();
  const user = String(s.user || '').trim();
  const pass = String(s.pass || '').trim();
  if (!host || !user || !pass) return null;
  return {
    host,
    port: parseInt(s.port, 10) || 465,
    user, pass,
    from: String(s.from || '').trim() || user,
    fromName: String(s.fromName || '').trim() || 'pickai.work',
    tls: s.secure !== '0' && s.secure !== false && s.secure !== 'false',
  };
}

/** 来源②：环境变量配置 */
function confFromEnv() {
  return normalizeConf({
    host: process.env.JAI_SMTP_HOST,
    port: process.env.JAI_SMTP_PORT,
    user: process.env.JAI_SMTP_USER,
    pass: process.env.JAI_SMTP_PASS,
    from: process.env.JAI_SMTP_FROM,
    fromName: process.env.JAI_SMTP_FROM_NAME,
    secure: process.env.JAI_SMTP_TLS === '0' ? '0' : '1',
  });
}

/** 来源①：中台「邮件服务」页配置（mail_settings 表） */
function confFromDb() {
  let s = null;
  try { s = db.getMailSettings(); } catch { return null; }
  if (!s || s.mail_enabled === '0') return null;
  return normalizeConf({
    host: s.mail_host,
    port: s.mail_port,
    user: s.mail_user,
    pass: s.mail_pass,
    from: s.mail_from,
    fromName: s.mail_from_name,
    secure: s.mail_secure,
  });
}

/** 生效配置：中台配置优先，环境变量兜底，都没有 → null（开发模式） */
function smtpConf() { return confFromDb() || confFromEnv(); }

function isSmtpConfigured() { return !!smtpConf(); }
/** 配置来源：'db' | 'env' | null（供中台页面提示） */
function smtpSource() {
  if (confFromDb()) return 'db';
  if (confFromEnv()) return 'env';
  return null;
}

// ---- 极简 SMTP 客户端（命令-响应状态机，多行响应以「码+空格」结尾判定）----
function smtpSend({ conf, to, subject, text, html }) {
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
      const useHtml = !!html;
      const head = [
        `From: =?UTF-8?B?${b64(conf.fromName || 'pickai.work')}?= <${conf.from}>`,
        `To: <${to}>`,
        `Subject: =?UTF-8?B?${b64(subject)}?=`,
        'MIME-Version: 1.0',
        useHtml ? 'Content-Type: text/html; charset=utf-8' : 'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
      ].join('\r\n');
      const content = useHtml ? html : text;
      const body = b64(content).replace(/(.{76})/g, '$1\r\n');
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
 * @param {string} rawEmail
 * @param {'register'|'login'|'reset'} [purpose='register'] 用途（决定存储分桶与邮件措辞）
 * dev 模式（未配 SMTP）：devCode 随响应返回 + 打印控制台，便于无邮件服务的体验环境。
 */
async function sendCode(rawEmail, purpose = 'register') {
  const pur = normPurpose(purpose);
  const copy = PURPOSE_COPY[pur];
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, status: 400, error: '请填写正确的邮箱地址' };
  // 安全复审 2026-10-11 H-B：**生产未配 SMTP → 直接失败，绝不回传明文验证码**。
  // 原实现：未配 SMTP 时把 `devCode` 随响应返回（`/auth/email-code` 原样透传）→ 生产漏配邮件服务
  // 即可「取任意邮箱的验证码」→ `/auth/login-code` 登录任意账号、`/auth/reset-password` 重置任意账号口令
  // （含中台管理员，其邮箱有默认值）。现改为：生产下不生成、不落库、不返回，直接 503。
  const conf0 = smtpConf();
  if (!conf0 && IS_PROD) {
    return { ok: false, status: 503, error: '邮件服务未配置，暂时无法发送验证码，请联系管理员' };
  }
  const key = storeKey(email, pur);
  const rec = store.get(key);
  if (rec && Date.now() - rec.lastSent < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - rec.lastSent)) / 1000);
    return { ok: false, status: 429, error: `发送太频繁，请 ${wait} 秒后再试` };
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  store.set(key, { code, exp: Date.now() + CODE_TTL_MS, lastSent: Date.now(), attempts: 0 });

  const conf = conf0; // 已在函数开头取过（生产未配 → 上面已 503 返回，走不到这里）
  if (!conf) {
    // 仅**非生产**（本地联调 / QA）才会到这里：验证码打印控制台并随响应返回，便于无邮件服务时跑通流程
    console.log(`[email-code] 开发模式（未配置 SMTP）→ ${email}（${copy.label}）验证码：${code}`);
    return { ok: true, dev: true, devCode: code, message: '未配置邮件服务，验证码已显示在页面（开发模式）' };
  }
  // 邮件语言：收件人语言可识别且该语言有模板 → 用之；否则用默认发送语言（中台「邮件服务」页配置）
  let lang = recipientLang(email);
  try { lang = require('./mail-template.cjs').pickLang(lang, 'verify_code'); } catch { lang = 'zh'; }
  const copyL = (lang === 'en' && copy.en) ? { ...copy, ...copy.en } : copy;
  const text = lang === 'en'
    ? `Your pickai.work verification code is: ${code}\n\nThis code is for ${copyL.label}. It is valid for 10 minutes. If you did not request it, please ignore this email.`
    : `你的 pickai.work 验证码是：${code}\n\n该代码用于${copyL.label}，10 分钟内有效。如果不是你本人操作，请忽略本邮件。`;
  // 套用可配置邮件模板（verify_code）渲染 HTML；模板缺失/渲染异常回退纯文本
  let html = null;
  let subject = copyL.subject;
  try {
    const mailTpl = require('./mail-template.cjs');
    const rendered = mailTpl.renderMail('verify_code', {
      user: email.split('@')[0],
      code,
      code_note: copyL.note,
    }, { lang });
    if (rendered) { html = rendered.html; subject = rendered.subject; }
  } catch { /* 模板渲染失败不影响发码主流程 */ }
  try {
    await smtpSend({ conf, to: email, subject, text, html });
  } catch (e) {
    store.delete(key); // 发送失败不占用冷却，可立即重试
    return { ok: false, status: 502, error: `验证码邮件发送失败：${e.message}` };
  }
  return { ok: true, message: '验证码已发送，请查收邮箱（注意垃圾邮件箱）' };
}

/**
 * 通用发信（notify.cjs 任务通知复用）。返回 { ok, error?, skipped? }
 * 未配置 SMTP → { ok:false, skipped:'no-smtp' }（调用方静默跳过，不影响主流程）。
 */
async function sendMail(to, subject, text, override, html) {
  const email = String(to || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, status: 400, error: '收件邮箱格式不正确' };
  const conf = (override && normalizeConf(override)) || smtpConf();
  if (!conf) return { ok: false, skipped: 'no-smtp' };
  try {
    await smtpSend({ conf, to: email, subject, text, html });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 中台「邮件服务」页的测试发信：可用页面上**尚未保存**的表单值直接试发。
 * override 里 pass 为空时回退到已保存的授权码（页面脱敏回显不会带回密码）。
 */
async function sendTestMail(rawTo, override = {}) {
  const to = String(rawTo || '').trim();
  if (!EMAIL_RE.test(to)) return { ok: false, status: 400, error: '请填写正确的收件邮箱' };
  let conf = null;
  if (override && Object.keys(override).length) {
    const merged = { ...override };
    if (!merged.pass) merged.pass = (confFromDb() || confFromEnv() || {}).pass;
    conf = normalizeConf(merged);
  }
  if (!conf) conf = smtpConf();
  if (!conf) return { ok: false, status: 400, error: '邮件服务未配置完整（服务器地址 / 账号 / 授权码）' };
  const text = `这是一封来自 pickai.work 的测试邮件。\n\n收到它说明邮件服务已配置成功，注册验证码与任务通知都可以正常发出。\n\n发信服务器：${conf.host}:${conf.port}`;
  try {
    await smtpSend({ conf, to, subject: 'pickai.work 邮件服务测试', text });
  } catch (e) {
    return { ok: false, status: 502, error: `测试邮件发送失败：${e.message}` };
  }
  return { ok: true, message: '测试邮件已发出，请查收（注意垃圾邮件箱）' };
}

/**
 * 仅供测试：同进程取回某邮箱当前有效验证码。
 * 场景：中台已配置 SMTP 后，sendCode 走真实发信、不再返回 devCode，
 * 同进程测试无法拿到明文码 → 用它兜底。
 * ⚠️ 不对外暴露为 HTTP 接口；跨进程/HTTP 场景取不到（验证码仅存本进程内存）。
 */
function peekCode(rawEmail, purpose = 'register') {
  const rec = store.get(storeKey(String(rawEmail || '').trim().toLowerCase(), normPurpose(purpose)));
  return rec && rec.exp > Date.now() ? rec.code : null;
}

/**
 * 批量校验并消费（**全对才消费**）。用途：一次操作涉及多个收件人（如批量把多个账号加入 AI 测试组），
 * 逐个账号各填一个验证码 —— 若其中一个错，不能把其余正确的码一起烧掉，故先整体只读校验、再统一消费。
 * @param {Array<{email:string, code:string}>} items
 * @returns {{ok:true} | {ok:false, status:number, error:string}}
 */
function verifyCodes(items, purpose = 'register') {
  const list = Array.isArray(items) ? items.filter((x) => x && String(x.email || '').trim()) : [];
  if (!list.length) return { ok: false, status: 400, error: '请先获取邮箱验证码' };
  const pur = normPurpose(purpose);
  const norm = list.map((x) => ({ email: String(x.email).trim().toLowerCase(), code: String(x.code == null ? '' : x.code).trim() }));
  // 第一阶段：只读校验（不消费）
  for (const it of norm) {
    const rec = store.get(storeKey(it.email, pur));
    if (!rec) return { ok: false, status: 400, error: `请先获取 ${it.email} 的邮箱验证码` };
    if (Date.now() > rec.exp) { store.delete(storeKey(it.email, pur)); return { ok: false, status: 400, error: `${it.email} 的验证码已过期，请重新获取` }; }
    if (String(rec.code) !== it.code) {
      rec.attempts += 1;
      if (rec.attempts > MAX_ATTEMPTS) store.delete(storeKey(it.email, pur));
      return { ok: false, status: 400, error: `${it.email} 的验证码不正确` };
    }
  }
  // 第二阶段：全部通过 → 一次性消费
  for (const it of norm) store.delete(storeKey(it.email, pur));
  return { ok: true };
}

/** 校验并消费验证码（一次性）。purpose 必须与发码时一致，否则查不到记录 */
function verifyCode(rawEmail, rawCode, purpose = 'register') {
  const email = String(rawEmail || '').trim().toLowerCase();
  const code = String(rawCode || '').trim();
  const key = storeKey(email, normPurpose(purpose));
  const rec = store.get(key);
  if (!rec) return { ok: false, status: 400, error: '请先获取邮箱验证码' };
  if (Date.now() > rec.exp) { store.delete(key); return { ok: false, status: 400, error: '验证码已过期，请重新获取' }; }
  rec.attempts += 1;
  if (rec.attempts > MAX_ATTEMPTS) { store.delete(key); return { ok: false, status: 429, error: '尝试次数过多，请重新获取验证码' }; }
  if (rec.code !== code) return { ok: false, status: 400, error: '验证码不正确' };
  store.delete(key); // 一次性
  return { ok: true };
}

module.exports = {
  sendCode, verifyCode, verifyCodes, sendMail, sendTestMail, peekCode,
  isSmtpConfigured, smtpSource, normalizeConf, EMAIL_RE,
};
