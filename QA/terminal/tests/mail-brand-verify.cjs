/**
 * pickai.work V2.0 · 终端邮件服务（品牌样式 + 到期通知模板）回归脚本 —— 可复跑
 *
 * 覆盖：
 *   · 邮件配置纳入 4 个品牌样式字段（mail_site_url / mail_banner_url / mail_logo_mode / mail_logo_url）
 *   · 模板清单为「按 key 聚合」形状（每 key 含 zh/en 两套 variants + 占位符说明）——与 v1.0 中台前端结构一致
 *   · 品牌图上传 → 返回可公开访问的 URL
 *   · 保存品牌样式 → **发信 HTML 真的带上 Banner/Logo/版权**（相对地址用站点地址拼绝对）
 *   · 占位符渲染 + 纯文本兜底
 *
 * 运行：node QA/terminal/tests/mail-brand-verify.cjs
 * 说明：脚本结束会把品牌样式恢复为空态（不留演示值）。
 */
const path = require('node:path');

// 终端管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const BASE = process.env.JAI_TERM_URL || 'http://127.0.0.1:3200';
const API = BASE + '/api/term';

const mail = require(path.join(TERM_DIR, 'mail.cjs'));

let pass = 0; const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}

// 1×1 透明 PNG（测试上传用）
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  const lg = await (await fetch(API + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASS }),
  })).json();
  if (!lg.token) { console.error('终端登录失败：' + JSON.stringify(lg)); process.exit(1); }
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + lg.token };
  const get = async (p) => (await fetch(API + p, { headers: H })).json();
  const post = async (p, b) => (await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b || {}) })).json();

  // ---------- ① 配置字段 ----------
  console.log('\n【邮件配置：品牌样式字段】');
  const m = await get('/mail');
  const c = m.config || {};
  const styleKeys = ['mail_site_url', 'mail_banner_url', 'mail_logo_mode', 'mail_logo_url'];
  ok(styleKeys.every((k) => k in c), '4 个品牌样式字段已纳入配置白名单（' + styleKeys.join('、') + '）');
  ok(c.mail_logo_mode === 'brand' || c.mail_logo_mode === '', 'Logo 模式默认「跟随品牌」（' + c.mail_logo_mode + '）');
  ok(c.mail_pass === '', '授权码不回传前端（mail_pass_set=' + c.mail_pass_set + '）');

  // ---------- ② 模板聚合形状 ----------
  console.log('\n【到期通知模板：按 key 聚合】');
  const tp = await get('/mail-templates');
  const list = tp.templates || [];
  ok(list.length === 4, '返回 4 个模板 key（' + list.map((x) => x.key).join('、') + '）');
  ok(!!list[0].variants, '每个 key 含 variants（不再是扁平 (key,lang) 列表）');
  ok(list.every((x) => x.variants.zh && x.variants.en && typeof x.variants.zh.subject === 'string'),
    '每 key 含 zh/en 两套 subject/body');
  ok(list.every((x) => Array.isArray(x.placeholders) && x.placeholders.length === 4),
    '带占位符说明（' + list[0].placeholders.join(' ') + '）');

  // ---------- ③ 品牌图上传 ----------
  console.log('\n【品牌图上传】');
  const up = await post('/brand/upload', { dataUrl: PNG });
  ok(!!up.url, '上传成功 → ' + (up.url || '（无 url）'));

  // ---------- ④ 保存品牌样式 → 发信 HTML 生效 ----------
  console.log('\n【品牌样式保存 → 发信 HTML 生效】');
  const sv = await post('/mail', {
    mail_site_url: 'https://term.example.com',
    mail_banner_url: up.url,
    mail_logo_mode: 'custom',
    mail_logo_url: up.url,
  });
  ok(sv.ok === true, '保存成功');

  const tpl = mail.renderTemplate('license_expiring', 'zh', {
    instanceName: 'X公司', expiresAt: '2026-12-31', daysLeft: 12, graceDays: 7,
  });
  ok(tpl.html.includes('https://term.example.com'), 'HTML 里的图片已拼成绝对地址（站点访问地址生效）');
  ok(tpl.html.includes('<!DOCTYPE html>') && tpl.html.includes('max-width:640px'), 'HTML 外壳结构正确（白卡片 + 页脚）');
  ok(tpl.html.includes('12') && tpl.subject.includes('12'), '占位符在标题与正文均被填充');
  ok(String(tpl.text).includes('12') && tpl.text.indexOf('<p') === -1, '纯文本兜底不含 HTML 标签');
  ok(tpl.html.includes('border-radius:10px 10px 0 0'), 'Banner 以 <img> 通栏渲染（Outlook 兼容口径）');

  // ---------- ⑤ 恢复 ----------
  console.log('\n【复原】');
  await post('/mail', { mail_site_url: '', mail_banner_url: '', mail_logo_mode: 'brand', mail_logo_url: '' });
  const after = await get('/mail');
  ok(!after.config.mail_banner_url && !after.config.mail_site_url && after.config.mail_logo_mode === 'brand',
    '演示值已清空（配置回到空态、Logo 模式回到 brand）');

  console.log('\n' + (fails.length ? '\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项' : '\u2705 全部通过（' + pass + ' 项）'));
  if (fails.length) for (const f of fails) console.log('   - ' + f);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
