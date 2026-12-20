/**
 * pickai.work · S1.4 双端 · 中台 API 冒烟测试（HTTP 级，需 server 跑在 3101）
 * 覆盖：登录 → 代开账号 → 用户登录 → 做应用 → 中台任务总览可见 → 任务详情 → 模板库
 * 运行：node QA/tests/console-api.test.js
 */

const assert = require('node:assert');
const { makeCaptchaLogin } = require('./helpers/captcha-login.cjs');

// 管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_ADMIN_PASS（中台 admin 口令）后运行本测试');


const BASE = 'http://localhost:3101/api';

async function post(p, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE}${p}`, { method: 'POST', headers, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json() };
}
async function get(p, token) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE}${p}`, { headers });
  return { status: r.status, body: await r.json() };
}

const SITE_PLAN = {
  F1: 'display', F2: ['showcase'], F3: ['main', 'about', 'contact'],
  F4: 'provide_once', F5: 'display', F6: 'no', F7: 'no',
  U1: ['public'], U2: 'small', U3: 'normal', U4: 'both', U5: 'simple',
  COLOR: '', T1: 'self_hosted', T2: [], T3: 'no', T4: 'month', T5: 'none',
};

async function run() {
  console.log('— 中台 API 冒烟测试（server 3101）—\n');

  // 1) admin 登录
  const login = await makeCaptchaLogin({ post, get })('admin', ADMIN_PASS);
  assert.strictEqual(login.status, 200, 'admin 登录应 200');
  assert.strictEqual(login.body.ok, true, 'admin 登录应 ok');
  assert.strictEqual(login.body.user.role, 'admin', '应返回 admin 角色');
  const token = login.body.token;
  console.log(`1️⃣ admin 登录：${login.body.user.username}（${login.body.user.role}）`);

  // 2) 无 token 访问中台被拒
  const denied = await get('/admin/tasks');
  assert.strictEqual(denied.status, 401, '无 token 应 401');
  console.log('2️⃣ 无 token 访问中台被拒（401 ✓）');

  // 3) 普通角色被拒（开一个 user 账号验证权限边界）
  // 10-01 起代开账号邮箱必填（解锁双重验证 / 任务通知依赖）
  const uname2 = `u_${Date.now().toString(36)}`;
  const user2 = await post('/admin/users', { username: uname2, email: `${uname2}@test.local`, password: 'demo123456', nickname: '权限测试' }, token);
  assert.strictEqual(user2.status, 200, '代开账号应成功');
  const uLogin = await makeCaptchaLogin({ post, get })(user2.body.user.username, 'demo123456');
  const userToken = uLogin.body.token;
  const denied2 = await get('/admin/tasks', userToken);
  assert.strictEqual(denied2.status, 403, '普通用户访问中台应 403');
  console.log(`3️⃣ 普通用户访问中台被拒（403 ✓）：${user2.body.user.username}`);

  // 4) demo 用户创建会话并做官网
  // 安全 P0 · C-1：主线接口需登录，统一带 demo 用户 token
  const sess = await post('/session', {
    meta: { nickname: '测试用户', project_name: '中台冒烟测试站', type: 'site', template_id: 'company_site', type_name: '官网/落地页' },
  }, userToken);
  assert.strictEqual(sess.status, 200, '会话创建应 200');
  const sid = sess.body.sessionId;
  let r = sess.body;
  let rounds = 0;
  while ((r.kind === 'question' || r.kind === 'undone') && rounds < 30) {
    const qid = r.question.id;
    const v = SITE_PLAN[qid];
    if (qid === 'COLOR') r = (await post('/chat', { sessionId: sid, answer: { questionId: 'COLOR', raw: '' } }, userToken)).body;
    else r = (await post('/chat', { sessionId: sid, answer: { questionId: qid, value: v } }, userToken)).body;
    rounds += 1;
  }
  assert.strictEqual(r.kind, 'done', '对话应收敛');
  const prd = await post('/prd', { sessionId: sid }, userToken);
  assert.strictEqual(prd.body.ok, true, 'PRD 应生成');
  const cf = await post('/prd/confirm', { sessionId: sid }, userToken);
  assert.strictEqual(cf.body.ok, true, '确认应通过');
  const bd = await post('/build', { sessionId: sid }, userToken);
  assert.strictEqual(bd.body.ok, true, 'build 应启动');
  console.log(`4️⃣ 用户建站：对话 ${rounds} 题 → PRD → 确认 → build 已启动`);

  // 5) 轮询到终态
  let task = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    const q = await get(`/build/${bd.body.taskId}`, userToken); // C-2：任务查询需登录 + 归属
    task = q.body.task;
    if (['READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED'].includes(task.status)) break;
    await new Promise((s) => setTimeout(s, 600));
  }
  // 产物唯一路径 = LLM 生成（2026-09-30 定案），且用户端只用自有 BYOK：
  // 本测试用户未绑定 Key → 构建应失败并给出 NO_LLM_KEY（这正是要验证的引导语义）
  assert.strictEqual(task.status, 'FAILED', `未绑 Key 的用户构建应失败，实际 ${task.status}（${task.error || ''}）`);
  assert.strictEqual(task.errorCode, 'NO_LLM_KEY', `应返回 NO_LLM_KEY，实际 ${task.errorCode}`);
  console.log(`5️⃣ 未绑 Key 构建：${task.projectName} → ${task.status}（${task.errorCode} ✓ "必须绑 Key"语义生效）`);

  // 6) 中台任务总览应包含该项目（且能识别出非登录用户）
  const tl = await get('/admin/tasks', token);
  assert.strictEqual(tl.body.ok, true);
  const found = (tl.body.tasks || []).find((t) => t.projectName === '中台冒烟测试站');
  assert.ok(found, '中台任务总览应看到该项目');
  console.log(`6️⃣ 中台任务总览：共 ${tl.body.tasks.length} 条，含「${found.projectName}」（状态 ${found.status}）✓`);

  // 7) 任务详情
  const detail = await get(`/admin/tasks/${found.taskId}`, token);
  assert.strictEqual(detail.body.ok, true);
  assert.ok(detail.body.task.stages.length >= 4, '详情应含 stages');
  assert.ok((detail.body.task.logs || []).length > 0, '详情应含日志');
  console.log(`7️⃣ 任务详情：stages ${detail.body.task.stages.length} 段、日志 ${detail.body.task.logs.length} 条 ✓`);

  // 8) 用户列表 + 模板库
  const users = await get('/admin/users', token);
  assert.ok(users.body.users.length >= 2, '用户列表应含 admin + 新开账号');
  const tpls = await get('/admin/templates', token);
  assert.ok(tpls.body.templates.length >= 3, '模板库应含 site/content/form');
  console.log(`8️⃣ 用户列表 ${users.body.users.length} 人 / 模板库 ${tpls.body.templates.map((t) => t.key).join(', ')} ✓`);

  // 9) FAILED 任务不可验收（状态机保护）
  const acc = await post(`/build/${found.taskId}/accept`, {}, userToken); // C-2：验收需登录 + 归属
  assert.strictEqual(acc.body.ok, false, 'FAILED 任务不应可验收');
  console.log('9️⃣ FAILED 任务验收被拒（状态机保护 ✓）');

  console.log('\n🎉 中台 API 冒烟测试全部通过');
  console.log(`   管理员: admin ｜ 冒烟任务: ${found.taskId}`);
}

run()
  .then(() => process.exit(0))
  .catch((e) => { console.error('\n❌ 失败:', e.message); console.error(e.stack); process.exit(1); });
