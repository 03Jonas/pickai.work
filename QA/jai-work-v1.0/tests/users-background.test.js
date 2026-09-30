/**
 * JAI-work · 用户自定义界面背景 + 中台默认背景 测试
 * 运行：node QA/jai-work-v1.0/tests/users-background.test.js（模块级独立可跑，会真实落库 db，测试数据自清理）
 *
 * 覆盖：
 *  1. db 层：users.background 存取 + publicUser.backgroundUrl 暴露 + 清空
 *  2. 品牌键：BRAND_KEYS 含 app_default_bg，brand_settings 可落可读
 *  3. HTTP 全流程（server.listen(0) 随机端口）：
 *     注册 → POST /me/background 上传（≤2MB 校验、非法 dataUrl 拒绝）→ me 带 backgroundUrl
 *     → 空dataUrl 清除恢复默认 → 非登录 401
 *  4. 测试产物（uploads/userbg-*）自清理；品牌配置走「快照 → 还原」，绝不 DELETE 真实配置
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const SRV = path.join(__dirname, '../../../jai-work-v1.0/server');
const db = require(path.join(SRV, 'db.cjs'));
const auth = require(path.join(SRV, 'auth.cjs'));
const emailCode = require(path.join(SRV, 'email-code.cjs'));
const admin = require(path.join(SRV, 'admin-api.cjs'));
const { server } = require(path.join(SRV, 'index.cjs'));

const TS = Date.now().toString(36);
const U = (n) => `userbg_${TS}_${n}`;
const MAIL = (n) => `userbg_${TS}_${n}@test.local`;
const CODE = (n) => `USERBG${TS}${n}`;
const UPLOADS = path.join(SRV, 'data', 'uploads');
const snap = require('./helpers/db-snapshot.cjs');
// 1×1 红色 png
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

console.log('— 开始用户背景功能测试 —');

let createdUsernames = [];
function cleanup() {
  for (const name of createdUsernames) {
    const row = db.findUserByUsername(name);
    if (row && row.background) {
      const f = path.join(UPLOADS, path.basename(row.background));
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
  db.db.prepare("DELETE FROM users WHERE username LIKE 'userbg\\_%' ESCAPE '\\'").run();
  db.db.prepare("DELETE FROM invite_codes WHERE code LIKE 'USERBG%'").run();
}

// 品牌配置是「用户的真实数据」：本测试与生产共用同一个 db 文件，只能「快照 → 还原」，
// 绝不能用 DELETE 清理 —— 否则会抹掉用户在中台设的默认背景图
// （2026-09-30 事故，详见 helpers/db-snapshot.cjs 注释）。
const BRAND_WHERE = "key IN ('app_default_bg', 'app_default_bg_opacity')";
let brandSnap = [];
let brandBefore = { bg: null, op: null };
const readBrand = () => {
  const s = db.getBrandSettings();
  return { bg: s.app_default_bg ?? null, op: s.app_default_bg_opacity ?? null };
};
const restoreBrand = () => snap.restore(db.db, 'brand_settings', brandSnap, BRAND_WHERE);

try { createdUsernames = db.listUsers().map((u) => u.username).filter((u) => u.startsWith('userbg_')); } catch { /* 首跑无残留 */ }
cleanup();
createdUsernames = [];
brandSnap = snap.snapshot(db.db, 'brand_settings', BRAND_WHERE); // 测试写库前记录真实值
brandBefore = readBrand();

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

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

async function main() {
  // ---- 1. db 层 ----
  db.saveUser({
    id: `u_${TS}_1`, username: U(1), password_hash: auth.hashPassword('123456'),
    role: 'user', status: 'active', created_at: new Date().toISOString(),
    background: '/api/uploads/userbg-test.png',
  });
  createdUsernames.push(U(1));
  check('publicUser 暴露 backgroundUrl',
    db.publicUser(db.findUserByUsername(U(1))).backgroundUrl === '/api/uploads/userbg-test.png');
  const row0 = db.findUserByUsername(U(1));
  db.saveUser({ ...row0, bg_opacity: '30' });
  check('publicUser 暴露 bgOpacity',
    db.publicUser(db.findUserByUsername(U(1))).bgOpacity === '30');
  const row1 = db.findUserByUsername(U(1));
  db.saveUser({ ...row1, background: null, bg_opacity: null });
  check('background 置空清除', db.publicUser(db.findUserByUsername(U(1))).backgroundUrl === null);

  // ---- 2. 品牌键 ----
  check('BRAND_KEYS 含 app_default_bg', admin.BRAND_KEYS.includes('app_default_bg'));
  check('BRAND_KEYS 含 app_default_bg_opacity', admin.BRAND_KEYS.includes('app_default_bg_opacity'));
  db.saveBrandSettings({ app_default_bg: '/api/uploads/userbg-default-test.jpg', app_default_bg_opacity: '35' });
  check('brand_settings 可落可读', db.getBrandSettings().app_default_bg === '/api/uploads/userbg-default-test.jpg');
  check('透明度键可落可读', db.getBrandSettings().app_default_bg_opacity === '35');

  // ---- 3. HTTP 全流程 ----
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  try {
    db.createInvite(CODE(2), 'users-background.test');
    createdUsernames.push(U(2));
    const mail2 = MAIL(2);
    const codeRes = await emailCode.sendCode(mail2);
    const reg = await httpReq('POST', port, '/auth/register', {
      username: U(2), email: mail2, code: codeRes.devCode, password: '123456', inviteCode: CODE(2),
      agreed: true, // 注册协议强校验（2026-09-29 落地）：未勾选会被 400 拒绝
    });
    assert.strictEqual(reg.status, 200, `注册应成功：${JSON.stringify(reg.data)}`);
    const token = reg.data.token;

    // 3a. 非登录 401
    const anon = await httpReq('POST', port, '/me/background', { dataUrl: PNG });
    check('未登录 401', anon.status === 401);

    // 3b. 非法 dataUrl 拒绝
    const bad = await httpReq('POST', port, '/me/background', { dataUrl: 'data:text/html;base64,xxxx' }, token);
    check('非法 dataUrl 400', bad.status === 400, JSON.stringify(bad.data));

    // 3c. 合法上传 → backgroundUrl + 文件落盘
    const up = await httpReq('POST', port, '/me/background', { dataUrl: PNG }, token);
    check('上传 200', up.status === 200, JSON.stringify(up.data));
    const bgUrl = up.data.user && up.data.user.backgroundUrl;
    check('响应带 backgroundUrl', typeof bgUrl === 'string' && bgUrl.startsWith('/api/uploads/userbg-'), String(bgUrl));
    const bgFile = path.join(UPLOADS, path.basename(bgUrl || ''));
    check('文件落盘 uploads/userbg-*', bgUrl && fs.existsSync(bgFile));

    // 3d. me 同步 + 空 body 无操作（背景保留）
    const me = await httpReq('GET', port, '/auth/me', null, token);
    check('/auth/me 带 backgroundUrl', me.data.user.backgroundUrl === bgUrl);
    const noop = await httpReq('POST', port, '/me/background', {}, token);
    check('空 body 无操作（背景保留）', noop.status === 200 && noop.data.user.backgroundUrl === bgUrl);

    // 3f. 透明度：设置 → 钳位 → 非法 400 → 清除；期间背景图不动
    const op1 = await httpReq('POST', port, '/me/background', { opacity: 40 }, token);
    check('设置透明度 40', op1.status === 200 && op1.data.user.bgOpacity === '40', JSON.stringify(op1.data));
    check('仅传 opacity 背景图不动', op1.data.user.backgroundUrl === bgUrl);
    const op2 = await httpReq('POST', port, '/me/background', { opacity: 250 }, token);
    check('透明度钳位 250→100', op2.data.user.bgOpacity === '100');
    const op3 = await httpReq('POST', port, '/me/background', { opacity: -5 }, token);
    check('透明度钳位 -5→0', op3.data.user.bgOpacity === '0');
    const op4 = await httpReq('POST', port, '/me/background', { opacity: 'abc' }, token);
    check('非法透明度 400', op4.status === 400, JSON.stringify(op4.data));
    const op5 = await httpReq('POST', port, '/me/background', { opacity: null }, token);
    check('null 清除个人透明度', op5.status === 200 && op5.data.user.bgOpacity === null
      && op5.data.user.backgroundUrl === bgUrl);

    // 3g. 不使用背景（哨兵 'none'）→ bgNone=true、backgroundUrl=null；可再恢复
    const none1 = await httpReq('POST', port, '/me/background', { none: true }, token);
    check('不使用背景 none=true', none1.status === 200 && none1.data.user.bgNone === true
      && none1.data.user.backgroundUrl === null, JSON.stringify(none1.data));
    const none2 = await httpReq('POST', port, '/me/background', { dataUrl: PNG }, token);
    check('none 后可重新上传', none2.status === 200 && none2.data.user.bgNone === false
      && (none2.data.user.backgroundUrl || '').startsWith('/api/uploads/userbg-'));
    const bgFile2 = path.join(UPLOADS, path.basename(none2.data.user.backgroundUrl || 'x'));
    const none3 = await httpReq('POST', port, '/me/background', { dataUrl: '' }, token);
    check('none 后清除回平台默认', none3.status === 200 && none3.data.user.bgNone === false
      && none3.data.user.backgroundUrl === null);
    if (fs.existsSync(bgFile2)) fs.unlinkSync(bgFile2);

    // 3e. 空 dataUrl 清除恢复默认（{} 无操作的断言已前移至 3d）
    const clear = await httpReq('POST', port, '/me/background', { dataUrl: '' }, token);
    check('空 dataUrl 清除', clear.status === 200 && clear.data.user.backgroundUrl === null
      && clear.data.user.bgOpacity === null);

    // 清理上传文件
    if (fs.existsSync(bgFile)) fs.unlinkSync(bgFile);
  } finally {
    server.close();
  }
}

(async () => {
  try {
    await main();
  } catch (e) {
    fail++;
    console.log(`  ❌ 测试异常：${e.message}`);
  }
  cleanup();
  restoreBrand();
  check('测试数据自清理（用户/邀请码已删，品牌配置已还原为测试前的真实值）',
    db.listUsers().every((u) => !u.username.startsWith('userbg_'))
    && JSON.stringify(readBrand()) === JSON.stringify(brandBefore));
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
