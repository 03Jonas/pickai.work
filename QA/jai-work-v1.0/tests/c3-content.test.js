/**
 * JAI-work · S1.3 · C3 引擎 content 类型冒烟测试
 * 场景：构造一个 B 类信息展示站 PRD（模拟 C2 输出）→ C3 build → 验证产物 + preview 可访问
 * 运行：node QA/c3-content.test.js
 *
 * 与 c3-build.test.js 的差异：
 * 1. project.type = 'content' → 走 scaffolds/content 脚手架
 * 2. 验证三页固定（home/list/detail），不依赖 prd.pages 裁剪
 * 3. 验证四套 COPY_TEMPLATES.content 文案差异化（business/vivid/professional/fresh）
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');

const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));

// ---- 工具：剥 HTML/CSS 注释后扫占位符残留（与 c3-build.test.js 保持一致）----
const stripComments = (s) => s
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const placeholders = (raw) => {
  const cleaned = stripComments(raw);
  return [...cleaned.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]);
};
const walkFiles = (dir) => {
  const out = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walkFiles(p));
    else if (/\.(html|css|js|md|json|txt)$/.test(n)) out.push(p);
  }
  return out;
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

const prd = {
  project: {
    name: '示例工作室',
    desc: '用心分享，定期更新',
    type: 'content',
    template_id: 'content_news',
    complexity: 'L1',
    estMinutes: 5,
  },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'list', name: '列表', route: 'list.html' },
    { id: 'detail', name: '详情', route: 'detail.html' },
  ],
  features: [
    { id: 'F08', label: '内容展示', module: 'content.publish', desc: '分类列表+详情+最新动态' },
  ],
  dataModel: [],
  auth: { login: false, admin: false },
  security: { level: 'basic' },
  tests: [],
  defaults: [],
  meta: { from: { projectId: 'p_test_c3_content_01' }, version: 'v1.0.test', locked: true },
};

const answerJson = {
  meta: { project_name: '示例工作室', type: 'content' },
  user: {
    U1: { label: 'display', labels: ['display'], raw: '纯展示' },
    U5: { label: 'business', raw: '专业蓝' },
  },
  func: { F8: { label: 'display' } },
  tech: { T1: { label: 'self_hosted' } },
};

async function run() {
  console.log('— 开始 C3 引擎 content 类型冒烟测试 —');

  // 1) build
  const r = await c3.build({ prd, answerJson });
  assert.strictEqual(r.ok, true, `build 应成功: ${r.error}`);
  assert.ok(r.previewUrl, '应返回 previewUrl');
  assert.ok(r.pidHandle, '应返回 pidHandle');
  console.log(`✅ build 成功`);
  console.log(`   workdir: ${r.workdir}`);
  console.log(`   previewUrl: ${r.previewUrl}`);
  console.log(`   files: ${r.files}, pages: ${r.pages.length}`);

  // 2) 验证三页固定（home/list/detail）
  const pageNames = r.pages.map((p) => path.basename(p)).sort();
  assert.deepStrictEqual(
    pageNames,
    ['detail.html', 'home.html', 'list.html'],
    `content 类型应保留 home/list/detail 三页，实际: ${pageNames.join(', ')}`
  );
  console.log('✅ content 三页固定保留（home/list/detail）');

  // 3) 验证占位符零残留
  const allFiles = walkFiles(path.join(r.workdir, 'src'));
  const leftover = [];
  for (const f of allFiles) {
    const body = fs.readFileSync(f, 'utf8');
    const phs = placeholders(body);
    if (phs.length) leftover.push({ file: path.relative(r.workdir, f), keys: [...new Set(phs)] });
  }
  assert.deepStrictEqual(leftover, [], `不应有未替换占位符：${JSON.stringify(leftover)}`);
  console.log('✅ 占位符替换完成（扫描所有生成文件，无 {{xxx}} 残留）');

  // 4) 验证业务文案注入（business 风格）
  const homeHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'home.html'), 'utf8');
  assert.ok(homeHtml.includes('动态 · 公告'), 'home.html 应含 business 风格 heroEyebrow');
  assert.ok(homeHtml.includes('想了解更多信息？'), 'home.html 应含 business 风格 ctaTitle');
  assert.ok(homeHtml.includes('联系我们'), 'home.html 应含 business 风格 ctaButton');
  assert.ok(homeHtml.includes('示例工作室'), 'home.html 应含站点名');
  console.log('✅ business 风格文案注入完成（heroEyebrow/ctaTitle/ctaButton）');

  // 5) 验证 CSS token 注入
  const cssText = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'assets', 'styles.css'), 'utf8');
  assert.ok(cssText.includes('--color-primary:'), 'styles.css 应有 --color-primary 变量');
  // business 风格主色应为 #1E40AF
  assert.ok(cssText.includes('--color-primary: #1E40AF'), 'styles.css 应注入 business 风格主色 #1E40AF');
  console.log('✅ CSS 主题 token 注入完成（business 主色 #1E40AF）');

  // 6) 验证 HTTP 200 三页
  const baseUrl = r.previewUrl;
  for (const p of ['home.html', 'list.html', 'detail.html']) {
    const res = await get(`${baseUrl}/${p}`);
    assert.strictEqual(res.status, 200, `${p} 应 200，实际 ${res.status}`);
    assert.ok(res.body.includes('示例工作室'), `${p} HTTP 响应应含站名`);
  }
  console.log('✅ preview /home.html /list.html /detail.html 三页 HTTP 200');

  // 7) 验证 detail.html 加载示例数据（JS 渲染）
  const detailRes = await get(`${baseUrl}/detail.html?id=n1`);
  assert.strictEqual(detailRes.status, 200, 'detail.html?id=n1 应 200');
  // detail.html 是 JS 渲染的（articleHead/articleBody/prevNext 是空 div 由 main.js 填充）
  // 静态 HTML 应只含空 div
  assert.ok(detailRes.body.includes('id="articleHead"'), 'detail.html 应含 articleHead 容器');
  assert.ok(detailRes.body.includes('id="articleBody"'), 'detail.html 应含 articleBody 容器');
  console.log('✅ detail.html 容器结构正确（articleHead/articleBody）');

  // 8) 验证 assets 可达
  const cssRes = await get(`${baseUrl}/assets/styles.css`);
  assert.strictEqual(cssRes.status, 200, 'styles.css 应 200');
  const jsRes = await get(`${baseUrl}/assets/main.js`);
  assert.strictEqual(jsRes.status, 200, 'main.js 应 200');
  const dataRes = await get(`${baseUrl}/assets/data.js`);
  assert.strictEqual(dataRes.status, 200, 'data.js 应 200');
  console.log('✅ preview /assets/* 资源全部 HTTP 200');

  // 9) 验证 COPY_TEMPLATES.content 四套差异化
  const CT = c3.COPY_TEMPLATES.content;
  assert.ok(CT.business.heroEyebrow !== CT.vivid.heroEyebrow, 'business vs vivid heroEyebrow 应不同');
  assert.ok(CT.professional.ctaButton !== CT.fresh.ctaButton, 'professional vs fresh ctaButton 应不同');
  console.log('✅ COPY_TEMPLATES.content 四套文案差异化（business/vivid/professional/fresh）');

  // 10) 停止沙箱
  const stopped = c3.stopServer(r.pidHandle);
  assert.ok(stopped, 'stopServer 应返回 true');
  console.log('✅ 沙箱已停止');

  console.log('\n🎉 C3 引擎 content 类型冒烟测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); process.exit(1); });
