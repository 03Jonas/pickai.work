/**
 * pickai.work V2.0 · 终端平台 · 邮件服务（M4-07）
 *
 * 与 v1.0 中台邮件模块**同构**（零依赖 SMTP 客户端 / mail_settings 键值表 / (key,lang) 模板），
 * 但**完全独立**——终端要能独立部署，且发信身份是终端自己（不复用客户实例 SMTP）。
 *
 * 用途：到期通知（临期 / 宽限 / 锁定 / 续期确认）发给实例管理员。
 * 配置：mail_settings 表（key-value）；授权码用 secret-box 加密落库（与实例初始密码同源密钥）。
 * 模板：mail_templates 主键 (key, lang)，zh/en 两套；缺档时用本文件的内置默认兜底。
 *
 * ⚠️ 改本文件后需重启终端后端。
 */

const net = require('node:net');
const tls = require('node:tls');
const db = require('./db.cjs');
const box = require('./secret-box.cjs');
const logger = require('./logger.cjs');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 配置白名单（key 与 v1.0 对齐，便于运维照搬） */
const MAIL_KEYS = [
  'mail_enabled', 'mail_host', 'mail_port', 'mail_user', 'mail_pass',
  'mail_from', 'mail_from_name', 'mail_secure',
  // 邮件品牌样式（2026-10-14 与 v1.0 中台同款）：站点访问地址 + 顶部 Banner + 底部 Logo 模式
  'mail_site_url', 'mail_banner_url', 'mail_logo_mode', 'mail_logo_url',
  'mail_lang',            // 默认发送语言 zh / en
];
/** 需要加密落库的字段 */
const SECRET_KEYS = ['mail_pass'];

/** 到期通知模板 key（4 个，对应设计说明 §5.5 的四个触发点） */
const TEMPLATE_KEYS = ['license_expiring', 'license_grace', 'license_locked', 'license_renewed'];
const TEMPLATE_LANGS = ['zh', 'en'];

const DEFAULT_TEMPLATES = {
  license_expiring: {
    zh: {
      subject: '【pickai.work】授权即将到期（剩余 {daysLeft} 天）',
      body: '实例「{instanceName}」的授权将于 {expiresAt} 到期，剩余 {daysLeft} 天。\n\n请在到期前完成续期，以免影响正常使用。续期后实例会自动恢复，无需重装、数据不受影响。',
    },
    en: {
      subject: '[pickai.work] License expiring soon ({daysLeft} days left)',
      body: 'The license for instance "{instanceName}" will expire on {expiresAt} ({daysLeft} days left).\n\nPlease renew before it expires to avoid interruption. After renewal the instance recovers automatically — no reinstall, no data loss.',
    },
  },
  license_grace: {
    zh: {
      subject: '【pickai.work】授权已到期（宽限期 {graceDays} 天）',
      body: '实例「{instanceName}」的授权已于 {expiresAt} 到期，当前处于宽限期（{graceDays} 天）。\n\n宽限期内可登录查看，但无法新建项目或生成内容。请尽快办理续期。',
    },
    en: {
      subject: '[pickai.work] License expired (grace period {graceDays} days)',
      body: 'The license for instance "{instanceName}" expired on {expiresAt} and is now in the grace period ({graceDays} days).\n\nYou can still sign in and view data, but cannot create projects or generate content. Please renew as soon as possible.',
    },
  },
  license_locked: {
    zh: {
      subject: '【pickai.work】授权已到期并停止服务',
      body: '实例「{instanceName}」的授权已于 {expiresAt} 到期，且宽限期（{graceDays} 天）已满，登录已被拒绝。\n\n服务仍在运行、数据完好无损；续期后立即恢复。请尽快联系平台办理续期。',
    },
    en: {
      subject: '[pickai.work] License expired — sign-in disabled',
      body: 'The license for instance "{instanceName}" expired on {expiresAt} and the grace period ({graceDays} days) has ended. Sign-in is now disabled.\n\nThe service keeps running and your data is intact; it recovers immediately after renewal. Please contact the platform to renew.',
    },
  },
  license_renewed: {
    zh: {
      subject: '【pickai.work】授权已续期至 {expiresAt}',
      body: '实例「{instanceName}」的授权已成功续期，新到期日：{expiresAt}。\n\n无需任何操作，实例将在下次心跳时自动取得新授权并立即恢复。',
    },
    en: {
      subject: '[pickai.work] License renewed to {expiresAt}',
      body: 'The license for instance "{instanceName}" has been renewed. New expiry: {expiresAt}.\n\nNo action needed — the instance picks up the new license on its next heartbeat and recovers immediately.',
    },
  },
};

// ---------------------------------------------------------------------------
// 配置读写
// ---------------------------------------------------------------------------
function getConfig() {
  const s = db.getMailSettings();
  const out = {};
  for (const k of MAIL_KEYS) out[k] = s[k] === undefined ? '' : s[k];
  out.mail_pass = s.mail_pass ? (box.decrypt(s.mail_pass) || '') : '';
  return out;
}

/** 对外（前端）配置：授权码不回传，只回「是否已设置」 */
function publicConfig() {
  const c = getConfig();
  const out = { ...c, mail_pass: '', mail_pass_set: !!c.mail_pass };
  out.configured = isConfigured(c);
  return out;
}

function saveConfig(patch = {}) {
  for (const k of MAIL_KEYS) {
    if (patch[k] === undefined) continue;
    const v = patch[k] === null ? '' : String(patch[k]);
    if (SECRET_KEYS.includes(k)) {
      if (!v) continue;                       // 空 = 不修改（页面脱敏回显不带回密码）
      db.setMailSetting(k, box.encrypt(v));
      continue;
    }
    db.setMailSetting(k, v);
  }
  return { ok: true, config: publicConfig() };
}

function normalizeConf(c) {
  const host = String(c.mail_host || '').trim();
  const user = String(c.mail_user || '').trim();
  const pass = String(c.mail_pass || '').trim();
  if (!host || !user || !pass) return null;
  return {
    host,
    port: parseInt(c.mail_port, 10) || 465,
    user,
    pass,
    from: String(c.mail_from || '').trim() || user,
    fromName: String(c.mail_from_name || '').trim() || 'pickai.work',
    tls: c.mail_secure !== '0' && c.mail_secure !== false,
    lang: c.mail_lang === 'en' ? 'en' : 'zh',
  };
}

function isConfigured(cfg) {
  const c = cfg || getConfig();
  if (c.mail_enabled === '0') return false;
  return !!normalizeConf(c);
}

/** 配置来源说明（前端提示用） */
function configHint() {
  const c = getConfig();
  return {
    configured: isConfigured(c),
    enabled: c.mail_enabled !== '0',
    host: c.mail_host || '',
    from: c.mail_from || c.mail_user || '',
    lang: c.mail_lang === 'en' ? 'en' : 'zh',
  };
}

// ---------------------------------------------------------------------------
// 极简 SMTP 客户端（与 v1.0 email-code.cjs 同实现：命令-响应状态机）
// ---------------------------------------------------------------------------
function smtpSend({ conf, to, subject, text, html }) {
  return new Promise((resolve, reject) => {
    const factory = conf.tls
      ? (cb) => tls.connect({ host: conf.host, port: conf.port, servername: conf.host }, cb)
      : (cb) => net.connect({ host: conf.host, port: conf.port }, cb);
    let sock;
    try { sock = factory(() => {}); } catch (e) { return reject(e); }
    sock.setTimeout(15000, () => { sock.destroy(); reject(new Error('SMTP 连接超时')); });

    let buf = '';
    let step = 0;
    const fail = (e) => { try { sock.destroy(); } catch { /* ignore */ } reject(e instanceof Error ? e : new Error(String(e))); };
    const send = (data) => sock.write(data + '\r\n');
    const b64 = (s) => Buffer.from(s).toString('base64');
    const finish = () => { try { sock.destroy(); } catch { /* ignore */ } resolve(); };

    const payload = () => {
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
      return `${head}\r\n\r\n${body}\r\n.`;
    };

    const steps = [
      { key: 'greet', expect: '220' },
      { key: 'ehlo', expect: '250', data: () => 'EHLO jai-term' },
      { key: 'auth1', expect: '334', data: () => 'AUTH LOGIN' },
      { key: 'auth2', expect: '334', data: () => b64(conf.user) },
      { key: 'auth3', expect: '235', data: () => b64(conf.pass) },
      { key: 'mail', expect: '250', data: () => `MAIL FROM:<${conf.from}>` },
      { key: 'rcpt', expect: '250', data: () => `RCPT TO:<${to}>` },
      { key: 'data', expect: '354', data: () => 'DATA' },
      { key: 'body', expect: '250', data: () => payload() },
      { key: 'quit', expect: '221', data: () => 'QUIT', done: true },
    ];

    const readResp = () => {
      let m;
      while ((m = /^(\d{3})[- ]/.exec(buf))) {
        const idx = buf.indexOf('\r\n');
        if (idx === -1) return null;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (line[3] === ' ') return { code: m[1], line };
      }
      return null;
    };

    sock.on('data', (d) => {
      buf += d.toString('utf8');
      const resp = readResp();
      if (!resp) return;
      const cur = steps[step];
      if (!cur) return finish();
      if (resp.code !== cur.expect) return fail(new Error(`SMTP ${cur.key} 响应异常：${resp.code} ${resp.line}`));
      step += 1;
      const next = steps[step];
      if (!next || cur.done) return finish();
      send(typeof next.data === 'function' ? next.data() : next.data);
    });
    sock.on('error', fail);
    sock.on('close', () => { if (step < steps.length) fail(new Error('SMTP 连接被提前关闭')); });
  });
}

/** 发信（overall：未配置 → { ok:false, skipped:'no-smtp' }，调用方决定留痕方式） */
async function sendMail(to, subject, text, { html, override } = {}) {
  const addr = String(to || '').trim().toLowerCase();
  if (!EMAIL_RE.test(addr)) return { ok: false, error: '收件邮箱格式不正确' };
  let conf = null;
  if (override && Object.keys(override).length) {
    const merged = { ...override };
    if (!merged.mail_pass) merged.mail_pass = getConfig().mail_pass;
    conf = normalizeConf(merged);
  }
  if (!conf) conf = normalizeConf(getConfig());
  if (!conf) return { ok: false, skipped: 'no-smtp', error: '邮件服务未配置' };
  try {
    await smtpSend({ conf, to: addr, subject, text, html });
    return { ok: true };
  } catch (e) {
    logger.warn('终端发信失败', { to: addr, err: String((e && e.message) || e) });
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function sendTest(rawTo, override = {}) {
  const to = String(rawTo || '').trim();
  if (!EMAIL_RE.test(to)) return { ok: false, status: 400, error: '请填写正确的收件邮箱' };
  const text = '这是一封来自 pickai.work 终端管理平台的测试邮件。\n\n收到它说明到期通知的邮件通道已配置成功。';
  const r = await sendMail(to, 'pickai.work 终端平台 · 邮件服务测试', text, { override });
  if (r.ok) return { ok: true, message: '测试邮件已发出，请查收（注意垃圾邮件箱）' };
  if (r.skipped === 'no-smtp') return { ok: false, status: 400, error: '邮件服务未配置完整（服务器 / 账号 / 授权码）' };
  return { ok: false, status: 502, error: `测试邮件发送失败：${r.error}` };
}

// ---------------------------------------------------------------------------
// 邮件品牌样式（HTML 外壳）· 与 v1.0 中台 mail-template.cjs 的 shell 同构
//   兼容性口径一致：图片一律 <img>（Outlook 桌面端不支持 CSS 背景图）；相对地址用「站点访问地址」拼绝对
//   样式配置存 mail_settings，**每次发信实时读取** → 保存即对下一次发信生效
// ---------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 相对地址 → 绝对地址（邮件客户端不认相对路径） */
function absUrl(url, siteUrl) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  const base = String(siteUrl || '').trim().replace(/\/+$/, '');
  return base ? `${base}${u.startsWith('/') ? '' : '/'}${u}` : u;
}

/** data URI 原样返回，其余拼绝对地址 */
function resolveImg(url, siteUrl) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^data:image\//i.test(u)) return u;
  return absUrl(u, siteUrl);
}

/** 正文渲染：`{var}` 替换；空行 → 段间距；其余 → 段落 */
function renderBody(bodyText, vars = {}) {
  const lines = String(bodyText || '').split('\n');
  const parts = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { parts.push('<div style="height:14px;line-height:14px;">&nbsp;</div>'); continue; }
    const filled = line.replace(/\{(\w+)\}/g, (_, k) => escapeHtml(vars[k] == null ? '' : vars[k]));
    parts.push(`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">${filled.replace(/\r?\n/g, '<br>')}</p>`);
  }
  return parts.join('');
}

/** 站点访问地址：优先「邮件品牌样式」里配的，缺省回落终端自身对外地址 */
function siteUrlOf(cfg) {
  const configured = String((cfg || {}).mail_site_url || '').trim();
  if (configured) return configured;
  try { return require('./config.cjs').publicBaseUrl(); } catch { return ''; }
}

/**
 * 外壳：Banner（可选）+ 白卡片 + 底部 Logo/版权。
 * 底部 Logo 的「跟随品牌」= 终端品牌信息页里的**系统 Logo**（brand_default.terminal_logo）。
 */
function shell(innerHtml) {
  const mail = getConfig();
  const brand = db.getBrandDefault ? db.getBrandDefault() : {};
  const siteUrl = siteUrlOf(mail);
  const brandTitle = escapeHtml(brand.terminal_page_title || 'pickai.work 终端管理平台');
  const year = new Date().getFullYear();
  const copyright = escapeHtml(brand.terminal_copyright || `© ${year} ${brandTitle} 保留所有权利`);

  const bannerUrl = resolveImg(mail.mail_banner_url, siteUrl);
  const bannerHtml = bannerUrl
    ? `<img src="${escapeHtml(bannerUrl)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;border-radius:10px 10px 0 0;" />`
    : '';

  const logoSrc = mail.mail_logo_mode === 'custom'
    ? resolveImg(mail.mail_logo_url, siteUrl)
    : String(brand.terminal_logo || '');
  const logoHtml = logoSrc
    ? `<img src="${/^data:image/.test(logoSrc) ? logoSrc : escapeHtml(logoSrc)}" alt="${brandTitle}" style="width:52px;height:auto;display:block;margin:0 auto;" />`
    : '<div style="width:52px;height:52px;line-height:52px;margin:0 auto;background:#1F2937;border-radius:10px;color:#fff;font:bold 16px Arial;text-align:center;">JAI</div>';

  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#F0F2F5;">
<div style="max-width:640px;margin:0 auto;background:#F0F2F5;">
  ${bannerHtml ? `<div style="padding:24px 20px 0;">${bannerHtml}</div>` : ''}
  <div style="background:#ffffff;margin:0 32px;padding:40px 40px 32px;${bannerHtml ? 'border-radius:0 0 10px 10px;' : ''}">
    ${innerHtml}
  </div>
  <div style="padding:28px 0 20px;text-align:center;background:#F0F2F5;">
    ${logoHtml}
    <div style="color:#9AA0A6;font-size:11px;line-height:1.7;padding:10px 40px 0;">${copyright}</div>
  </div>
</div>
</body></html>`;
}

// ---------------------------------------------------------------------------
// 模板（内置默认 + 库覆盖；占位符 {key}）
// ---------------------------------------------------------------------------
function renderTemplate(key, lang, vars = {}) {
  const l = TEMPLATE_LANGS.includes(lang) ? lang : 'zh';
  const row = db.getMailTemplate(key, l);
  const base = (DEFAULT_TEMPLATES[key] && DEFAULT_TEMPLATES[key][l]) || { subject: key, body: '' };
  const subject = row && row.subject ? row.subject : base.subject;
  const body = row && row.body ? row.body : base.body;
  const fill = (s) => String(s).replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])));
  const filledBody = fill(body);
  return {
    subject: fill(subject),
    body: filledBody,
    text: filledBody,
    html: shell(renderBody(body, vars)),   // 品牌样式生效（Banner / Logo / 版权）
    lang: l,
    custom: !!row,
  };
}

/** 模板清单：**按 key 聚合**（每 key 含 zh/en 两套 variants + 是否已自定义），与中台前端结构一致 */
function listTemplates() {
  const rows = db.listMailTemplates();
  const saved = new Map(rows.map((r) => [`${r.key}|${r.lang}`, r]));
  return TEMPLATE_KEYS.map((key) => {
    const variants = {};
    let customized = false;
    for (const lang of TEMPLATE_LANGS) {
      const row = saved.get(`${key}|${lang}`);
      const def = DEFAULT_TEMPLATES[key][lang];
      const isCustom = !!(row && row.subject);
      variants[lang] = {
        subject: (row && row.subject) || def.subject,
        body: (row && row.body) || def.body,
        customized: isCustom,
      };
      if (isCustom) customized = true;
    }
    return { key, customized, variants, placeholders: ['instanceName', 'expiresAt', 'daysLeft', 'graceDays'] };
  });
}

function saveTemplate({ key, lang, subject, body }) {
  if (!TEMPLATE_KEYS.includes(String(key))) return { ok: false, status: 400, error: '未知的模板 key' };
  if (!TEMPLATE_LANGS.includes(String(lang))) return { ok: false, status: 400, error: '语言只支持 zh / en' };
  db.saveMailTemplate({ key, lang, subject, body });
  return { ok: true, templates: listTemplates() };
}

/** 恢复默认：lang 缺省 = 该 key 的**全部语言**一起恢复（与中台「恢复默认」一致） */
function resetTemplate(key, lang) {
  if (!TEMPLATE_KEYS.includes(String(key))) return { ok: false, status: 400, error: '未知的模板 key' };
  if (lang) {
    if (!TEMPLATE_LANGS.includes(String(lang))) return { ok: false, status: 400, error: '语言只支持 zh / en' };
    db.db.prepare('DELETE FROM mail_templates WHERE key = ? AND lang = ?').run(String(key), String(lang));
  } else {
    db.db.prepare('DELETE FROM mail_templates WHERE key = ?').run(String(key));
  }
  return { ok: true, templates: listTemplates() };
}

module.exports = {
  MAIL_KEYS, TEMPLATE_KEYS, TEMPLATE_LANGS, DEFAULT_TEMPLATES,
  getConfig, publicConfig, saveConfig, isConfigured, configHint, siteUrlOf,
  sendMail, sendTest, renderTemplate, listTemplates, saveTemplate, resetTemplate,
  shell, renderBody, escapeHtml, resolveImg,   // 邮件品牌样式外壳（发信 / 预览 / 测试共用）
};
