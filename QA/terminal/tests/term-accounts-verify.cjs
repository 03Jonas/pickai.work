/**
 * pickai.work V2.0 · 终端账号管理 回归脚本 —— 可复跑
 *
 * 覆盖：列表字段与中台对齐 / 新增账号（含校验）/ 编辑 / 启用停用（两条保护）/ 重置密码 / 自助改密
 * 运行：node QA/terminal/tests/term-accounts-verify.cjs
 *
 * ⚠️ 脚本用**临时账号**做断言，结束时删除（无删除接口 → 直接清理库），不污染既有账号。
 * ⚠️ 登录接口有限流（同 IP+账号 10 分钟内 5 次失败）——脚本内失败登录控制在 2 次以内。
 */
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const BASE = process.env.JAI_TERM_URL || 'http://127.0.0.1:3200';
const API = BASE + '/api/term';

const db = require(path.join(TERM_DIR, 'db.cjs'));

let pass = 0; const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}

const ADMIN_USER = process.env.JAI_TERM_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');
const TEST_USER = `qa_acct_${Date.now().toString(36).slice(-5)}`;
const TEST_PASS = 'QaTest12345';

async function main() {
  // ⚠️ 返回体 + HTTP 状态码一起带出（失败响应是 { error }，状态码在 HTTP 层）
  const post = async (p, b, token) => {
    const r = await fetch(API + p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(b || {}),
    });
    let j = {}; try { j = await r.json(); } catch { /* 非 JSON */ }
    return { httpStatus: r.status, ...j };
  };
  const get = async (p, token) => {
    const r = await fetch(API + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    let j = {}; try { j = await r.json(); } catch { /* 非 JSON */ }
    return { httpStatus: r.status, ...j };
  };
  const login = (u, pw) => post('/auth/login', { username: u, password: pw });

  const lg = await login(ADMIN_USER, ADMIN_PASS);
  if (!lg.token) { console.error('管理员登录失败：' + JSON.stringify(lg)); process.exit(1); }
  const tk = lg.token;
  let createdId = null;

  try {
    // ---------- ① 列表 ----------
    console.log('\n【列表】');
    const l0 = await get('/accounts', tk);
    ok(l0.ok === true && Array.isArray(l0.accounts), 'GET /accounts 可用');
    ok(l0.currentId === lg.user.id, '返回 currentId（用于标「当前账号」）：' + l0.currentId);
    const a0 = l0.accounts.find((x) => x.id === lg.user.id);
    ok(!!a0, '列表含当前登录账号「' + ADMIN_USER + '」');
    ok(!('password_hash' in (a0 || {})), '对外字段**不含** password_hash');
    const FIELDS = ['id', 'username', 'nickname', 'email', 'status', 'last_login_at', 'created_at'];
    ok(FIELDS.every((k) => k in a0), '列表字段齐（' + FIELDS.join(' / ') + '）—— 与中台账号管理对应');

    // ---------- ② 新增（含校验） ----------
    console.log('\n【新增账号】');
    // ⚠️ 失败响应体是 { error, status }（成功才是 { ok:true }）→ 断言用「无 ok」而非 ok===false
    const bad1 = await post('/accounts', { username: 'ab', password: TEST_PASS }, tk);
    ok(!bad1.ok && bad1.httpStatus === 400, '账号过短 → 400（' + bad1.error + '）');
    const bad2 = await post('/accounts', { username: TEST_USER, password: '123' }, tk);
    ok(!bad2.ok && bad2.httpStatus === 400, '弱密码 → 400（' + bad2.error + '）');
    const bad3 = await post('/accounts', { username: ADMIN_USER, password: TEST_PASS }, tk);
    ok(!bad3.ok && bad3.httpStatus === 409, '账号重名 → 409（' + bad3.error + '）');

    const cr = await post('/accounts', { username: TEST_USER, password: TEST_PASS, nickname: 'QA 测试', email: 'qa@example.com' }, tk);
    ok(cr.ok === true && cr.account && cr.account.username === TEST_USER, '新增成功：' + TEST_USER);
    createdId = cr.account && cr.account.id;

    const l1 = await get('/accounts', tk);
    ok(l1.accounts.some((x) => x.id === createdId), '新账号出现在列表（共 ' + l1.accounts.length + ' 个）');

    const lgNew = await login(TEST_USER, TEST_PASS);
    ok(!!lgNew.token, '新账号可直接登录终端');

    // ---------- ③ 编辑 ----------
    console.log('\n【编辑账号】');
    const ed = await post(`/accounts/${createdId}`, { nickname: 'QA 改名', email: 'qa2@example.com' }, tk);
    ok(ed.ok === true && ed.account.nickname === 'QA 改名' && ed.account.email === 'qa2@example.com', '昵称 / 邮箱已更新');
    ok(ed.account.username === TEST_USER, '用户名保持不变（不可改）');

    // ---------- ④ 停用（含两条保护） ----------
    console.log('\n【启用 / 停用】');
    const self = await post(`/accounts/${lg.user.id}/status`, { status: 'disabled' }, tk);
    ok(!self.ok && /当前登录/.test(String(self.error || '')), '不能停用当前登录账号（' + self.error + '）');

    const dis = await post(`/accounts/${createdId}/status`, { status: 'disabled' }, tk);
    ok(dis.ok === true && dis.account.status === 'disabled', '已停用测试账号');
    const lgDis = await login(TEST_USER, TEST_PASS);
    ok(lgDis.ok !== true && /停用/.test(String(lgDis.error || '')), '停用后登录被拒（' + lgDis.error + '）');

    const en = await post(`/accounts/${createdId}/status`, { status: 'active' }, tk);
    ok(en.ok === true && en.account.status === 'active', '已重新启用');

    // ---------- ⑤ 重置密码 ----------
    console.log('\n【重置密码】');
    const weak = await post(`/accounts/${createdId}/password`, { password: 'abc' }, tk);
    ok(!weak.ok && weak.httpStatus === 400, '弱密码 → 400（' + weak.error + '）');
    const NP = 'QaNewPass9876';
    const rp = await post(`/accounts/${createdId}/password`, { password: NP }, tk);
    ok(rp.ok === true, '重置成功');
    const lgOld = await login(TEST_USER, TEST_PASS);
    ok(lgOld.ok !== true, '旧密码已失效（' + (lgOld.error || '') + '）');
    const lgNew2 = await login(TEST_USER, NP);
    ok(!!lgNew2.token, '新密码可登录');

    // ---------- ⑥ 自助改密 ----------
    console.log('\n【修改我的密码】');
    const CP = 'QaSelfPass6543';
    const chg = await post('/auth/change-password', { oldPassword: NP, newPassword: CP }, lgNew2.token);
    ok(chg.ok === true, '自助改密成功（旧 token 失效 → 服务端回发新 token：' + (chg.token ? '有' : '无') + '）');
    ok(!!chg.token, '回发新 token（避免改密后被迫登出）');
    const lgAfter = await login(TEST_USER, CP);
    ok(!!lgAfter.token, '改密后的新密码可登录');
  } finally {
    // ---------- 清理 ----------
    console.log('\n【清理】');
    if (createdId) {
      try { db.db.prepare('DELETE FROM terminal_accounts WHERE id = ?').run(String(createdId)); } catch { /* 忽略 */ }
    }
    const after = db.listTerminalAccounts();
    ok(!after.some((x) => x.username === TEST_USER), '测试账号已从库中清除（剩余 ' + after.length + ' 个：' + after.map((x) => x.username).join('、') + '）');
  }

  console.log('\n' + (fails.length ? '\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项' : '\u2705 全部通过（' + pass + ' 项）'));
  if (fails.length) for (const f of fails) console.log('   - ' + f);
  try { db.db.close(); } catch { /* 忽略 */ }
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
