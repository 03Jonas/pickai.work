/**
 * JAI-work · 邮件模板引擎
 * 三类可配置邮件：verify_code（邮箱验证码）/ task_done（任务完成）/ task_failed（任务失败）。
 * - 模板正文是纯文本多行，支持占位符 {{var}}；**{{code}} 单独成行**时渲染为灰底大字验证码块（含有效期小字）。
 * - HTML 外壳固定（横幅渐变 + 白卡片 + 底部 logo/版权），样式取自截图规范（Epic 风格）。
 * - db.mail_templates 只存管理员改过的版本；无存档 → 用 DEFAULTS。恢复默认 = 删行。
 */
const db = require('./db.cjs');

const DEFAULTS = {
  verify_code: {
    subject: 'JAI-work 邮箱验证码',
    body: [
      '{{user}}，您好：',
      '',
      '请输入这个 6 位代码，以验证您的身份：',
      '{{code}}',
      '如果您没有请求这个代码，请忽略本邮件。',
      '',
      '感谢您！',
      'JAI-work 团队',
    ].join('\n'),
    placeholders: '{{user}} {{code}}',
  },
  task_done: {
    subject: '【JAI-work】「{{project_name}}」已生成，等待验收',
    body: [
      '{{user}}，您好：',
      '',
      '{{detail}}',
      '下一步：登录 JAI-work，打开预览确认效果没问题后点「验收」，即可下载部署包。',
      '',
      '感谢您！',
      'JAI-work 团队',
    ].join('\n'),
    placeholders: '{{user}} {{project_name}} {{detail}}',
  },
  task_failed: {
    subject: '【JAI-work】「{{project_name}}」构建失败',
    body: [
      '{{user}}，您好：',
      '',
      '{{detail}}',
      '你可以登录 JAI-work，在「我的应用」里查看详情并一键重试。',
      '',
      '感谢您！',
      'JAI-work 团队',
    ].join('\n'),
    placeholders: '{{user}} {{project_name}} {{detail}}',
  },
};

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 变量替换（值先转义，避免模板注入 HTML） */
function applyVars(line, vars) {
  return line.replace(/\{\{(\w+)\}\}/g, (_, k) => escapeHtml((vars || {})[k] == null ? '' : vars[k]));
}

/** 横幅渐变（近似截图：靛蓝 → 紫，135°） */
const BANNER = 'linear-gradient(135deg, #4F6EF7 0%, #7B5CF0 100%)';

/** 外壳：横幅 + 白卡片 + 底部 logo/版权。logo 取品牌配置（base64 → data URI），无则用文字标。 */
function shell(innerHtml) {
  const brand = db.getBrandSettings ? db.getBrandSettings() : {};
  const logo = brand.logo || '';
  const brandTitle = escapeHtml(brand.console_browser_title || brand.title || 'JAI·work');
  const logoHtml = logo
    ? `<img src="data:${/data:image/.test(logo) ? '' : 'image/png;base64,'}${logo}" alt="${brandTitle}" style="width:52px;height:auto;display:block;margin:0 auto;" />`
    : `<div style="width:52px;height:52px;line-height:52px;margin:0 auto;background:#1F2937;border-radius:10px;color:#fff;font:bold 16px Arial;text-align:center;">JAI</div>`;
  const year = new Date().getFullYear();
  const copyright = escapeHtml(brand.company_name || `© ${year} ${brandTitle} 保留所有权利`);
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#F0F2F5;">
<div style="max-width:640px;margin:0 auto;background:#F0F2F5;">
  <div style="height:72px;background:${BANNER};"></div>
  <div style="background:#ffffff;margin:0 32px;padding:40px 40px 32px;">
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

/** 取生效模板：DB 存档优先，缺省回退默认 */
function resolveTemplate(key) {
  const def = DEFAULTS[key];
  if (!def) return null;
  const row = db.getMailTemplate ? db.getMailTemplate(key) : null;
  return { subject: (row && row.subject) || def.subject, body: (row && row.body) || def.body, placeholders: def.placeholders };
}

/** 渲染某类邮件 → { subject, html, text }（text 为纯文本兜底/存档用） */
function renderMail(key, vars = {}) {
  const tpl = resolveTemplate(key);
  if (!tpl) return null;
  const subject = applyVars(tpl.subject, vars).replace(/&[a-z]+;/g, (m) => m); // subject 变量已转义，保持
  const codeNote = vars.code_note || '';
  const bodyHtml = renderBody(tpl.body, vars, codeNote);
  return { subject, html: shell(bodyHtml), text: String(tpl.body).split('\n').map((l) => applyVars(l, vars)).join('\n') };
}

// ---- CRUD（db 层委托，避免 admin-api 直接碰表）----
function listMailTemplates() {
  return Object.keys(DEFAULTS).map((key) => {
    const row = db.getMailTemplate(key);
    return {
      key,
      subject: (row && row.subject) || DEFAULTS[key].subject,
      body: (row && row.body) || DEFAULTS[key].body,
      placeholders: DEFAULTS[key].placeholders,
      customized: !!row,
    };
  });
}

function saveMailTemplate(key, { subject, body } = {}) {
  const def = DEFAULTS[key];
  if (!def) return { ok: false, status: 404, error: '邮件模板不存在' };
  const sub = String(subject || '').trim();
  const bodyText = String(body || '');
  if (!sub) return { ok: false, status: 400, error: '邮件主题必填' };
  if (!bodyText.trim()) return { ok: false, status: 400, error: '邮件正文必填' };
  if (bodyText.length > 64 * 1024) return { ok: false, status: 400, error: '邮件正文超限（上限 64KB）' };
  db.saveMailTemplate(key, sub, bodyText);
  return { ok: true };
}

function resetMailTemplate(key) {
  if (!DEFAULTS[key]) return { ok: false, status: 404, error: '邮件模板不存在' };
  db.deleteMailTemplate(key);
  return { ok: true };
}

module.exports = { renderMail, listMailTemplates, saveMailTemplate, resetMailTemplate, DEFAULTS };
