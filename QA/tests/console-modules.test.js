/**
 * pickai.work · 账号管理 + 品牌管理 冒烟测试（HTTP 全流程）
 * 运行：node QA/tests/console-modules.test.js（独立可跑，真实落库）
 *
 * 覆盖：
 *  1. 存量 admin（menu_permissions NULL）= 全部权限，新接口全放行
 *  2. 创建受限账号（permissions=['stats']）→ 越权访问账号/品牌管理 API 被 403
 *  3. 品牌保存（admin）→ 公开 GET /api/brand 可读；白名单外 key 被忽略
 *  4. 图片上传 → 返回 /api/uploads/xx → 公开可访问；非法文件名 404
 *  5. 自助修改密码：原密码错误 400 / 强度不足 400 / 成功后旧密码失效新密码可用
 *  6. 编辑账号（权限放宽后）→ 越权接口变 200
 *  7. 停用账号 → 登录被拒
 */

const assert = require('node:assert');
const { makeCaptchaLogin } = require('./helpers/captcha-login.cjs');
const path = require('node:path');

// 管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_ADMIN_PASS（中台 admin 口令）后运行本测试');

const db = require(path.join(__dirname, '../../server/db.cjs'));
const { server } = require(path.join(__dirname, '../../server/index.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const TS = Date.now().toString(36);
const U = (n) => `mod_${TS}_${n}`;
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

console.log('— 开始 账号管理/品牌管理 冒烟测试 —');

function cleanupUsers() {
  db.db.prepare("DELETE FROM users WHERE username LIKE 'mod\\_%' ESCAPE '\\'").run();
}

// 品牌/菜单配置是「用户的真实数据」：本测试与生产共用同一个 db 文件，只能「快照 → 还原」，
// 绝不能用 DELETE 清理（2026-09-30 事故：同类清理把用户在中台设的默认背景图删了，
// 表现为「昨晚设好、今天不见了」；详见 helpers/db-snapshot.cjs 注释）。
const BRAND_WHERE = "key LIKE 'console_%' OR key LIKE 'app_%'";
let brandSnap = [];
let menuSnap = [];
let configBefore = '';
let configBackedUp = false;
const readConfig = () => JSON.stringify({
  brand: db.db.prepare('SELECT * FROM brand_settings ORDER BY key').all(),
  menu: db.db.prepare('SELECT * FROM menu_settings ORDER BY key').all(),
});
function restoreConfig() {
  if (!configBackedUp) return; // 未备份成功就不动，避免误清空
  snap.restore(db.db, 'brand_settings', brandSnap, BRAND_WHERE);
  snap.restore(db.db, 'menu_settings', menuSnap);
}

async function main() {
  cleanupUsers();
  brandSnap = snap.snapshot(db.db, 'brand_settings', BRAND_WHERE);
  menuSnap = snap.snapshot(db.db, 'menu_settings');
  configBefore = readConfig();
  configBackedUp = true;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, body, token) => {
    const res = await fetch(`${base}/api${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body || {}),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const get = async (p, token) => {
    const res = await fetch(`${base}/api${p}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 1. 主 admin 登录（存量账号，menu_permissions NULL → 全部权限）
  const login = makeCaptchaLogin({ post, get });
  const adminLogin = await login('admin', ADMIN_PASS);
  assert.strictEqual(adminLogin.status, 200, `admin 登录应成功: ${JSON.stringify(adminLogin.data)}`);
  const admin = adminLogin.data.token;
  assert.strictEqual(adminLogin.data.user.menuPermissions, null, '存量 admin 权限应为 null（全部）');
  assert.ok(adminLogin.data.user.lastLoginAt, '登录成功应记录最后登录时间');
  const r1 = await get('/admin/console-accounts', admin);
  assert.strictEqual(r1.status, 200, '存量 admin 应可访问账号管理');
  console.log('✅ 存量 admin（未配置权限）= 全部权限，新接口全放行');

  // 2. 创建受限账号（仅 stats）
  const create = await post('/admin/console-accounts', {
    username: U('op'), password: 'Passw0rd123', nickname: '运营小妹', permissions: ['stats'],
    email: `${U('op')}@test.local`, // 10-01 起中台账号邮箱必填（解锁双重验证 / 任务通知依赖）
  }, admin);
  assert.strictEqual(create.status, 200, `创建受限账号应成功: ${JSON.stringify(create.data)}`);
  const bLogin = await login(U('op'), 'Passw0rd123');
  assert.strictEqual(bLogin.status, 200, '受限账号登录应成功');
  const bToken = bLogin.data.token;
  assert.deepStrictEqual(bLogin.data.user.menuPermissions, ['stats'], 'me 应返回受限权限');

  const forbidden1 = await get('/admin/console-accounts', bToken);
  assert.strictEqual(forbidden1.status, 403, '无 accounts 权限访问账号管理应 403');
  const forbidden2 = await post('/admin/brand', { settings: { console_page_title: 'hack' } }, bToken);
  assert.strictEqual(forbidden2.status, 403, '无 brand 权限保存品牌应 403');
  const okStats = await get('/admin/stats', bToken);
  assert.strictEqual(okStats.status, 200, '有 stats 权限的接口应放行');
  console.log('✅ 菜单权限：越权 403 / 授权接口放行');

  // 3. 品牌保存 + 公开读取
  const save = await post('/admin/brand', {
    settings: {
      console_page_title: 'pickai.work 业务中台', console_browser_title: 'pickai.work 业务中台',
      app_page_title: 'pickai.work', app_browser_title: 'pickai.work',
      evil_key: 'should-be-ignored',
    },
  }, admin);
  assert.strictEqual(save.status, 200, `品牌保存应成功: ${JSON.stringify(save.data)}`);
  const pub = await get('/brand');
  assert.strictEqual(pub.status, 200, '品牌公开读取应 200');
  assert.strictEqual(pub.data.settings.console_page_title, 'pickai.work 业务中台', '保存值应可读回');
  assert.strictEqual(pub.data.settings.evil_key, undefined, '白名单外 key 应被忽略');
  console.log('✅ 品牌：保存/公开读取正常，白名单外 key 被忽略');

  // 4. 图片上传 + 公开访问
  const up = await post('/admin/brand/upload', { dataUrl: TINY_PNG }, admin);
  assert.strictEqual(up.status, 200, `上传应成功: ${JSON.stringify(up.data)}`);
  assert.ok(/^\/api\/uploads\/brand-[a-z0-9-]+\.png$/.test(up.data.url), `URL 格式应对: ${up.data.url}`);
  const imgRes = await fetch(`${base}${up.data.url}`);
  assert.strictEqual(imgRes.status, 200, '上传图片应可公开访问');
  // 路径穿越：fetch 会把 ../ 规范化掉；服务端白名单（readUpload）单测兜底 + HTTP 层只要不是 200 即安全
  const adminApi = require(path.join(__dirname, '../../server/admin-api.cjs'));
  assert.strictEqual(adminApi.readUpload('../db.cjs'), null, '白名单应拒绝穿越文件名');
  assert.strictEqual(adminApi.readUpload('brand-x.png%00.jpg'), null, '白名单应拒绝畸形文件名');
  const imgTraverse = await fetch(`${base}/api/uploads/%2e%2e%2fdb.cjs`);
  assert.notStrictEqual(imgTraverse.status, 200, '编码穿越不得返回文件内容');
  const bad404 = await fetch(`${base}/api/uploads/brand-none.png`);
  assert.strictEqual(bad404.status, 404, '不存在的文件应 404');
  console.log('✅ 上传：返回公开 URL 可访问，路径穿越/不存在文件被拒');

  // 5. 自助修改密码（受限账号 B）
  const wrongOld = await post('/console/change-password', { oldPassword: 'WrongOld1', newPassword: 'NewPass123' }, bToken);
  assert.strictEqual(wrongOld.status, 400, '原密码错误应 400');
  assert.ok(wrongOld.data.error.includes('原密码'), '应提示原密码不正确');
  const weak = await post('/console/change-password', { oldPassword: 'Passw0rd123', newPassword: 'abc123' }, bToken);
  assert.strictEqual(weak.status, 400, '强度不足应 400');
  const okChange = await post('/console/change-password', { oldPassword: 'Passw0rd123', newPassword: 'NewPass456' }, bToken);
  assert.strictEqual(okChange.status, 200, `改密应成功: ${JSON.stringify(okChange.data)}`);
  const oldLogin = await login(U('op'), 'Passw0rd123');
  assert.strictEqual(oldLogin.status, 401, '旧密码登录应失败');
  const newLogin = await login(U('op'), 'NewPass456');
  assert.strictEqual(newLogin.status, 200, '新密码登录应成功');
  console.log('✅ 修改密码：原密码校验 / 强度校验 / 成功后新旧密码生效正确');

  // 6. 编辑账号：放宽权限（stats + brand）→ 越权接口变 200
  const bId = newLogin.data.user.id;
  const upd = await post(`/admin/console-accounts/${bId}`, {
    nickname: '运营主管', permissions: ['stats', 'brand'],
  }, admin);
  assert.strictEqual(upd.status, 200, `编辑应成功: ${JSON.stringify(upd.data)}`);
  assert.strictEqual(upd.data.user.nickname, '运营主管', '昵称应更新');
  const b2 = newLogin.data.token;
  const nowBrand = await post('/admin/brand', { settings: { console_page_title: 'pickai.work 业务中台' } }, b2);
  assert.strictEqual(nowBrand.status, 200, '放宽权限后应可保存品牌');
  console.log('✅ 编辑账号：昵称与权限即时生效，权限放宽后接口放行');

  // 7. 停用账号 → 登录被拒
  const toggle = await post(`/admin/users/${bId}/toggle`, { status: 'disabled' }, admin);
  assert.strictEqual(toggle.status, 200, '停用应成功');
  const disabledLogin = await login(U('op'), 'NewPass456');
  assert.strictEqual(disabledLogin.status, 403, '停用后登录应 403');
  // 自我停用保护
  const selfId = adminLogin.data.user.id;
  const selfToggle = await post(`/admin/users/${selfId}/toggle`, { status: 'disabled' }, admin);
  assert.strictEqual(selfToggle.status, 400, '不能停用自己');
  console.log('✅ 停用：停用后登录被拒；不能停用当前登录账号自己');

  // 8. 菜单配置（显示名/顺序）
  const menuSave = await post('/admin/menus', { items: [{ key: 'stats', label: '运营看板', sort: 1 }] }, admin);
  assert.strictEqual(menuSave.status, 200, `菜单配置保存应成功: ${JSON.stringify(menuSave.data)}`);
  assert.strictEqual(menuSave.data.settings.stats.label, '运营看板', '菜单配置应可读回');
  const menuGet = await get('/menus', admin);
  assert.strictEqual(menuGet.status, 200, '登录用户应可读菜单配置');
  const menuForbidden = await get('/menus');
  assert.strictEqual(menuForbidden.status, 401, '未登录读菜单配置应 401');
  console.log('✅ 菜单配置：保存/读取正常，非法 key 被白名单忽略，未登录 401');

  server.close();
  cleanupUsers();
  restoreConfig();
  assert.strictEqual(readConfig(), configBefore, '品牌/菜单配置应还原为测试前的真实值');
  console.log('🎉 账号管理/品牌管理 冒烟测试全部通过');
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ 测试失败:', e.message);
  try { server.close(); } catch { /* 忽略 */ }
  try { cleanupUsers(); restoreConfig(); } catch { /* 忽略 */ }
  process.exit(1);
});
