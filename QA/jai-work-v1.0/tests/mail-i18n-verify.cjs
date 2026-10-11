#!/usr/bin/env node
/**
 * 一次性回归验证：邮件模板多语言（中英双语 + 默认发送语言）（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/mail-i18n-verify.cjs
 *
 * 需求：中台「邮件服务 → 邮件模板」提供**中英文两套**模板，并可配置**默认发送语言**；
 *      发信时按「收件人语言（可识别时）→ 默认发送语言」自动选择对应语言版本。
 *
 * 覆盖：
 *  A. 模块层（mail-template.cjs）
 *     ① 内置默认中英双语（主题/正文语言不同）② 默认发送语言生效
 *     ③ 收件人语言优先于默认语言 ④ 不支持的语言回落默认语言
 *     ⑤ 自定义模板按语言隔离 + 恢复默认回到内置 ⑥ 清单结构（每 key zh/en variants）
 *  B. 接口层（临时服务）：GET 清单含 langs/defaultLang/variants；保存指定语言；改默认语言；重置
 *  测试前快照 mail_settings / mail_templates，结束原样还原（不污染真实配置）。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const mailTpl = require(path.join(ROOT, 'server/mail-template.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const PORT = Number(process.env.VERIFY_PORT || 3202);
const API = `http://127.0.0.1:${PORT}/api`;
const TS = Date.now().toString(36);
const ADMIN = `t_maili18n_${TS}`;
const PWD = 'Passw0rd123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

let mailSnap = null; let tplSnap = null;
function restoreAll() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM console_accounts WHERE username = ?').run(ADMIN); } catch { /* ignore */ }
  try { if (tplSnap) snap.restore(db.db, 'mail_templates', tplSnap); } catch { /* ignore */ }
  try { if (mailSnap) snap.restore(db.db, 'mail_settings', mailSnap); } catch { /* ignore */ }
  tplSnap = null; mailSnap = null;
}

const setDefaultLang = (l) => db.saveMailSettings({ mail_lang: l });

(async () => {
  mailSnap = snap.snapshot(db.db, 'mail_settings');
  tplSnap = snap.snapshot(db.db, 'mail_templates');
  db.db.prepare('DELETE FROM mail_templates').run(); // 从内置默认出发

  console.log('== A. 模块层：双语渲染与语言选择 ==');
  // ① 内置默认中英双语
  const zh1 = mailTpl.renderMail('verify_code', { user: 'Tom', code: '123456' });
  const en1 = mailTpl.renderMail('verify_code', { user: 'Tom', code: '123456' }, { lang: 'en' });
  check('① 默认（zh）主题为中文', /验证码/.test(zh1.subject) && zh1.lang === 'zh', zh1.subject);
  check('① 指定 en → 主题为英文', /verification code/i.test(en1.subject) && en1.lang === 'en', en1.subject);
  check('① 中英正文语言不同', /您好/.test(zh1.text) && /Hi Tom/.test(en1.text), `${zh1.text.slice(0, 12)} | ${en1.text.slice(0, 12)}`);

  // ② 默认发送语言生效（无收件人语言时）
  setDefaultLang('en');
  const en2 = mailTpl.renderMail('task_done', { user: 'Tom', project_name: 'P', detail: 'D' });
  check('② 默认语言=en → 未传 lang 时用英文', en2.lang === 'en' && /ready for review/i.test(en2.subject), en2.subject);
  setDefaultLang('zh');
  const zh2 = mailTpl.renderMail('task_done', { user: 'Tom', project_name: 'P', detail: 'D' });
  check('② 默认语言=zh → 未传 lang 时用中文', zh2.lang === 'zh', zh2.subject);

  // ③ 收件人语言优先于默认语言
  setDefaultLang('zh');
  const en3 = mailTpl.renderMail('task_failed', { user: 'Tom', project_name: 'P', detail: 'D' }, { lang: 'en' });
  check('③ 默认 zh + 收件人 en → 用英文', en3.lang === 'en' && /Build failed/i.test(en3.subject), en3.subject);

  // ④ 不支持的语言（fr/ms/th）→ 回落默认语言
  setDefaultLang('en');
  const fr = mailTpl.renderMail('verify_code', { user: 'T', code: '1' }, { lang: 'fr' });
  check('④ 收件人 fr（无该语言版本）→ 回落默认语言 en', fr.lang === 'en', fr.lang);
  setDefaultLang('zh');

  // ⑤ 自定义模板按语言隔离 + 恢复默认
  const saveEn = mailTpl.saveMailTemplate('verify_code', { lang: 'en', subject: 'CUSTOM EN', body: 'Hi {{user}}\n{{code}}' });
  check('⑤ 保存 en 版本成功', saveEn.ok === true, JSON.stringify(saveEn));
  const en4 = mailTpl.renderMail('verify_code', { user: 'T', code: '9' }, { lang: 'en' });
  const zh4 = mailTpl.renderMail('verify_code', { user: 'T', code: '9' });
  check('⑤ en 用自定义、zh 仍内置默认', en4.subject === 'CUSTOM EN' && /验证码/.test(zh4.subject), `${en4.subject} | ${zh4.subject}`);
  mailTpl.saveMailTemplate('verify_code', { lang: 'zh', subject: 'CUSTOM ZH', body: '你好 {{user}}\n{{code}}' });
  check('⑤ 保存 zh 版本不影响 en', mailTpl.renderMail('verify_code', { user: 'T', code: '9' }, { lang: 'en' }).subject === 'CUSTOM EN');
  const resetOne = mailTpl.resetMailTemplate('verify_code', { lang: 'en' });
  check('⑤ 仅重置 en → en 回内置、zh 自定义保留', resetOne.ok === true
    && /verification code/i.test(mailTpl.renderMail('verify_code', { user: 'T', code: '9' }, { lang: 'en' }).subject)
    && mailTpl.renderMail('verify_code', { user: 'T', code: '9' }).subject === 'CUSTOM ZH');
  const resetAll = mailTpl.resetMailTemplate('verify_code', {});
  check('⑤ 重置全部 → zh 也回内置', resetAll.ok === true
    && /验证码/.test(mailTpl.renderMail('verify_code', { user: 'T', code: '9' }).subject));

  // ⑥ 清单结构
  const list = mailTpl.listMailTemplates();
  const vc = list.find((x) => x.key === 'verify_code');
  check('⑥ 清单每 key 含 zh/en variants', list.length === 3 && vc && vc.variants.zh && vc.variants.en
    && typeof vc.variants.zh.subject === 'string' && typeof vc.variants.en.subject === 'string');
  check('⑥ 语言常量 = zh/en', JSON.stringify(mailTpl.LANGS) === JSON.stringify(['zh', 'en']));

  // 参数校验
  const bad = mailTpl.saveMailTemplate('verify_code', { lang: 'de', subject: 'x', body: 'y' });
  check('⑥ 非法语言 → 400', bad.ok === false && bad.status === 400, JSON.stringify(bad));

  console.log('== B. 接口层：清单 / 保存指定语言 / 默认语言 / 重置 ==');
  db.saveConsoleAccount({
    id: `c_maili18n_${TS}`, username: ADMIN, nickname: ADMIN, email: `${ADMIN}@test.local`,
    password_hash: auth.hashPassword(PWD), status: 'active', created_at: new Date().toISOString(),
  });
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_CAPTCHA_DEV: '1', JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { restoreAll(); console.log(`\n邮件多语言验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  let TOKEN = '';
  const cap = await (await fetch(`${API}/auth/captcha`)).json();
  const lg = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN, password: PWD, captchaId: cap.id, captcha: cap.devText, scope: 'console' }),
  });
  TOKEN = (await lg.json().catch(() => ({}))).token || '';
  check('中台账号登录成功', !!TOKEN);
  const post = async (p, body) => {
    const res = await fetch(`${API}${p}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body || {}),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const get = async (p) => {
    const res = await fetch(`${API}${p}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  const g1 = await get('/admin/mail-templates');
  check('B1 清单含 langs + defaultLang + variants', g1.status === 200
    && JSON.stringify(g1.data.langs) === JSON.stringify(['zh', 'en'])
    && typeof g1.data.defaultLang === 'string'
    && !!g1.data.templates[0].variants.en, `${g1.status}`);

  const s1 = await post('/admin/mail-templates/verify_code', { lang: 'en', subject: 'API EN', body: 'Hi {{user}}\n{{code}}' });
  const enV = (s1.data.templates || []).find((x) => x.key === 'verify_code')?.variants?.en;
  const zhV = (s1.data.templates || []).find((x) => x.key === 'verify_code')?.variants?.zh;
  check('B2 保存 en 版本 → en 已自定义、zh 未自定义', s1.status === 200 && enV?.customized === true && enV?.subject === 'API EN' && zhV?.customized === false,
    JSON.stringify({ en: enV?.subject, zhCust: zhV?.customized }));

  const s2 = await post('/admin/mail', { settings: { mail_lang: 'en' } });
  check('B3 保存默认发送语言 en → 回显', s2.status === 200 && s2.data.settings?.mail_lang === 'en', JSON.stringify(s2.data.settings?.mail_lang));
  const g2 = await get('/admin/mail-templates');
  check('B3 清单 defaultLang 随之为 en', g2.data.defaultLang === 'en', g2.data.defaultLang);
  const r2 = mailTpl.renderMail('verify_code', { user: 'T', code: '7' });
  check('B3 默认语言 en → 无收件人语言时渲染英文', r2.lang === 'en' && r2.subject === 'API EN', r2.subject);

  const s3 = await post('/admin/mail-templates/verify_code/reset', { lang: 'en' });
  const enV2 = (s3.data.templates || []).find((x) => x.key === 'verify_code')?.variants?.en;
  check('B4 重置 en → 回内置默认', s3.status === 200 && enV2?.customized === false && /verification code/i.test(enV2?.subject || ''), enV2?.subject);

  restoreAll();
  console.log(`\n邮件多语言验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); restoreAll(); process.exit(1); });
