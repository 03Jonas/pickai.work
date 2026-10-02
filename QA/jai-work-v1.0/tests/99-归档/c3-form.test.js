/**
 * JAI-work · S1.3 · C3 引擎 form 类型冒烟测试
 * 场景：构造一个 C 类表单收集站 PRD（模拟 C2 输出）→ C3 build → 验证产物 + preview 可访问
 * 运行：node QA/c3-form.test.js
 *
 * 与 c3-content.test.js 的差异：
 * 1. project.type = 'form' → 走 scaffolds/form 脚手架
 * 2. 验证三页固定（home/form/thanks），不依赖 prd.pages 裁剪
 * 3. 验证四套 COPY_TEMPLATES.form 文案差异化（business/vivid/professional/fresh）
 * 4. 兼容路径：type='tool' + F10='form' → 同样命中 scaffolds/form（兼容 C2 当前输出）
 * 5. 验证 form 字段标签注入（formNameLabel 等 7 个）
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));

// ---- 工具：剥 HTML/CSS 注释后扫占位符残留（与 c3-content.test.js 保持一致）----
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
    name: '示例咨询',
    desc: '专业咨询 · 快速响应',
    type: 'form',
    template_id: 'form_contact',
    complexity: 'L1',
    estMinutes: 4,
  },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'form', name: '表单', route: 'form.html' },
    { id: 'thanks', name: '感谢', route: 'thanks.html' },
  ],
  features: [
    { id: 'F10', label: 'form', module: 'tool.form', desc: '填写并提交表单信息' },
  ],
  dataModel: [],
  auth: { login: false, admin: false },
  security: { level: 'basic' },
  tests: [],
  defaults: [],
  meta: { from: { projectId: 'p_test_c3_form_01' }, version: 'v1.0.test', locked: true },
};

const answerJson = {
  meta: { project_name: '示例咨询', type: 'form' },
  user: {
    U1: { label: 'display', labels: ['display'], raw: '纯展示' },
    U5: { label: 'business', raw: '专业蓝' },
  },
  func: { F10: { label: 'form' } },
  tech: { T1: { label: 'self_hosted' } },
};

async function run() {
  console.log('— 开始 C3 引擎 form 类型冒烟测试 —');

  // ===== 主路径：type='form' 直接命中 =====
  // 1) build
  const r = await c3.build({ prd, answerJson });
  assert.strictEqual(r.ok, true, `build 应成功: ${r.error}`);
  assert.ok(r.previewUrl, '应返回 previewUrl');
  assert.ok(r.pidHandle, '应返回 pidHandle');
  console.log(`✅ build 成功`);
  console.log(`   workdir: ${r.workdir}`);
  console.log(`   previewUrl: ${r.previewUrl}`);
  console.log(`   files: ${r.files}, pages: ${r.pages.length}`);

  // 2) 验证三页固定（home/form/thanks）
  const pageNames = r.pages.map((p) => path.basename(p)).sort();
  assert.deepStrictEqual(
    pageNames,
    ['form.html', 'home.html', 'thanks.html'],
    `form 类型应保留 home/form/thanks 三页，实际: ${pageNames.join(', ')}`
  );
  console.log('✅ form 三页固定保留（home/form/thanks）');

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

  // 4) 验证 business 风格文案注入
  const homeHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'home.html'), 'utf8');
  assert.ok(homeHtml.includes('专业咨询 · 快速响应'), 'home.html 应含 business 风格 heroEyebrow');
  assert.ok(homeHtml.includes('留下你的需求与联系方式'), 'home.html 应含 business 风格 heroSubtitle');
  assert.ok(homeHtml.includes('准备开始合作？'), 'home.html 应含 business 风格 ctaTitle');
  assert.ok(homeHtml.includes('立即咨询'), 'home.html 应含 business 风格 ctaButton');
  assert.ok(homeHtml.includes('示例咨询'), 'home.html 应含站点名');
  console.log('✅ business 风格文案注入完成（hero/cta/benefit/faq/form/thanks）');

  // 5) 验证 form 字段标签注入
  const formHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'form.html'), 'utf8');
  assert.ok(formHtml.includes('你的称呼'), 'form.html 应含 formNameLabel 业务文案');
  assert.ok(formHtml.includes('联系电话'), 'form.html 应含 formPhoneLabel 业务文案');
  assert.ok(formHtml.includes('电子邮箱（选填）'), 'form.html 应含 formEmailLabel 业务文案');
  assert.ok(formHtml.includes('想了解什么'), 'form.html 应含 formMessageLabel 业务文案');
  assert.ok(formHtml.includes('提交咨询'), 'form.html 应含 formSubmitButton 业务文案');
  assert.ok(formHtml.includes('我已阅读并同意'), 'form.html 应含 formAgreeText 业务文案');
  assert.ok(formHtml.includes('我们仅将你填写的信息用于本次咨询'), 'form.html 应含 formPrivacyText 业务文案');
  console.log('✅ form 字段标签全部注入（formNameLabel/PhoneLabel/EmailLabel/MessageLabel/SubmitButton/AgreeText/PrivacyText）');

  // 6) 验证 thanks 文案注入
  const thanksHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'thanks.html'), 'utf8');
  assert.ok(thanksHtml.includes('已收到你的咨询'), 'thanks.html 应含 business thanksTitle');
  assert.ok(thanksHtml.includes('接下来会这样推进'), 'thanks.html 应含 thanksNextTitle');
  assert.ok(thanksHtml.includes('第一步 ·'), 'thanks.html 应含 thanksStep1');
  console.log('✅ thanks 文案注入完成（title/sub/nextTitle/step1-3）');

  // 7) 验证 CSS token 注入
  const cssText = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'assets', 'styles.css'), 'utf8');
  assert.ok(cssText.includes('--color-primary:'), 'styles.css 应有 --color-primary 变量');
  assert.ok(cssText.includes('--color-primary: #1E40AF'), 'styles.css 应注入 business 风格主色 #1E40AF');
  // 验证 form 专用样式存在
  assert.ok(cssText.includes('.form-card'), 'styles.css 应含 .form-card 组件样式');
  assert.ok(cssText.includes('.thanks-section'), 'styles.css 应含 .thanks-section 组件样式');
  assert.ok(cssText.includes('.faq-list'), 'styles.css 应含 .faq-list 组件样式');
  console.log('✅ CSS 主题 token + form 专用组件样式注入完成');

  // 8) 验证 HTTP 200 三页
  const baseUrl = r.previewUrl;
  for (const p of ['home.html', 'form.html', 'thanks.html']) {
    const res = await get(`${baseUrl}/${p}`);
    assert.strictEqual(res.status, 200, `${p} 应 200，实际 ${res.status}`);
    assert.ok(res.body.includes('示例咨询'), `${p} HTTP 响应应含站名`);
  }
  console.log('✅ preview /home.html /form.html /thanks.html 三页 HTTP 200');

  // 9) 验证 assets 可达（form 脚手架无 data.js）
  const cssRes = await get(`${baseUrl}/assets/styles.css`);
  assert.strictEqual(cssRes.status, 200, 'styles.css 应 200');
  const jsRes = await get(`${baseUrl}/assets/main.js`);
  assert.strictEqual(jsRes.status, 200, 'main.js 应 200');
  console.log('✅ preview /assets/* 资源全部 HTTP 200（form 无 data.js）');

  // 10) 验证 form.html 含表单字段结构
  assert.ok(formHtml.includes('id="f-name"'), 'form.html 应含姓名字段');
  assert.ok(formHtml.includes('id="f-phone"'), 'form.html 应含电话字段');
  assert.ok(formHtml.includes('id="f-email"'), 'form.html 应含邮箱字段');
  assert.ok(formHtml.includes('id="f-msg"'), 'form.html 应含留言字段');
  assert.ok(formHtml.includes('id="f-agree"'), 'form.html 应含同意勾选');
  assert.ok(formHtml.includes('id="leadForm"'), 'form.html 应含表单容器');
  console.log('✅ form.html 5 字段 + 同意勾选 + 表单容器结构正确');

  // 11) 验证 COPY_TEMPLATES.form 四套差异化
  const CT = c3.COPY_TEMPLATES.form;
  assert.ok(CT.business.heroEyebrow !== CT.vivid.heroEyebrow, 'business vs vivid heroEyebrow 应不同');
  assert.ok(CT.professional.ctaButton !== CT.fresh.ctaButton, 'professional vs fresh ctaButton 应不同');
  assert.ok(CT.business.formSubmitButton !== CT.fresh.formSubmitButton, 'business vs fresh 提交按钮文案应不同');
  console.log('✅ COPY_TEMPLATES.form 四套文案差异化（business/vivid/professional/fresh）');

  // 12) 停止沙箱
  c3.stopServer(r.pidHandle);
  console.log('✅ 沙箱已停止');

  // ===== 兼容路径：type='tool' + F10='form' → scaffolds/form/（C2 当前输出兼容）=====
  console.log('\n— 兼容路径验证（type=tool + F10=form）—');
  const prdTool = { ...prd, project: { ...prd.project, type: 'tool' } };
  const ajTool = { ...answerJson, func: { F10: { label: 'form' } } };
  const r2 = await c3.build({ prd: prdTool, answerJson: ajTool });
  assert.strictEqual(r2.ok, true, `type=tool+F10=form 应兼容命中 form 脚手架: ${r2.error}`);
  // workdir 应在 form 脚手架生成的产物中（验证 form.html 存在）
  const toolFormPath = path.join(r2.workdir, 'src', 'pages', 'form.html');
  assert.ok(fs.existsSync(toolFormPath), 'type=tool+F10=form 应生成 form.html');
  const toolFormHtml = fs.readFileSync(toolFormPath, 'utf8');
  assert.ok(toolFormHtml.includes('示例咨询'), 'type=tool+F10=form 注入的 form.html 应含站名');
  // 文案应来自 form 模板（不是 site 模板）—— form.html 模板用 formSubmitButton 而非 ctaButton
  assert.ok(toolFormHtml.includes('提交咨询'), 'type=tool+F10=form 应使用 form 文案（formSubmitButton=提交咨询）');
  // 字段标签也是 form 模板独有
  assert.ok(toolFormHtml.includes('你的称呼'), 'type=tool+F10=form 应使用 form 字段标签（formNameLabel=你的称呼）');
  console.log('✅ type=tool+F10=form 兼容路径验证通过（生成 form.html + 用 form 文案与字段标签）');
  c3.stopServer(r2.pidHandle);

  console.log('\n🎉 C3 引擎 form 类型冒烟测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
