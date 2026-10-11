#!/usr/bin/env node
/**
 * 一次性回归验证：安全复审 2026-10-11 的高/中危整改
 * 运行：node QA/jai-work-v1.0/tests/security-20261011-verify.cjs
 *
 * 覆盖：
 *   H-A 种子管理员口令：占位符 → **一律随机**（不再回落 <weak-default-pwd>）；未设 + 生产 → 随机；未设 + 开发 → <weak-default-pwd>
 *   H-B 验证码：**生产未配 SMTP → 503 且不回传明文码**；开发未配 SMTP → 仍回 devCode（本地联调需要）
 *   M-B 监听地址：生产默认绑回环（`JAI_BIND` 可覆盖）
 *   M-C 忽略规则：`.secret` 与 `server/data*` 变体一律不入库
 *   M-D Token：TTL 24h + 临近过期**滑动续期**（`requireAuth` 返回 renewed）
 *   M-E 富文本：清理后仍含结构性危险 → 整条丢弃（fail-closed）；正常内容保留
 *   M-F 依赖：`image-size` 无可升级路径（上游仅提供降级）→ 记录为「不可达 + 观察」
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const richText = require(path.join(ROOT, 'server/rich-text.cjs'));

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 在**子进程**里跑一段脚本（可自定义 env；用于测「生产模式」分支） */
function runChild(script, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', script], {
      cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}

(async () => {
  console.log('== H-A 种子管理员口令（占位符不再回落 <weak-default-pwd>）==');
  const phDev = auth.resolveSeedPassword({ isProd: false, envPass: 'CHANGE_ME_STRONG_PASSWORD' });
  const phProd = auth.resolveSeedPassword({ isProd: true, envPass: 'CHANGE_ME_STRONG_PASSWORD' });
  check('① 占位符 + 开发 → 随机生成（≠ <weak-default-pwd>）', phDev.generated === true && phDev.placeholder === true && phDev.password !== '<weak-default-pwd>');
  check('② 占位符 + 生产 → 随机生成', phProd.generated === true && phProd.placeholder === true && phProd.password !== '<weak-default-pwd>');
  check('③ 未设置 + 生产 → 随机生成', auth.resolveSeedPassword({ isProd: true, envPass: '' }).generated === true);
  check('④ 未设置 + 开发 → 保留 <weak-default-pwd>（本地联调便利）', auth.resolveSeedPassword({ isProd: false, envPass: '' }).password === '<weak-default-pwd>');
  const explicit = auth.resolveSeedPassword({ isProd: true, envPass: 'MyStr0ngPass!' });
  check('⑤ 显式非占位符口令 → 原样使用', explicit.generated === false && explicit.password === 'MyStr0ngPass!');

  console.log('== H-B 验证码：生产未配 SMTP 不回传明文码 ==');
  const snap = require('./helpers/db-snapshot.cjs');
  const mailSnap = snap.snapshot(db.db, 'mail_settings');
  db.db.prepare('DELETE FROM mail_settings').run(); // 清空 → 未配 SMTP
  try {
    // 生产：应 503 且无 devCode（子进程里设置 NODE_ENV，模块加载时即判定）
    const prod = await runChild(
      `const e=require('./server/email-code.cjs');
       e.sendCode('sec-prod@test.local','register').then(r=>console.log('RESULT '+JSON.stringify(r)));`,
      { NODE_ENV: 'production' },
    );
    const pr = JSON.parse((prod.out.match(/RESULT (\{.*\})/) || [])[1] || '{}');
    check('⑥ 生产未配 SMTP → ok:false + 503', pr.ok === false && pr.status === 503, prod.out.trim().split('\n').pop());
    check('⑥ 生产响应**不含** devCode', pr.devCode === undefined && pr.dev === undefined);
    // 开发：仍回 devCode（QA / 本地联调依赖）
    const dev = await runChild(
      `const e=require('./server/email-code.cjs');
       e.sendCode('sec-dev@test.local','register').then(r=>console.log('RESULT '+JSON.stringify(r)));`,
      { NODE_ENV: '', JAI_PROD: '' },
    );
    const dv = JSON.parse((dev.out.match(/RESULT (\{.*\})/) || [])[1] || '{}');
    check('⑦ 开发未配 SMTP → 仍回 devCode（联调需要）', dv.ok === true && /^\d{6}$/.test(dv.devCode || ''), dev.out.trim().split('\n').pop());
  } finally {
    snap.restore(db.db, 'mail_settings', mailSnap);
  }

  console.log('== M-B 监听地址默认值 ==');
  const svc = fs.readFileSync(path.join(__dirname, '../../../.tools/deploy-ubuntu/jai-work-server.service'), 'utf8');
  check('⑧ 部署模板设 NODE_ENV=production（H-A/M-A 根因）', /^Environment=NODE_ENV=production\s*$/m.test(svc));
  const src = fs.readFileSync(path.join(ROOT, 'server/index.cjs'), 'utf8');
  check('⑨ 生产默认绑回环（JAI_BIND 可覆盖）', /JAI_BIND/.test(src) && /IS_PROD \? '127\.0\.0\.1' : '0\.0\.0\.0'/.test(src));
  check('⑨ 非回环监听打印告警', /服务监听在非回环地址/.test(src));

  console.log('== M-C .gitignore 覆盖密钥与数据目录变体 ==');
  const gi = fs.readFileSync(path.join(__dirname, '../../../.gitignore'), 'utf8');
  check('⑩ 忽略 `**/.secret`（主密钥）', /\*\*\/\.secret/.test(gi));
  check('⑩ 忽略 `server/data*/`（含本地备份目录）', /jai-work-v1\.0\/server\/data\*\//.test(gi));

  console.log('== M-D Token：24h TTL + 滑动续期 ==');
  const admin = db.findUserByUsername('admin') || db.listUsers()[0];
  const tok = auth.createToken(admin);
  const payload = JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString('utf8'));
  const ttlH = (payload.exp - Date.now()) / 3600000;
  check('⑪ TTL ≈ 24 小时（原 7 天）', ttlH > 23.5 && ttlH < 24.5, `${ttlH.toFixed(2)}h`);
  // 新签 token 剩余 > 阈值 → 不续期
  const fresh = auth.requireAuth({ headers: { authorization: `Bearer ${tok}` } });
  check('⑫ 新 token 不触发续期', fresh.ok === true && !fresh.renewed);
  // 手工签一个「1 小时后过期」的 token（读 .secret 自行签名，模拟临期会话）→ 应触发续期
  const secret = fs.readFileSync(path.join(ROOT, 'server/data/.secret'), 'utf8').trim();
  const nearExp = {
    uid: admin.id, username: admin.username, role: admin.role,
    pv: auth.pwFingerprint(admin.password_hash), exp: Date.now() + 3600 * 1000,
  };
  const nb = Buffer.from(JSON.stringify(nearExp)).toString('base64url');
  const ns = crypto.createHmac('sha256', secret).update(nb).digest('base64url');
  const near = auth.requireAuth({ headers: { authorization: `Bearer ${nb}.${ns}` } });
  check('⑬ 临期 token（剩 1h）→ 返回 renewed 新 token', near.ok === true && typeof near.renewed === 'string' && near.renewed.includes('.'));
  const renewedPayload = JSON.parse(Buffer.from(String(near.renewed).split('.')[0], 'base64url').toString('utf8'));
  check('⑬ 续期后有效期回到 24h', (renewedPayload.exp - Date.now()) / 3600000 > 23.5);
  check('⑭ guard 会把续期 token 写进响应头', /X-Renewed-Token/.test(fs.readFileSync(path.join(ROOT, 'server/guard.cjs'), 'utf8')));
  check('⑭ CORS 暴露该响应头（跨域可读）', /Access-Control-Expose-Headers/.test(src));
  check('⑭ 前端会静默替换本地 token', /X-Renewed-Token/.test(fs.readFileSync(path.join(ROOT, 'shared/api/index.js'), 'utf8')));

  console.log('== M-E 富文本清理：结果断言 fail-closed ==');
  check('⑮ 正常内容保留', /<p>你好<\/p>/.test(richText.sanitizeHtml('<p>你好</p>')));
  check('⑮ `<script>` 被清除', !/script/i.test(richText.sanitizeHtml('<p>a</p><script>alert(1)</script>')));
  check('⑮ 事件属性被清除', !/onerror/i.test(richText.sanitizeHtml('<img src="x" onerror="alert(1)">')));
  check('⑮ `javascript:` 链接被清除', !/javascript:/i.test(richText.sanitizeHtml('<a href="javascript:alert(1)">x</a>')));
  check('⑮ 纯文本提到 javascript: 不误伤', richText.sanitizeHtml('<p>本文提到 javascript: 概念</p>').length > 0);
  // svg 非白名单 → 标签被整体剥掉（输出里不会存活）
  check('⑮ svg 等非白名单标签不会存活', !/svg|onload/i.test(richText.sanitizeHtml('<p>ok</p><svg onload=alert(1)>')));
  // 畸形标签（未闭合）会被「结果断言」兜住 → 整条丢弃（fail-closed）
  check('⑮ 断言命中即整条丢弃（fail-closed）', richText.sanitizeHtml('<p>ok</p><a href="x" onclick=alert(1)') === '');

  console.log('== M-F 依赖 ==');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf8'));
  check('⑯ sprintf-js 已固定 1.1.3（overrides）', (pkg.overrides || {})['sprintf-js'] === '1.1.3');
  const docx = fs.readFileSync(path.join(ROOT, 'engines/artifacts/generators/docx.js'), 'utf8');
  check('⑯ 产物生成禁用 <img>（image-size 不可达）', /不要用 <script>、<style>、<iframe>、<img>/.test(docx));

  console.log(`\n安全整改验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); process.exit(1); });
