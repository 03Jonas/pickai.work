/**
 * JAI-work · 平台官网 dogfooding（端到端验证）
 * 场景：用平台自己的完整 HTTP 管线生成「JAI-work 平台官网」静态站
 *   HTTP 对话 API（site 模式，题库 17 题）→ C2 PRD → 锁定 → LLM 生成 → TESTING → PACKAGING 真 zip → 验收
 *
 * 验证点：
 *  1) 对话收敛出合法 answerJson
 *  2) C2 输出 site 骨架 4 页（P10-P13，含服务页）
 *  3) LLM 生成按模式固定输出 site 5 页（home/about/service/contact/activity，与导航自洽无死链）
 *  4) build → TESTING 全过 → PACKAGING 出真 zip
 *  5) zip 解压校验：5 页 + 资源 + DEPLOY.md + README
 *
 * 运行：node QA/jai-work-v1.0/tests/dogfood-site.test.js
 * 2026-09-30 起自包含：server.listen(0) 随机端口，注入 mock LLM（产物唯一路径 = LLM 生成，
 * 不消耗真实 Key、不依赖已启动的 dev server）。模板时代的「站名注入 / 主题 token」断言已随之移除。
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));
const { server } = require(path.join(ROOT, 'server/index.cjs'));
// 安全 P0 · C-1：主线接口需登录，测试进程签发 admin token（与 server 共用 data/.secret）
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const db = require(path.join(ROOT, 'server/db.cjs'));
const ADMIN_ROW = db.findUserByUsername(process.env.JAI_ADMIN_USER || 'admin');
const TOKEN = ADMIN_ROW ? auth.createToken(ADMIN_ROW) : null;

let BASE = '';

const post = async (p, body) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify(body || {}),
  });
  return res.json();
};
const getJson = async (p) => {
  // C-2：任务查询接口需登录 + 归属校验
  const res = await fetch(`${BASE}${p}`, {
    headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {},
  });
  return res.json();
};
const getRaw = async (url) => {
  const res = await fetch(url);
  return { status: res.status, text: await res.text() };
};

/** mock HTML（自洽，不引用本地资源 → 必过 c5 校验）；
 *  内容量按"合格产物"给足：C9 会按 PRD 用例逐条检查（页面可见内容 / 表单 / 联系方式） */
const CONTACT_FORM = '<form action="#"><input type="text" name="name" placeholder="你的称呼"><input type="tel" name="phone" placeholder="联系电话"><button type="submit">提交</button></form>';
const okHtml = (t) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>JAI-work 平台官网 · ${t}</title></head>
<body>
<nav><a href="home.html">首页</a><a href="about.html">关于我们</a><a href="service.html">服务</a><a href="contact.html">联系我们</a></nav>
<h1>JAI-work 平台官网</h1>
<p>${t} 页面：用中文描述你在做的产品或服务，JAI-work 会把它变成可以私有化部署的网站与工具。</p>
<p>我们提供从需求对话、方案确认到自动开发、自动测试与打包交付的完整链路，普通人也能独立完成。</p>
<p>联系方式：电话 020-8888-6666，邮箱 hello@example.com，地址广州市天河区。</p>
${t === 'contact' ? CONTACT_FORM : ''}
</body></html>`;

/** mock LLM：从 prompt 抽取目标 path，返回合法文件树 */
function mockCaller() {
  const fn = async (prompt) => {
    const want = [...prompt.matchAll(/"path":"([a-z0-9][a-z0-9-]*\.html|assets\/[a-z0-9][a-z0-9-]*\.(?:css|js))"/g)].map((m) => m[1]);
    const files = [...new Set(want)].map((p) => ({
      path: p,
      content: p.endsWith('.css') ? ':root { --color-primary: #1E40AF; }' : okHtml(p.replace('.html', '')),
    }));
    if (!files.length) files.push({ path: 'home.html', content: okHtml('home') });
    return JSON.stringify({ files, designNotes: 'mock 设计' });
  };
  fn.config = { source: 'mock', model: 'mock-1' };
  return fn;
}

/** async 包装 spawn（B-114：本机 spawnSync/execFileSync 对任意 exe 稳定 EBUSY，统一走异步） */
function execFileAsync(cmd, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('node:child_process');
    const proc = spawn(cmd, args, { stdio: 'pipe' });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch { /* 已退出 */ }
      reject(new Error(`${cmd} 执行超时（${timeoutMs}ms）`));
    }, timeoutMs);
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} 退出码 ${code}：${stderr.slice(0, 300)}`));
    });
  });
}

// 官网对话答案表（site 类型队列：F1-F7, U1-U5(+COLOR), T1-T5）
const PLAN = {
  F1: 'display',                                  // 给顾客/客户看
  F2: ['showcase', 'lead'],                       // 展示介绍 + 收集联系方式
  F3: ['main', 'about', 'service', 'contact'],    // 首页/关于/服务/联系
  F4: 'provide_once',                             // 内容我提供，放上去
  F5: 'display',                                  // 主要给人看
  F6: 'yes',                                      // 收集联系方式 → contact 页表单
  F7: 'yes',                                      // 做基础 SEO
  U1: ['public'],                                 // 公众浏览（无员工 → 不触发 R2）
  U2: 'medium',
  U3: 'normal',
  U4: 'both',
  U5: 'simple',                                   // 简洁商务
  COLOR: '',                                      // 跳过主色调自由输入
  T1: 'self_hosted',                              // 放自己服务器（私有化部署，平台卖点）
  T2: ['contact'],                                // 有客户联系方式
  T3: 'no',                                       // 无需登录
  T4: 'month',
  T5: 'none',                                     // 交付时给部署清单
};

async function run() {
  console.log('— 平台官网 dogfooding（端到端 · mock LLM）—\n');

  // 0) 起本地 server（随机端口）+ 注入 mock LLM
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  BASE = `http://127.0.0.1:${port}/api`;
  build.__setLlmCallerResolver(() => mockCaller());
  console.log(`0️⃣ server 已起: ${BASE}（已注入 mock LLM）`);

  // 1) 创建会话（A1 向导：官网 + 公司官网模板）
  const sess = await post('/session', {
    meta: {
      nickname: 'Jonas',
      project_name: 'JAI-work 平台官网',
      type: 'site',
      template_id: 'company_site',
      type_name: '官网/落地页',
    },
  });
  const sid = sess.sessionId;
  assert.ok(sid, '应返回 sessionId');
  console.log(`1️⃣ 会话创建：${sid}（首题：${sess.question?.id || '?'}）`);

  // 2) 逐题作答直到 done
  let cur = sess;
  let guard = 0;
  while (cur.kind === 'question' && guard++ < 40) {
    const qid = cur.question.id;
    const ans = PLAN[qid];
    if (ans === undefined) {
      // 题库新增题（如 doc 专属 D1/D2）：随便给第一个选项，保证流程能走完
      cur = await post('/chat', { sessionId: sid, answer: { questionId: qid, value: cur.question.options?.[0]?.key ?? 'x', raw: '（测试）' } });
      continue;
    }
    cur = await post('/chat', { sessionId: sid, answer: { questionId: qid, value: ans, raw: '' } });
  }
  assert.strictEqual(cur.kind, 'done', `对话应收敛，实际 ${cur.kind}`);
  assert.ok(cur.answerJson, '应收敛出 answerJson');
  console.log(`2️⃣ 对话收敛：${Object.keys(cur.answerJson.func || {}).length} 个功能答案`);

  // 3) C2 生成 PRD
  const prdR = await post('/prd', { sessionId: sid });
  assert.strictEqual(prdR.ok, true, `C2 buildPrd 应通过: ${prdR.errors?.join(',') || prdR.missing?.join(',')}`);
  assert.strictEqual(prdR.prd.project.type, 'site');
  const pids = prdR.prd.pages.map((p) => p.id).sort();
  assert.deepStrictEqual(pids, ['P10', 'P11', 'P12', 'P13'], 'site 骨架应为 4 页');
  console.log(`3️⃣ C2 PRD 生成：${prdR.prd.pages.map((p) => `${p.id}:${p.name}`).join(' / ')}`);

  // 4) 确认锁定
  const locked = await post('/prd/confirm', { sessionId: sid });
  assert.strictEqual(locked.ok, true, '确认应通过');
  console.log(`4️⃣ PRD 确认锁定（L${locked.prdStatus} v${locked.version}）`);

  // 5) 启动 build
  const start = await post('/build', { sessionId: sid });
  assert.strictEqual(start.ok, true, `startBuild 应成功: ${start.error}`);
  const taskId = start.taskId;
  console.log(`5️⃣ build 任务已起：${taskId}`);

  // 6) 轮询到 READY_FOR_REVIEW（HTTP 级）
  console.log('6️⃣ 轮询任务状态…');
  let task = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const res = await getJson(`/build/${taskId}`);
    if (!res.ok) throw new Error(`任务查询失败: ${res.error}`);
    task = res.task;
    if (['READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED'].includes(task.status)) break;
    await new Promise((s) => setTimeout(s, 500));
  }
  assert.strictEqual(task.status, 'READY_FOR_REVIEW', `任务应收敛到 READY_FOR_REVIEW，实际 ${task.status}（${task.error || ''}）`);
  assert.ok(task.c3Result?.ok, 'c3Result 应 ok');
  assert.strictEqual(task.buildSource, 'llm', '产物应来自 LLM 生成');
  console.log(`   ✅ 管线完成：${task.stages.map((s) => `${s.label}=${s.status}`).join(' / ')}`);

  // 7) ★ 回归断言：site 固定 5 页（home/about/service/contact/activity，导航无死链）
  const genPages = task.c3Result.pages.map((p) => path.basename(p)).sort();
  assert.deepStrictEqual(genPages, ['about.html', 'activity.html', 'contact.html', 'home.html', 'service.html'],
    `应按模式输出 site 5 页（含 activity，避免导航死链），实际 ${genPages.join(',')}`);
  console.log(`7️⃣ 生成页面：${genPages.join(', ')}（site 5 页固定，导航无死链 ✓）`);
  assert.ok((task.testReport || []).every((t) => t.ok), 'TESTING 报告应全过');
  console.log(`   ✅ 测试 ${task.testReport.length} 条全过：${task.testReport.map((t) => t.name).join(' / ')}`);
  // C-2：对外接口不再返回服务器绝对路径 packagePath，改以 packageName 判定交付包已生成
  assert.ok(task.packageName, `交付包文件名应存在: ${task.packageName}`);
  console.log(`   📦 交付包：${task.packageName}（${task.c3Result.pages.length} 页）`);

  // 8) 预览 HTTP 200 × 5 页
  for (const pg of genPages) {
    const res = await getRaw(`${task.previewUrl}/${pg}`);
    assert.strictEqual(res.status, 200, `${pg} 应 200`);
    assert.ok(!/\{\{[a-zA-Z]/.test(res.text), `${pg} 不应残留占位符`);
  }
  const css = await getRaw(`${task.previewUrl}/assets/styles.css`);
  assert.strictEqual(css.status, 200, 'styles.css 应 200');
  console.log(`8️⃣ 预览校验：${genPages.length} 页 + styles.css 全 200，无占位残留`);

  // 9) 验收 → DELIVERED
  const accept = await post(`/build/${taskId}/accept`);
  assert.strictEqual(accept.ok, true, '验收应通过');
  const afterAccept = await getJson(`/build/${taskId}`);
  assert.strictEqual(afterAccept.task.status, 'DELIVERED');
  console.log('9️⃣ 验收通过 → DELIVERED');

  // 10) zip 解压校验（PowerShell Expand-Archive，Git Bash unzip 对 \ 路径不稳）
  // C-2：HTTP 接口已不再对外返回绝对路径，测试改从服务端模块直接取（内部保留 packagePath）
  const zipPath = build.getTask(taskId).packagePath;
  const extractDir = path.join(path.dirname(zipPath), `${taskId}_dogfood_extract`);
  if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  const { execFileSync } = require('node:child_process');
  await execFileAsync('powershell', [
    '-NoProfile', '-NonInteractive', '-Command',
    `Expand-Archive -Path '${zipPath}' -DestinationPath '${extractDir}' -Force`,
  ], 30000);
  const expectFiles = [
    'src/pages/home.html', 'src/pages/about.html', 'src/pages/service.html',
    'src/pages/contact.html', 'src/pages/activity.html',
    'src/pages/assets/styles.css', 'DEPLOY.md', 'README.md',
  ];
  for (const f of expectFiles) {
    assert.ok(fs.existsSync(path.join(extractDir, f)), `zip 应含 ${f}`);
  }
  const dep = fs.readFileSync(path.join(extractDir, 'DEPLOY.md'), 'utf8');
  assert.ok(dep.includes('JAI-work 平台官网'), 'DEPLOY.md 应含项目名');
  assert.ok(dep.includes('测试报告'), 'DEPLOY.md 应含测试报告');
  console.log(`🔟 zip 解压校验：${expectFiles.length} 个关键文件全在，DEPLOY.md 含项目名+测试报告`);

  // 清理：停沙箱 + 删解压目录
  build.stopBuild(taskId);
  fs.rmSync(extractDir, { recursive: true, force: true });

  console.log('\n🎉 平台官网 dogfooding 全部通过');
  console.log(`   预览: ${task.previewUrl}`);
  console.log(`   交付包: ${zipPath}`);
  console.log(`   页面: ${genPages.join(', ')}`);

  await new Promise((r) => server.close(r));
}

run().then(() => process.exit(0)).catch((e) => { console.error('\n❌ dogfooding 失败:', e.message); console.error(e.stack); process.exit(1); });
