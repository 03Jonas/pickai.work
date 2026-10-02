/**
 * JAI-work · T1 · C3 引擎 booking 类型冒烟测试
 * 场景：构造一个 B 类预约站 PRD（模拟 C2 输出）→ C3 build → 验证产物 + preview 可访问
 * 运行：node QA/jai-work-v1.0/tests/c3-booking.test.js
 *
 * 与 c3-form.test.js 的差异：
 * 1. type='tool' + F10='reserve' → 命中 scaffolds/booking 脚手架
 * 2. 验证三页固定（home/form/thanks）
 * 3. 验证四套 COPY_TEMPLATES.booking 文案差异化（business/vivid/professional/fresh）
 * 4. 验证预约特有结构：服务下拉/日期/时段按钮组（formServiceLabel、bkSlot1-4）
 * 5. 占位符零残留
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));

// ---- 工具：剥 HTML/CSS 注释后扫占位符残留（与 c3-form.test.js 保持一致）----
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
    name: '示例预约',
    desc: '在线预约 · 高效对接',
    type: 'tool',
    template_id: 'tool_reserve',
    complexity: 'L1',
    estMinutes: 4,
  },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'form', name: '预约', route: 'form.html' },
    { id: 'thanks', name: '成功', route: 'thanks.html' },
  ],
  features: [
    { id: 'F10', label: 'reserve', module: 'tool.reserve', desc: '选择服务项和时间段，提交预约' },
  ],
  dataModel: [],
  auth: { login: false, admin: false },
  security: { level: 'basic' },
  tests: [],
  defaults: [],
  meta: { from: { projectId: 'p_test_c3_booking_01' }, version: 'v1.0.test', locked: true },
};

const answerJson = {
  meta: { project_name: '示例预约', type: 'tool' },
  user: {
    U1: { label: 'display', labels: ['display'], raw: '纯展示' },
    U5: { label: 'business', raw: '专业蓝' },
  },
  func: { F10: { label: 'reserve' } },
  tech: { T1: { label: 'self_hosted' } },
};

async function run() {
  console.log('— 开始 C3 引擎 booking 类型冒烟测试 —');

  // 1) build
  const r = await c3.build({ prd, answerJson });
  assert.strictEqual(r.ok, true, `build 应成功: ${r.error}`);
  assert.ok(r.previewUrl, '应返回 previewUrl');
  assert.ok(r.pidHandle, '应返回 pidHandle');
  console.log('✅ build 成功');
  console.log(`   workdir: ${r.workdir}`);
  console.log(`   previewUrl: ${r.previewUrl}`);

  // 2) 验证三页固定（home/form/thanks）
  const pageNames = r.pages.map((p) => path.basename(p)).sort();
  assert.deepStrictEqual(
    pageNames,
    ['form.html', 'home.html', 'thanks.html'],
    `booking 类型应保留 home/form/thanks 三页，实际: ${pageNames.join(', ')}`
  );
  console.log('✅ booking 三页固定保留（home/form/thanks）');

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
  assert.ok(homeHtml.includes('在线预约 · 高效对接'), 'home.html 应含 business 风格 heroEyebrow');
  assert.ok(homeHtml.includes('准备好预约了吗？'), 'home.html 应含 business 风格 ctaTitle');
  assert.ok(homeHtml.includes('立即预约'), 'home.html 应含 business 风格 ctaButton');
  assert.ok(homeHtml.includes('示例预约'), 'home.html 应含站点名');
  console.log('✅ business 风格文案注入完成（hero/cta）');

  // 5) 验证预约页特有结构（服务/日期/时段）
  const formHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'form.html'), 'utf8');
  assert.ok(formHtml.includes('id="f-service"'), 'form.html 应含服务项目下拉');
  assert.ok(formHtml.includes('id="f-date"'), 'form.html 应含日期选择');
  assert.ok(formHtml.includes('id="slotGrid"'), 'form.html 应含时间段按钮组');
  assert.ok(formHtml.includes('服务项目'), 'form.html 应含 formServiceLabel 文案');
  assert.ok(formHtml.includes('预约日期'), 'form.html 应含 formDateLabel 文案');
  assert.ok(formHtml.includes('09:00-11:00'), 'form.html 应含 bkSlot1 时段文案');
  assert.ok(formHtml.includes('标准咨询服务'), 'form.html 应含 bkSvc1Name 服务文案');
  assert.ok(formHtml.includes('你的称呼'), 'form.html 应含 formNameLabel 文案');
  assert.ok(formHtml.includes('提交预约'), 'form.html 应含 formSubmitButton 文案');
  assert.ok(formHtml.includes('id="f-name"'), 'form.html 应含姓名字段');
  assert.ok(formHtml.includes('id="f-phone"'), 'form.html 应含电话字段');
  assert.ok(formHtml.includes('id="f-agree"'), 'form.html 应含同意勾选');
  console.log('✅ 预约页结构完整（服务下拉 + 日期 + 时段按钮组 + 联系字段）');

  // 6) 验证 thanks 文案注入（预约语义）
  const thanksHtml = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'thanks.html'), 'utf8');
  assert.ok(thanksHtml.includes('预约成功'), 'thanks.html 应含 business thanksTitle（预约语义）');
  assert.ok(thanksHtml.includes('接下来会这样推进'), 'thanks.html 应含 thanksNextTitle');
  console.log('✅ thanks 文案注入完成（预约语义）');

  // 7) 验证 CSS token 注入 + booking 专属样式
  const cssText = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'assets', 'styles.css'), 'utf8');
  assert.ok(cssText.includes('--color-primary: #1E40AF'), 'styles.css 应注入 business 风格主色 #1E40AF');
  assert.ok(cssText.includes('.slot-grid'), 'styles.css 应含时段按钮组样式');
  assert.ok(cssText.includes('.slot-btn'), 'styles.css 应含时段按钮样式');
  assert.ok(cssText.includes('.form-select'), 'styles.css 应含服务下拉样式');
  console.log('✅ CSS 主题 token + booking 专属样式（slot-grid/slot-btn/form-select）注入完成');

  // 8) 验证 main.js 含时段单选交互
  const jsText = fs.readFileSync(path.join(r.workdir, 'src', 'pages', 'assets', 'main.js'), 'utf8');
  assert.ok(jsText.includes('slotGrid') || jsText.includes('slot-btn'), 'main.js 应含时段选择交互');
  assert.ok(jsText.includes("localStorage.setItem('jai_booking'"), 'main.js 应暂存预约数据 jai_booking');
  console.log('✅ main.js 预约交互脚本就位（时段单选 + localStorage 暂存）');

  // 9) 验证 HTTP 200 三页 + assets
  const baseUrl = r.previewUrl;
  for (const p of ['home.html', 'form.html', 'thanks.html']) {
    const res = await get(`${baseUrl}/${p}`);
    assert.strictEqual(res.status, 200, `${p} 应 200，实际 ${res.status}`);
    assert.ok(res.body.includes('示例预约'), `${p} HTTP 响应应含站名`);
  }
  const cssRes = await get(`${baseUrl}/assets/styles.css`);
  assert.strictEqual(cssRes.status, 200, 'styles.css 应 200');
  const jsRes = await get(`${baseUrl}/assets/main.js`);
  assert.strictEqual(jsRes.status, 200, 'main.js 应 200');
  console.log('✅ preview 三页 + assets 全部 HTTP 200');

  // 10) 验证 COPY_TEMPLATES.booking 四套差异化
  const CT = c3.COPY_TEMPLATES.booking;
  assert.ok(CT.business.heroEyebrow !== CT.vivid.heroEyebrow, 'business vs vivid heroEyebrow 应不同');
  assert.ok(CT.professional.ctaButton !== CT.fresh.ctaButton, 'professional vs fresh ctaButton 应不同');
  assert.ok(CT.business.formSubmitButton !== CT.fresh.formSubmitButton, 'business vs fresh 提交按钮文案应不同');
  for (const style of ['business', 'vivid', 'professional', 'fresh']) {
    for (const key of ['formServiceLabel', 'formDateLabel', 'formTimeLabel', 'bkSvc1Name', 'bkSlot1', 'formSubmitButton', 'thanksTitle']) {
      assert.ok(CT[style][key], `COPY_TEMPLATES.booking.${style}.${key} 不应缺失`);
    }
  }
  console.log('✅ COPY_TEMPLATES.booking 四套文案差异化且 key 完整');

  // 11) 停止沙箱
  c3.stopServer(r.pidHandle);
  console.log('✅ 沙箱已停止');

  // ===== 兼容路径：type='form' 直传（防误映射）应走 form 脚手架而非 booking =====
  console.log('\n— 隔离验证（type=form 不受 booking 映射影响）—');
  const prdForm = { ...prd, project: { ...prd.project, type: 'form', name: '示例表单' } };
  const ajForm = { ...answerJson, meta: { ...answerJson.meta, type: 'form' }, func: { F10: { label: 'form' } } };
  const r2 = await c3.build({ prd: prdForm, answerJson: ajForm });
  assert.strictEqual(r2.ok, true, `type=form 应正常命中 form 脚手架: ${r2.error}`);
  const formPageHtml = fs.readFileSync(path.join(r2.workdir, 'src', 'pages', 'form.html'), 'utf8');
  assert.ok(!formPageHtml.includes('id="slotGrid"'), 'type=form 不应出现 booking 时段组件');
  assert.ok(formPageHtml.includes('提交咨询'), 'type=form 应使用 form 文案（提交咨询）');
  console.log('✅ type=form 与 booking 映射互不影响');
  c3.stopServer(r2.pidHandle);

  console.log('\n🎉 C3 引擎 booking 类型冒烟测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
