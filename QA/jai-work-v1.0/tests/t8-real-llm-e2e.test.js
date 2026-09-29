/**
 * JAI-work · T8 · 真 LLM 全链路验证（一次性脚本，非常规 QA）
 * 场景：06 任务表 T8 完成标志——「做个搬家公司官网」→ LLM 生成的任意外观网站可交付
 * 运行：node QA/jai-work-v1.0/tests/t8-real-llm-e2e.test.js
 * 说明：使用平台 model_configs 兜底 Key 真调用 LLM；产物写 tmp 并起沙箱探测；测完清理。
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');

const c5 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c5-generate/src/index'));
const { probe } = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c5-generate/src/probe'));
const { startServer, stopServer } = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/sandbox'));
const db = require(path.join(__dirname, '../../../jai-work-v1.0/server/db.cjs'));
const llm = require(path.join(__dirname, '../../../jai-work-v1.0/server/llm.cjs'));

const PRD = {
  project: { name: '安心搬家', desc: '同城搬家一站式服务：居民搬家、办公室搬迁、小件快运，全程搬运保护，按时计价不加价', type: 'site', complexity: 'L1' },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'about', name: '关于我们', route: 'about.html' },
    { id: 'service', name: '服务范围', route: 'service.html' },
    { id: 'contact', name: '联系我们', route: 'contact.html' },
    { id: 'activity', name: '搬家攻略', route: 'activity.html' },
  ],
  features: [{ id: 'showcase', label: '案例展示', module: 'site.showcase', desc: '展示搬家案例与服务保障' }],
  dataModel: [], auth: { login: false, admin: false }, security: { level: 'basic' },
  tests: [], defaults: [],
  meta: { from: { projectId: 'p_test_t8_real' }, version: 'v1.0.test', locked: true },
};
const AJ = { user: { U5: { label: 'business' } }, func: {}, tech: {} };

async function run() {
  console.log('— T8 真 LLM 全链路验证：做个搬家公司官网 —');

  const caller = llm.makeCaller(null); // 平台 model_configs 兜底 Key
  assert.ok(caller, '平台应有可用 model_configs Key（agnes-3.0-flash），否则本测试无法验证');
  console.log(`LLM 来源: ${caller.config.source} / ${caller.config.model} @ ${caller.config.apiBase}`);

  // 1. 生成
  const t0 = Date.now();
  const gen = await c5.generate({ prd: PRD, answerJson: AJ, caller });
  assert.ok(gen.ok, `LLM 生成应成功: ${gen.error}${gen.errors ? ' / ' + JSON.stringify(gen.errors.slice(0, 3)) : ''}`);
  console.log(`✅ 生成成功: ${gen.files.length} 个文件，耗时 ${Math.round((Date.now() - t0) / 1000)}s`);
  for (const l of gen.attemptsLog) console.log(`   - ${l}`);

  // 2. 落盘 + 起沙箱
  const workdir = path.join(require('node:os').tmpdir(), 'jai-gen', 'p_test_t8_real');
  if (fs.existsSync(workdir)) fs.rmSync(workdir, { recursive: true, force: true });
  const pagesDir = path.join(workdir, 'src', 'pages');
  fs.mkdirSync(path.join(pagesDir, 'assets'), { recursive: true });
  for (const f of gen.files) {
    const dst = path.join(pagesDir, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, f.content, 'utf8');
  }
  const server = await startServer({ workdir: pagesDir });
  console.log(`✅ 沙箱已起: ${server.port}`);

  // 3. 静态探测
  const pages = gen.files.filter((f) => f.path.endsWith('.html')).map((f) => f.path);
  const pr = await probe({ previewUrl: `http://localhost:${server.port}`, pages, workdir: pagesDir });
  console.log(`探测结果: ${pr.ok ? '全部通过' : '有失败项'}`);
  for (const e of pr.errors) console.log(`   ❌ [${e.type}] ${e.file}: ${e.message}`);
  assert.ok(pr.ok, `静态探测应全过`);

  // 4. 业务合理性抽检（home 应含搬家相关词，不是模板复读）
  const home = gen.files.find((f) => f.path === 'home.html').content;
  const bizHit = /搬家|搬迁|搬运/.test(home);
  console.log(`✅ 业务贴合度抽检: home.html ${bizHit ? '含' : '不含'}搬家业务词`);
  assert.ok(bizHit, 'LLM 生成内容应贴合业务（含搬家词）');

  // 5. 清理
  stopServer(server.pid);
  console.log('\n🎉 T8 真 LLM 全链路验证通过（生成→校验→试跑→探测→业务贴合）');
}

run().catch((e) => { console.error('❌ 验证失败:', e.message); console.error(e.stack); process.exit(1); });
