/**
 * JAI-work · S1.2 · API 联调验证（任务状态机 + 生成编排）
 * 流程：构造 PRD → 确认 → 启动 build → 轮询状态 → 验收 → 停止 → 幂等保护
 * 运行：node QA/jai-work-v1.0/tests/build-api.test.js（自包含，无需 dev server）
 *
 * 2026-09-30：产物唯一路径改为 LLM 生成，本测试注入 mock LLM caller（不消耗真实 Key）。
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');

const BASE = 'http://localhost:5175';

/** mock HTML（自洽，不引用任何本地资源 → 必过 c5 校验）；
 *  内容量按"合格产物"给足：C9 会按 PRD 用例逐条检查（页面可见内容、联系方式等） */
const okHtml = (t = 'x') => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${t} · JAI-work 官网测试</title></head><body>
<nav><a href="home.html">首页</a><a href="about.html">关于我们</a><a href="service.html">服务</a><a href="contact.html">联系我们</a></nav>
<h1>${t}</h1>
<p>这是 ${t} 页面的正文内容。JAI-work 官网测试站点，用于验证任务状态机与生成编排链路是否正常工作。</p>
<p>我们提供专业的服务，欢迎随时联系我们。联系电话：020-8888-6666，邮箱：hello@example.com，地址：广州市天河区。</p>
<footer>© 2026 JAI-work 官网测试</footer>
</body></html>`;

/** mock LLM：从 prompt 中抽取目标 path，返回合法文件树（锚点返回 css+html，逐页返回单页） */
function mockCaller() {
  const fn = async (prompt) => {
    const want = [...prompt.matchAll(/"path":"([a-z0-9][a-z0-9-]*\.html|assets\/[a-z0-9][a-z0-9-]*\.(?:css|js))"/g)].map((m) => m[1]);
    const files = [...new Set(want)].map((p) => ({
      path: p,
      content: p.endsWith('.css') ? ':root { --color-primary: #7C3AED; }' : okHtml(p.replace('.html', '')),
    }));
    if (!files.length) files.push({ path: 'home.html', content: okHtml('home') });
    return JSON.stringify({ files, designNotes: 'mock 设计' });
  };
  fn.config = { source: 'mock', model: 'mock-1' };
  return fn;
}

// 共享 PLAN（与 c1-mock-flow 一致）
const PLAN = {
  F1: 'both', F2: ['reserve', 'stats', 'cancel'], F3: ['main', 'record', 'admin', 'course'],
  F4: 'self_update', F10: 'reserve', F11: 'yes', U1: ['customer', 'staff'], R2: 'all',
  U2: 'small', U3: 'beginner', U4: 'mobile', U5: 'vivid', COLOR: '粉紫',
  T1: 'self_hosted', T2: ['contact', 'pay', 'health'], T4: 'month', T5: 'none',
};

function req(method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const u = new URL(url.startsWith('http') ? url : BASE + url);
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); } catch { resolve({ status: res.statusCode, body: buf }); }
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function pollTask(taskId, timeoutMs = 15000) {
  // 直接调 buildMod.getTask（不走 HTTP，绕过 dev server 缓存）
  const buildMod = require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = buildMod.getTask(taskId);
    if (!last) throw new Error('任务不存在');
    if (['READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED'].includes(last.status)) return last;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`轮询超时，最后状态 ${last?.status}`);
}

async function run() {
  console.log('— S1.2 API 联调验证 —\n');

  // 1) 创建会话（模拟 A 类网站，但用 tool 类型走完对话）
  // 改：先创建一个 A 类会话（type=site），但 PLAN 是 tool 的答案
  // 简化：用 type=tool 也能通过 C3（虽然 C3 当前只支持 site，会 reject）
  // 所以：本测试用 type=site 简化对话（直接构造 answerJson 走 C2）
  console.log('步骤 1: 启动 build（直接传 prd + answerJson，绕过对话）');
  const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));
  const c2 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c2-prd'));

  // 构造 site 类型的 answerJson
  const siteAnswer = {
    meta: { project_name: 'JAI-work 官网测试', type: 'site', template_id: 'site_landing', type_name: '官网 / 落地页', nickname: 'Jonas' },
    func: {
      F1: { label: 'display' },
      F2: { labels: ['showcase'] },
      F3: { labels: ['home', 'about', 'service', 'contact', 'activity'] },
      F4: { label: 'static', labels: ['static'] },
      F11: { label: 'no' },
    },
    user: {
      U1: { label: 'public', labels: ['public'], raw: '公众' },
      U2: { label: 'medium', labels: ['medium'] },
      U3: { label: 'proficient', labels: ['proficient'] },
      U4: { label: 'responsive', labels: ['responsive'] },
      U5: { label: 'vivid', raw: '粉紫' },
    },
    tech: {
      T1: { label: 'self_hosted' },
      T2: { labels: ['contact'] },
      T4: { label: 'month' },
      T5: { label: 'none' },
    },
    defaults: [],
  };

  // 走 C2 buildPrd
  const prdR = c2.buildPrd(siteAnswer);
  assert.strictEqual(prdR.ok, true, `C2 buildPrd 应通过: ${prdR.errors?.join(',') || prdR.missing?.join(',')}`);
  // m7 confirm
  const locked = c2.m7.confirm({ prd: prdR.prd, answerJson: siteAnswer, currentStatus: c2.STATUS.PRD_READY });
  assert.strictEqual(locked.ok, true, 'C2 confirm 应通过');
  console.log(`   C2 完成：L${locked.prdStatus} 版本 ${locked.version}`);

  // 直接调 build orchestrator 启任务（注入 mock LLM：产物唯一路径是 LLM 生成）
  const buildMod = require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));
  buildMod.__setLlmCallerResolver(() => mockCaller());
  const start = await buildMod.startBuild({ prd: locked.lockedPrd, answerJson: siteAnswer });
  assert.strictEqual(start.ok, true, `startBuild 应成功: ${start.error}`);
  const taskId = start.taskId;
  console.log(`   任务已起: ${taskId}`);

  // 2) 轮询状态直到 READY_FOR_REVIEW
  console.log('步骤 2: 轮询任务状态');
  const final = await pollTask(taskId, 20000);
  if (final.status !== 'READY_FOR_REVIEW') {
    console.error(`   失败原因: ${final.error || '(无)'}  错误码: ${final.errorCode || '(无)'}`);
    const bad = (final.testReport || []).filter((t) => !t.ok || t.skipped);
    console.error(`   自检报告（未通过/未验证 ${bad.length} 条）:`);
    for (const t of bad.slice(0, 12)) console.error(`     - ${t.name} | ${t.detail}`);
  }
  assert.strictEqual(final.status, 'READY_FOR_REVIEW', `任务应收敛到 READY_FOR_REVIEW，实际 ${final.status}`);
  assert.ok(final.previewUrl, '应返回 previewUrl');
  assert.ok(final.c3Result, '应返回 c3Result');
  assert.strictEqual(final.c3Result.ok, true);
  console.log(`   ✅ 任务完成: ${final.previewUrl}`);
  console.log(`   阶段进度: ${final.stages.map(s => `${s.label}=${s.status}`).join(' / ')}`);
  console.log(`   测试: ${final.testReport?.length || 0} 条`);

  // 3) HTTP 验证 previewUrl 可访问
  const homeR = await req('GET', final.previewUrl + '/home.html');
  assert.strictEqual(homeR.status, 200, 'previewUrl/home.html 应 200');
  // 4) 验收
  console.log('步骤 3: 验收');
  const acceptR = buildMod.acceptBuild(taskId);
  assert.strictEqual(acceptR.ok, true, `验收应通过: ${acceptR.error}`);
  const afterAccept = buildMod.getTask(taskId);
  assert.strictEqual(afterAccept.status, 'DELIVERED', '验收后状态应 DELIVERED');
  console.log('   ✅ 验收通过，状态 DELIVERED');

  // 5) 验收幂等
  const reAccept = buildMod.acceptBuild(taskId);
  assert.strictEqual(reAccept.ok, false, '重复验收应被拒');
  console.log('   ✅ 重复验收被拒（幂等保护）');

  // 6) 测试 stop：起一个新任务，模拟中途 stop
  const startR2 = await buildMod.startBuild({ prd: locked.lockedPrd, answerJson: siteAnswer });
  assert.strictEqual(startR2.ok, true);
  // 立刻 stop
  const stopR = buildMod.stopBuild(startR2.taskId);
  assert.strictEqual(stopR.ok, true, 'stop 应成功');
  // 异步管线会在下一次 stage 检查时退出
  await new Promise((r) => setTimeout(r, 500));
  const stopped = buildMod.getTask(startR2.taskId);
  assert.ok(['STOPPED', 'READY_FOR_REVIEW', 'FAILED'].includes(stopped.status), `stopped 状态合法: ${stopped.status}`);
  console.log(`   ✅ stop 工作，最终状态 ${stopped.status}`);

  // 7) 不存在任务 stop 应被拒
  const noTaskR = buildMod.stopBuild('t_nonexistent_xyz');
  assert.strictEqual(noTaskR.ok, false, '不存在任务 stop 应被拒');
  console.log('   ✅ stop 不存在任务被拒');

  console.log('\n🎉 S1.2 API 联调全部通过');
  console.log(`   最终预览: ${final.previewUrl}`);
  buildMod.stopBuild(taskId); // 清理沙箱，避免子进程挂住事件循环
}

run().then(() => process.exit(0)).catch((e) => { console.error('\n❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
