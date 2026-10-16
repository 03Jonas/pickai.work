/**
 * pickai.work · 邮件模板引擎
 * 三类可配置邮件：verify_code（邮箱验证码）/ task_done（任务完成）/ task_failed（任务失败）。
 * - 模板正文是纯文本多行，支持占位符 {{var}}；**{{code}} 单独成行**时渲染为灰底大字验证码块（含有效期小字）。
 * - HTML 外壳固定（横幅渐变 + 白卡片 + 底部 logo/版权），样式取自截图规范（Epic 风格）。
 * - db.mail_templates 只存管理员改过的版本；无存档 → 用 DEFAULTS。恢复默认 = 删行。
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');

/**
 * 内置默认模板（**多语言**）：每个 key 有 zh / en 两套 {subject, body}。
 * 2026-10-11 起支持中英双语 —— 发送时按「收件人语言（可识别时）→ 默认发送语言」选择对应版本；
 * db.mail_templates 按 (key, lang) 存管理员自定义版本，无存档 → 用这里的默认。
 */
const LANGS = ['zh', 'en'];
const LANG_LABEL = { zh: '中文', en: 'English' };

const DEFAULTS = {
  verify_code: {
    placeholders: '{{user}} {{code}}',
    zh: {
      subject: 'pickai.work 邮箱验证码',
      body: [
        '{{user}}，您好：',
        '',
        '请输入这个 6 位代码，以验证您的身份：',
        '{{code}}',
        '如果您没有请求这个代码，请忽略本邮件。',
        '',
        '感谢您！',
        'pickai.work 团队',
      ].join('\n'),
    },
    en: {
      subject: 'pickai.work verification code',
      body: [
        'Hi {{user}},',
        '',
        'Enter this 6-digit code to verify your identity:',
        '{{code}}',
        "If you didn't request this code, you can safely ignore this email.",
        '',
        'Thanks,',
        'The pickai.work Team',
      ].join('\n'),
    },
  },
  task_done: {
    placeholders: '{{user}} {{project_name}} {{detail}}',
    zh: {
      subject: '【pickai.work】「{{project_name}}」已生成，等待验收',
      body: [
        '{{user}}，您好：',
        '',
        '{{detail}}',
        '下一步：登录 pickai.work，打开预览确认效果没问题后点「验收」，即可下载部署包。',
        '',
        '感谢您！',
        'pickai.work 团队',
      ].join('\n'),
    },
    en: {
      subject: '[pickai.work] "{{project_name}}" is ready for review',
      body: [
        'Hi {{user}},',
        '',
        '{{detail}}',
        'Next step: sign in to pickai.work, open the preview to confirm it looks right, then click "Accept" to download the deployment package.',
        '',
        'Thanks,',
        'The pickai.work Team',
      ].join('\n'),
    },
  },
  task_failed: {
    placeholders: '{{user}} {{project_name}} {{detail}}',
    zh: {
      subject: '【pickai.work】「{{project_name}}」构建失败',
      body: [
        '{{user}}，您好：',
        '',
        '{{detail}}',
        '你可以登录 pickai.work，在「我的应用」里查看详情并一键重试。',
        '',
        '感谢您！',
        'pickai.work 团队',
      ].join('\n'),
    },
    en: {
      subject: '[pickai.work] Build failed for "{{project_name}}"',
      body: [
        'Hi {{user}},',
        '',
        '{{detail}}',
        'You can sign in to pickai.work, open "My Apps" to see the details, and retry with one click.',
        '',
        'Thanks,',
        'The pickai.work Team',
      ].join('\n'),
    },
  },
};

/** 归一化语言码：只认 zh / en（其余返回 null，交由默认语言兜底） */
const normLang = (l) => {
  const v = String(l || '').trim().toLowerCase();
  return LANGS.includes(v) ? v : null;
};

/** 默认发送语言：读 mail_settings.mail_lang（中台「邮件服务」页配置），缺省/非法 → zh */
function defaultLang() {
  let s = {};
  try { s = db.getMailSettings ? db.getMailSettings() : {}; } catch { s = {}; }
  return normLang(s && s.mail_lang) || 'zh';
}

/** 该 (key, lang) 是否「有版本可用」：有自定义行 或 有内置默认 */
function hasTemplate(key, lang) {
  const def = DEFAULTS[key];
  if (!def) return false;
  if (db.getMailTemplate && db.getMailTemplate(key, lang)) return true;
  return !!def[lang];
}

/**
 * 选定发送语言：**收件人语言优先**（仅当该语言有版本可用），否则回落**默认发送语言**。
 * @param {string} recipientLang 收件人语言（zh/en/fr/ms/th…；无法识别传 null）
 * @param {string} key 模板 key
 */
function pickLang(recipientLang, key) {
  const want = normLang(recipientLang);
  if (want && hasTemplate(key, want)) return want;
  return defaultLang();
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 变量替换（值先转义，避免模板注入 HTML） */
function applyVars(line, vars) {
  return line.replace(/\{\{(\w+)\}\}/g, (_, k) => escapeHtml((vars || {})[k] == null ? '' : vars[k]));
}

/** 相对地址 → 绝对地址：邮件客户端不认相对路径，用「站点访问地址」拼全；已是 http(s) 原样返回 */
function absUrl(url, siteUrl) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  const base = String(siteUrl || '').trim().replace(/\/+$/, '');
  return base ? `${base}${u.startsWith('/') ? '' : '/'}${u}` : u;
}

const { UPLOADS_DIR, BG_DIR } = require('./paths.cjs');

const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

/** 本地图片 → data URI 内嵌。
 *  邮件客户端不认相对路径，而内网/本地部署时外链地址收件人根本访问不到（QQ/163 等外部邮箱尤甚），
 *  故把上传到 data/uploads（及 bg/ 内置资源）的图片直接读成 base64 内嵌进邮件 —— 不依赖站点可达性。
 *  非 /api/uploads/ 地址（http(s) 外链、data URI）原样返回；文件缺失也原样返回，由 absUrl 兜底。 */
function inlineLocalImage(url) {
  const u = String(url || '').trim();
  const m = /^\/api\/uploads\/([a-z0-9_.-]+)$/i.exec(u);
  if (!m) return u;
  const name = m[1];
  if (!/^[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp|svg)$/i.test(name)) return u;
  for (const dir of [UPLOADS_DIR, BG_DIR]) {
    const fp = path.join(dir, name);
    try {
      if (fs.existsSync(fp)) {
        const mime = IMG_MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
        return `data:${mime};base64,${fs.readFileSync(fp).toString('base64')}`;
      }
    } catch { /* 读失败 → 尝试下一个目录 */ }
  }
  return u;
}

/** 邮件图片地址解析：优先内嵌（本地图片），否则回退「站点访问地址」拼绝对链接 */
function resolveImg(url, siteUrl) {
  const inlined = inlineLocalImage(url);
  if (/^data:image\//i.test(inlined)) return inlined;
  return absUrl(inlined, siteUrl);
}

/** 外壳：Banner 图（可选）+ 白卡片 + 底部 logo/版权。
 *  样式配置存 mail_settings（mail_site_url / mail_banner_url / mail_logo_mode / mail_logo_url），
 *  每次发信实时读取 → 中台保存即对下一次发信生效。
 *  兼容性：图片一律 <img> 标签（Outlook 桌面端不支持 CSS 背景图），不用 data URI 存 Banner/Logo 外链。 */
function shell(innerHtml) {
  const brand = db.getBrandSettings ? db.getBrandSettings() : {};
  const mail = db.getMailSettings ? db.getMailSettings() : {};
  const siteUrl = String(mail.mail_site_url || '').trim();
  const brandTitle = escapeHtml(brand.console_browser_title || brand.title || 'pickai.work');
  const year = new Date().getFullYear();
  const copyright = escapeHtml(brand.company_name || `© ${year} ${brandTitle} 保留所有权利`);

  // 顶部 Banner：配置了图片才渲染（<img> 通栏，宽度收满卡片容器；未配置不显示任何横幅）
  const bannerUrl = resolveImg(mail.mail_banner_url, siteUrl);
  const bannerHtml = bannerUrl
    ? `<img src="${escapeHtml(bannerUrl)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;border-radius:10px 10px 0 0;" />`
    : '';

  // 底部 Logo：custom=邮件页自定义上传；否则跟随品牌管理的系统 Logo（历史为 base64 data URI）
  const logoSrc = mail.mail_logo_mode === 'custom'
    ? resolveImg(mail.mail_logo_url, siteUrl)
    : String(brand.logo || '');
  const logoHtml = logoSrc
    ? `<img src="${/data:image/.test(logoSrc) ? logoSrc : escapeHtml(logoSrc)}" alt="${brandTitle}" style="width:52px;height:auto;display:block;margin:0 auto;" />`
    : `<div style="width:52px;height:52px;line-height:52px;margin:0 auto;background:#1F2937;border-radius:10px;color:#fff;font:bold 16px Arial;text-align:center;">JAI</div>`;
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

/** 正文渲染：{{code}} 整行 → 灰底码块；{{var}} 替换；空行 → 段间距；其余 → 段落 */
function renderBody(bodyText, vars, codeNote) {
  const lines = String(bodyText || '').split('\n');
  const parts = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*\{\{code\}\}\s*$/.test(line)) {
      parts.push(
        `<div style="background:#F4F4F5;border-radius:8px;margin:22px 0;padding:20px 16px;text-align:center;">` +
        `<div style="font-size:34px;font-weight:700;letter-spacing:4px;color:#111;">${escapeHtml(vars.code || '')}</div>` +
        `<div style="font-size:13px;color:#555;margin-top:6px;">${escapeHtml(codeNote || '')}</div>` +
        `</div>`
      );
      continue;
    }
    if (!line.trim()) { parts.push(`<div style="height:14px;line-height:14px;">&nbsp;</div>`); continue; }
    // 占位符值内可能含换行（如任务明细 {{detail}}）→ 统一转 <br>
    parts.push(`<p style="margin:0 0 2px;font-size:15px;line-height:1.8;color:#222;">${applyVars(line, vars).replace(/\r?\n/g, '<br>')}</p>`);
  }
  return parts.join('');
}

/** 取生效模板（指定语言）：DB 存档优先，缺省回退该语言内置默认，再回退 zh */
function resolveTemplate(key, lang) {
  const def = DEFAULTS[key];
  if (!def) return null;
  const l = normLang(lang) || defaultLang();
  const row = db.getMailTemplate ? db.getMailTemplate(key, l) : null;
  const builtin = def[l] || def.zh;
  return { lang: l, subject: (row && row.subject) || builtin.subject, body: (row && row.body) || builtin.body, placeholders: def.placeholders };
}

/**
 * 渲染某类邮件 → { lang, subject, html, text }（text 为纯文本兜底/存档用）
 * @param {string} key 模板 key
 * @param {object} vars 占位符变量
 * @param {{lang?:string}} [opts] opts.lang = **收件人语言**（可选）；未传/不支持 → 用默认发送语言
 */
function renderMail(key, vars = {}, opts = {}) {
  const lang = pickLang(opts && opts.lang, key);
  const tpl = resolveTemplate(key, lang);
  if (!tpl) return null;
  const subject = applyVars(tpl.subject, vars).replace(/&[a-z]+;/g, (m) => m); // subject 变量已转义，保持
  const codeNote = vars.code_note || '';
  const bodyHtml = renderBody(tpl.body, vars, codeNote);
  return {
    lang: tpl.lang,
    subject,
    html: shell(bodyHtml),
    text: String(tpl.body).split('\n').map((l) => applyVars(l, vars)).join('\n'),
  };
}

/** 任意 HTML 片段套统一外壳（工单汇总等非模板邮件用） */
function renderFreeform(innerHtml, plainText) {
  return { html: shell(innerHtml), text: plainText || '' };
}

// ---- CRUD（db 层委托，避免 admin-api 直接碰表）----
/** 模板清单：每 key 含 zh / en 两套 variants（含是否已自定义）+ 占位符说明 */
function listMailTemplates() {
  return Object.keys(DEFAULTS).map((key) => {
    const def = DEFAULTS[key];
    const variants = {};
    let customized = false;
    for (const lang of LANGS) {
      const row = db.getMailTemplate ? db.getMailTemplate(key, lang) : null;
      const builtin = def[lang] || {};
      variants[lang] = {
        subject: (row && row.subject) || builtin.subject || '',
        body: (row && row.body) || builtin.body || '',
        customized: !!row,
      };
      if (row) customized = true;
    }
    return { key, placeholders: def.placeholders, variants, customized };
  });
}

/** 保存某模板的**指定语言**版本 {lang, subject, body} */
function saveMailTemplate(key, { lang, subject, body } = {}) {
  const def = DEFAULTS[key];
  if (!def) return { ok: false, status: 404, error: '邮件模板不存在' };
  const l = normLang(lang);
  if (!l) return { ok: false, status: 400, error: '语言需为 zh 或 en' };
  const sub = String(subject || '').trim();
  const bodyText = String(body || '');
  if (!sub) return { ok: false, status: 400, error: '邮件主题必填' };
  if (!bodyText.trim()) return { ok: false, status: 400, error: '邮件正文必填' };
  if (bodyText.length > 64 * 1024) return { ok: false, status: 400, error: '邮件正文超限（上限 64KB）' };
  db.saveMailTemplate(key, l, sub, bodyText);
  return { ok: true };
}

/** 恢复默认：给了 lang 只重置该语言版本；不给则重置该模板全部语言 */
function resetMailTemplate(key, { lang } = {}) {
  if (!DEFAULTS[key]) return { ok: false, status: 404, error: '邮件模板不存在' };
  db.deleteMailTemplate(key, normLang(lang) || null);
  return { ok: true };
}

module.exports = {
  renderMail, renderFreeform, listMailTemplates, saveMailTemplate, resetMailTemplate,
  DEFAULTS, LANGS, LANG_LABEL, defaultLang, pickLang,
};
