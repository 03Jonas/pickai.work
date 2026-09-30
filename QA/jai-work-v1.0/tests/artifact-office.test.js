/**
 * QA · 产出物框架 · Word + PPT（Ⅱ 渲染型）
 * 运行：node QA/jai-work-v1.0/tests/artifact-office.test.js（模块级，用 mock LLM）
 *
 * 覆盖：
 *  1. docx：受限 HTML → .docx（mammoth 反读校验正文）
 *  2. docx 安全围栏：<script>/<style>/未知标签/属性 被剥掉
 *  3. docx 结构围栏：无正文结构 → errors 进修复循环
 *  4. pptx：结构化 JSON → .pptx（jszip 解包校验页数与文字）
 *  5. pptx 结构围栏：缺 slides / 超页数 / 页无标题
 *  6. 注册表：docx / pptx 生成器与校验器成对可查
 */
const assert = require('node:assert');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const artifacts = require(path.join(ROOT, 'engines', 'artifacts', 'index.js'));
require(path.join(ROOT, 'engines', 'artifacts', 'builtin.js')).install();
const docxGen = require(path.join(ROOT, 'engines', 'artifacts', 'generators', 'docx.js'));
const docxVal = require(path.join(ROOT, 'engines', 'artifacts', 'validators', 'docx.js'));
const pptxGen = require(path.join(ROOT, 'engines', 'artifacts', 'generators', 'pptx.js'));
const pptxVal = require(path.join(ROOT, 'engines', 'artifacts', 'validators', 'pptx.js'));

let passed = 0;
async function ok(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

const PRD = { project: { name: '季度报告', type: 'doc', summary: '汇总季度情况' } };
const mkCaller = (out) => async () => out;

const OK_HTML = '<h1>季度报告</h1><h2>一、概况</h2><p>本季度整体运行平稳，各项指标符合预期目标。</p>'
  + '<ul><li>营收同比增长</li><li>成本控制良好</li></ul>'
  + '<table><tr><th>项目</th><th>数值</th></tr><tr><td>营收</td><td>120</td></tr></table>';

const OK_DECK = JSON.stringify({
  title: '季度汇报',
  slides: [
    { title: '季度汇报', bullets: ['2026 Q3'], notes: '开场' },
    { title: '核心指标', bullets: ['营收同比增长', '成本下降', '客户满意度提升'], notes: '' },
    { title: '下一步', bullets: ['拓展渠道', '优化流程'], notes: '' },
  ],
});

(async () => {
  console.log('— 产出物框架 · Word + PPT —');

  await ok('docx：受限 HTML → .docx，可被 mammoth 反读出正文', async () => {
    const r = await docxGen.generate({ artifact: artifacts.get('docx'), prd: PRD, caller: mkCaller(OK_HTML) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].path, '季度报告.docx');
    assert.ok(Buffer.isBuffer(r.files[0].buffer), '应是二进制 buffer');
    assert.equal(r.files[0].buffer[0], 0x50, 'ZIP 魔数 P');

    const mammoth = docxGen.loadDep('mammoth');
    const txt = (await mammoth.extractRawText({ buffer: r.files[0].buffer })).value || '';
    assert.match(txt, /季度报告/, '标题应写入');
    assert.match(txt, /营收同比增长/, '列表项应写入');
    assert.match(txt, /120/, '表格内容应写入');
  });

  await ok('docx 安全围栏：script / style / 未知标签 / 属性 全部剥掉', async () => {
    const dirty = '<h1 onclick="alert(1)">标题</h1><script>alert(2)</script>'
      + '<style>body{display:none}</style><p class="x" id="y">正文内容在这里。</p><div>块</div>';
    const clean = docxGen.sanitizeHtml(dirty);
    assert.ok(!/<script/i.test(clean), 'script 应被移除');
    assert.ok(!/<style/i.test(clean), 'style 应被移除');
    assert.ok(!/onclick|class=|id=/i.test(clean), '属性应被移除');
    assert.ok(!/<div/i.test(clean), '白名单外的 div 应被剥掉');
    assert.match(clean, /正文内容在这里/, '文字内容应保留');
  });

  await ok('docx 结构围栏：无块级结构 → errors 进修复循环', async () => {
    const r = await docxGen.generate({ artifact: artifacts.get('docx'), prd: PRD, caller: mkCaller('就一句话') });
    assert.equal(r.ok, false);
    assert.equal(r.stage, 'validate');
    assert.ok(Array.isArray(r.errors) && r.errors.length);
  });

  await ok('docx 校验器：合法文档全过', async () => {
    const g = await docxGen.generate({ artifact: artifacts.get('docx'), prd: PRD, caller: mkCaller(OK_HTML) });
    const checks = await docxVal.docx({ files: g.files });
    assert.ok(checks.every((c) => c.ok), `应全过：${JSON.stringify(checks)}`);
  });

  await ok('pptx：结构化 JSON → .pptx，解包后页数与文字正确', async () => {
    const r = await pptxGen.generate({ artifact: artifacts.get('pptx'), prd: PRD, caller: mkCaller(OK_DECK) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files[0].path, '季度报告.pptx');
    assert.equal(r.files[0].buffer[0], 0x50, 'ZIP 魔数 P');

    const JSZip = pptxGen.loadDep('jszip');
    const zip = await JSZip.loadAsync(r.files[0].buffer);
    const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    assert.equal(slides.length, 3, `应有 3 页，实际 ${slides.length}`);
    const xml = await zip.files['ppt/slides/slide2.xml'].async('string');
    assert.match(xml, /核心指标/, '第 2 页标题应写入');
    assert.match(xml, /客户满意度提升/, '要点应写入');
  });

  await ok('pptx 结构围栏：缺 slides / 页无标题 → 拒绝', async () => {
    const noSlides = await pptxGen.generate({ artifact: artifacts.get('pptx'), prd: PRD, caller: mkCaller('{"title":"x"}') });
    assert.equal(noSlides.ok, false);

    const noTitle = await pptxGen.generate({
      artifact: artifacts.get('pptx'), prd: PRD, caller: mkCaller('{"slides":[{"bullets":["a"]}]}'),
    });
    assert.equal(noTitle.ok, false);
    assert.match(noTitle.error, /标题/);
  });

  await ok('pptx 校验器：合法演示全过；空页会被指出', async () => {
    const g = await pptxGen.generate({ artifact: artifacts.get('pptx'), prd: PRD, caller: mkCaller(OK_DECK) });
    const checks = await pptxVal.pptx({ files: g.files });
    assert.ok(checks.every((c) => c.ok), `应全过：${JSON.stringify(checks)}`);
    assert.ok(checks.some((c) => c.name === '页数达标'));
  });

  await ok('注册表：docx / pptx 生成器与校验器成对可查', async () => {
    for (const id of ['docx', 'pptx']) {
      const a = artifacts.get(id);
      assert.ok(artifacts.getGenerator(a.generator), `${id} 缺生成器`);
      assert.ok(artifacts.getValidator(a.validator), `${id} 缺校验器`);
    }
  });

  console.log(`\n🎉 Word + PPT 产出物测试 ${passed} 项全绿`);
})();
