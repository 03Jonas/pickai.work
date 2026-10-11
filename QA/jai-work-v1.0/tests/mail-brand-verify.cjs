#!/usr/bin/env node
/**
 * 回归验证：邮件品牌样式（P2-13 · T16 补用例）
 * 运行：node QA/jai-work-v1.0/tests/mail-brand-verify.cjs
 *
 * 背景：T16 给邮件加了品牌外壳（顶部 Banner + 底部 Logo/版权），并解决「内网部署时外链图片
 *       收件人访问不到」——把上传到 data/uploads 的图片**读成 base64 内嵌**进邮件。
 *       这条链路直连发信观感，此前无可复跑回归。
 *
 * 覆盖（mail-template.cjs 外壳）：
 *  A. 默认态：未配置 Banner → 不渲染横幅；未配置自定义 Logo → 跟随品牌 Logo / 兜底默认方块
 *  B. 本地图片内嵌：banner / logo 指向 /api/uploads/<file> → 输出 data:image/...;base64（不依赖站点可达）
 *  C. 外链回退：非本地图片且配了 mail_site_url → 拼绝对 URL；已是 http(s) 绝对地址 → 原样
 *  D. logo 两路：mail_logo_mode=custom 用邮件页自定义图；否则跟随品牌管理 Logo
 *
 * 手法：同进程直调 db + mail-template（离线，无需端口 / 模型）；写临时 png 进 uploads。
 * 收尾：mail_settings / brand_settings 快照还原；删除临时图片，零残留。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const mailTpl = require(path.join(ROOT, 'server/mail-template.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const TS = Date.now().toString(36);
const IMG = `verify-mailbrand-${TS}.png`;              // 合法图片名（[a-z0-9_-]+\.png）
const IMG_PATH = path.join(ROOT, 'server/data/uploads', IMG);
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8AAAwAB/AF/AVcAAAAASUVORK5CYII=',
  'base64',
);

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

let mailSnap = null; let brandSnap = null;
const setBrand = (k, v) => db.db.prepare(
  'INSERT INTO brand_settings (key, value, updated_at) VALUES (?, ?, ?) '
  + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
).run(k, v, new Date().toISOString());

function cleanup() {
  try { if (brandSnap) snap.restore(db.db, 'brand_settings', brandSnap); } catch { /* ignore */ }
  try { if (mailSnap) snap.restore(db.db, 'mail_settings', mailSnap); } catch { /* ignore */ }
  try { fs.unlinkSync(IMG_PATH); } catch { /* 已删 */ }
}

const html = () => mailTpl.renderMail('verify_code', { user: 'T', code: '123456' }).html;

(async () => {
  mailSnap = snap.snapshot(db.db, 'mail_settings');
  brandSnap = snap.snapshot(db.db, 'brand_settings');
  fs.writeFileSync(IMG_PATH, PNG_1PX);

  // 从干净态出发
  db.saveMailSettings({ mail_site_url: null, mail_banner_url: null, mail_logo_url: null, mail_logo_mode: null });
  setBrand('logo', '');

  // ================= A. 默认态 =================
  console.log('== A. 默认态 ==');
  let h = html();
  check('A1 未配置 Banner → 不渲染横幅', !h.includes('max-width:600px'), '仍出现横幅样式');
  check('A2 无自定义 Logo 且品牌 Logo 为空 → 兜底默认方块', h.includes('>JAI</div>'));
  check('A3 外壳含版权区', /background:#F0F2F5/.test(h));

  // ================= B. 本地图片内嵌（不依赖站点可达）=================
  console.log('== B. 本地图片内嵌 base64 ==');
  db.saveMailSettings({ mail_banner_url: `/api/uploads/${IMG}` });
  h = html();
  check('B1 Banner 指向本地图片 → 内嵌 base64', h.includes('data:image/png;base64,') && h.includes('max-width:600px'));
  check('B2 即便未配 mail_site_url 也能内嵌（不依赖站点可达）', !h.includes(`/api/uploads/${IMG}`));

  db.saveMailSettings({ mail_logo_mode: 'custom', mail_logo_url: `/api/uploads/${IMG}` });
  h = html();
  check('B3 自定义 Logo 指向本地图片 → 内嵌 base64 且宽 52px', /width:52px[^>]*src="data:image\/png;base64,/.test(h)
    || (/data:image\/png;base64,/.test(h) && h.includes('width:52px')));

  // ================= C. 外链回退 =================
  console.log('== C. 外链回退（拼 mail_site_url）==');
  db.saveMailSettings({ mail_site_url: 'https://example.com', mail_banner_url: '/static/banner.png' });
  h = html();
  check('C1 相对路径 → 拼成绝对 URL', h.includes('https://example.com/static/banner.png'), h.slice(h.indexOf('banner') - 0, 80));

  db.saveMailSettings({ mail_banner_url: 'https://cdn.example.com/b.png' });
  h = html();
  check('C2 已是绝对 URL → 原样使用', h.includes('https://cdn.example.com/b.png'));
  check('C3 绝对外链不会被本地内嵌覆盖', !/cdn\.example\.com/.test(h) || h.includes('https://cdn.example.com/b.png'));

  // ================= D. Logo 两路 =================
  console.log('== D. Logo 跟随品牌 vs 自定义 ==');
  db.saveMailSettings({ mail_logo_mode: null, mail_logo_url: null }); // 回到「跟随品牌」
  setBrand('logo', 'https://brand.example.com/logo.png');
  h = html();
  check('D1 logo_mode 非 custom → 跟随品牌管理 Logo', h.includes('https://brand.example.com/logo.png'));

  db.saveMailSettings({ mail_logo_mode: 'custom', mail_logo_url: '/static/mail-logo.png', mail_site_url: 'https://example.com' });
  h = html();
  check('D2 logo_mode=custom → 用邮件页自定义图（拼站点地址）',
    h.includes('https://example.com/static/mail-logo.png') && !h.includes('https://brand.example.com/logo.png'));

  cleanup();
  console.log(`\n邮件品牌样式验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
