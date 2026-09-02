/**
 * JAI-work · S1.2 · C3 引擎冒烟测试
 * 场景：构造一个 A 类静态站 PRD（模拟 C2 输出）→ C3 build → 验证产物 + preview 可访问
 * 运行：node QA/c3-build.test.js
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');

const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));

// ---- 构造 PRD（与 C2 输出 schema v0.1 一致）----
const prd = {
  project: {
    name: 'JAI-work 官网',
    desc: 'AI 自动编程平台 · 说人话，做应用',
    type: 'site',
    template_id: 'site_landing',
    complexity: 'L1',
    estMinutes: 8,
  },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'about', name: '关于', route: 'about.html' },
    { id: 'service', name: '服务', route: 'service.html' },
    { id: 'contact', name: '联系', route: 'contact.html' },
    { id: 'activity', name: '动态', route: 'activity.html' },
  ],
  features: [
    { id: 'F01', label: '品牌官网', module: 'site.showcase', desc: '产品介绍 + 卖点 + 联系' },
  ],
  dataModel: [],
  auth: { login: false, admin: false },
  security: { level: 'basic' },
  tests: [],
  defaults: [],
  meta: { from: { projectId: 'p_test_c3_01' }, version: 'v1.0.test', locked: true },
};

const answerJson = {
  meta: { project_name: 'JAI-work 官网', type: 'site' },
  user: {
    U1: { label: 'member', labels: ['member'], raw: '给会员看' },
    U5: { label: 'vivid', raw: '粉紫' },
  },
  func: { F1: { label: 'display' }, F2: { labels: [] }, F3: { labels: [] } },
  tech: { T1: { label: 'self_hosted' }, T2: { labels: [] } },
};

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    }).on('error', reject);
  });
}

async function run() {
  console.log('— 开始 C3 引擎冒烟测试 —');

  // 1) build
  const r = await c3.build({ prd, answerJson });
  assert.strictEqual(r.ok, true, `build 应成功: ${r.error}`);
  assert.ok(r.previewUrl, '应返回 previewUrl');
  assert.ok(r.pidHandle, '应返回 pidHandle');
  console.log(`✅ build 成功`);
  console.log(`   workdir: ${r.workdir}`);
  console.log(`   previewUrl: ${r.previewUrl}`);
  console.log(`   files: ${r.files}, pages: ${r.pages.length}`);
  console.log(`   buildMs: ${r.buildMs}ms`);

  // 2) 验证占位符已注入（home.html 不应含 {{siteName}}）
  const homePath = path.join(r.workdir, 'src', 'pages', 'home.html');
  const homeHtml = require('node:fs').readFileSync(homePath, 'utf8');
  assert.ok(!homeHtml.includes('{{siteName}}'), 'home.html 不应含未替换的 {{siteName}}');
  assert.ok(homeHtml.includes('JAI-work 官网'), 'home.html 应含站名');
  // 关键回归断言：扫所有生成文件，无任何 {{xxx}} 残留（S1.2 E2E 发现 heroCta 等 40+ key 漏）
  // 先剥离 HTML/CSS 注释（脚手架 styles.css 顶部有 `{{xxx}}` 演示注释），再扫占位符
  const stripComments = (s) => s
    .replace(/<!--[\s\S]*?-->/g, '')   // HTML 注释
    .replace(/\/\*[\s\S]*?\*\//g, ''); // CSS 注释
  const placeholders = (raw) => {
    const cleaned = stripComments(raw);
    return [...cleaned.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]);
  };
  const walkFiles = (dir) => {
    const fs2 = require('node:fs');
    const out = [];
    for (const n of fs2.readdirSync(dir)) {
      const p = path.join(dir, n);
      const st = fs2.statSync(p);
      if (st.isDirectory()) out.push(...walkFiles(p));
      else if (/\.(html|css|js|md|json|txt)$/.test(n)) out.push(p);
    }
    return out;
  };
  const allFiles = walkFiles(path.join(r.workdir, 'src'));
  const leftover = [];
  for (const f of allFiles) {
    const body = require('node:fs').readFileSync(f, 'utf8');
    const phs = placeholders(body);
    if (phs.length) leftover.push({ file: path.relative(r.workdir, f), keys: [...new Set(phs)] });
  }
  assert.deepStrictEqual(leftover, [], `不应有未替换占位符：${JSON.stringify(leftover)}`);
  console.log('✅ 占位符替换完成（扫描所有生成文件，无 {{xxx}} 残留）');

  // 3) 验证 CSS token 注入（assets 已移到 pages 下，HTML 用相对路径引用）
  const cssPath = path.join(r.workdir, 'src', 'pages', 'assets', 'styles.css');
  const cssText = require('node:fs').readFileSync(cssPath, 'utf8');
  assert.ok(!cssText.includes('{{primaryColor}}'), 'styles.css 不应含未替换的 {{primaryColor}}');
  assert.ok(cssText.includes('--color-primary:'), 'styles.css 应有 --color-primary 变量');
  console.log('✅ CSS 主题 token 注入完成');

  // 4) 验证 HTTP 200
  const homeRes = await get(r.previewUrl + '/home.html');
  assert.strictEqual(homeRes.status, 200, `home.html 应 200，实际 ${homeRes.status}`);
  assert.ok(homeRes.body.includes('JAI-work 官网'), 'home.html HTTP 响应应含站名');
  console.log('✅ preview /home.html HTTP 200');

  // 5) 验证资源可达（沙箱 root 是 src/pages，HTML 用 assets/styles.css 引用 → http://host:port/assets/styles.css）
  const baseUrl = r.previewUrl; // 形如 http://localhost:3001
  const cssDirect = await get(baseUrl + '/assets/styles.css');
  assert.strictEqual(cssDirect.status, 200, `styles.css 应 200，实际 ${cssDirect.status}`);
  assert.ok(cssDirect.body.includes('--color-primary'), 'styles.css HTTP 响应应有 --color-primary');
  console.log('✅ preview /assets/styles.css HTTP 200');

  // 6) 验证 about.html
  const aboutRes = await get(baseUrl + '/about.html');
  assert.strictEqual(aboutRes.status, 200, 'about.html 应 200');
  console.log('✅ preview /about.html HTTP 200');

  // 7) 验证根路径 / → 沙箱会找 src/pages/index.html（不存在）→ 但 home.html 存在
  // 我们的脚手架是 home.html 为主入口，所以 / 会 404。直接确认其他页面 OK 即可。

  // 7) 停止沙箱
  const stopped = c3.stopServer(r.pidHandle);
  assert.ok(stopped, 'stopServer 应返回 true');
  console.log('✅ 沙箱已停止');

  console.log('\n🎉 C3 引擎冒烟测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); process.exit(1); });
