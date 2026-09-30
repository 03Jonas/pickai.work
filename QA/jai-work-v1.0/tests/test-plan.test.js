/**
 * JAI-work · 验收测试计划测试（test-plan.cjs · C9 + C11）
 * 覆盖：PRD 用例逐条翻译成检查项、跳过项如实标注（不伪装通过）、
 *       产物命中合规词库判定失败、通用质量项保持。
 * 自建静态 server（零依赖，不依赖被测沙箱），产物与临时目录自清理。
 * 运行：node QA/jai-work-v1.0/tests/test-plan.test.js
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const testPlan = require(path.join(ROOT, 'test-plan.cjs'));
const db = require(path.join(ROOT, 'db.cjs'));
const guard = require(path.join(ROOT, 'content-guard.cjs'));

// 测试专属违规词（自己插入、自己清理，绝不动用户词库里的既有词）
const TEST_WORD = '测试违禁词汇齐';
const TEST_WORD_ID = 'w_qa_testplan';

const PAGE = (title, extra = '') => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${title}</title></head>
<body><nav><a href="home.html">首页</a><a href="list.html">列表</a><a href="detail.html">详情</a></nav>
<h1>${title}</h1>
<p>这是 ${title} 页面的正文内容。测试站点用于验证「按需求逐条检查」的逻辑是否正确执行，这里提供足够长度的可见文本，避免被判定为内容过少或未渲染。</p>
<p>页面结构完整，包含导航、页脚、标题与正文段落，能够通过内容展示类检查项；联系方式与表单另行补充。</p>
<p>如需了解更多信息，欢迎随时与我们取得联系，我们会尽快回复你的咨询。</p>
${extra}</body></html>`;

const FORM = '<form action="#"><input type="text" name="name"><textarea name="msg"></textarea><button>提交</button></form>';
const CSS = ':root{--color-primary:#1E40AF;}body{margin:0;}';
const JS = "document.addEventListener('DOMContentLoaded',function(){});";

let dir;

function writeFiles(files) {
  for (const [name, content] of Object.entries(files)) {
    const f = path.join(dir, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content, 'utf8');
  }
}

/** 极简静态文件 server（每次读盘，方便同一实例下改文件重跑） */
function serve(root) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '') || 'home.html';
      const f = path.join(root, rel);
      fs.readFile(f, (e, buf) => {
        if (e) { res.writeHead(404); return res.end('not found'); }
        const type = rel.endsWith('.css') ? 'text/css' : rel.endsWith('.js') ? 'application/javascript' : 'text/html';
        res.writeHead(200, { 'Content-Type': type });
        res.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const PRD = {
  project: { name: '测试站点', type: 'site' },
  features: [
    { id: 'F1', module: 'site.hero' },
    { id: 'F2', module: 'site.form' },
    { id: 'F3', module: 'portal.admin' },
  ],
  tests: [
    { featureId: 'F1', case: '入口可用，页面无 404 或白屏', level: '功能' },        // pagesAlive → 通过
    { featureId: 'F1', case: '首屏与核心卖点正常展示', level: '功能' },            // pageContent → home.html
    { featureId: 'F2', case: '提交联系方式成功有提示，后台可见', level: '功能' },   // formWithBackend → 通过（有表单）
    { featureId: 'F3', case: '后台改内容→前台可见（写读闭环）', level: '功能' },    // needsBackend → skipped
    { featureId: 'F3', case: '收藏后可在我的页面回看', level: '功能' },            // unknown → skipped
  ],
};

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}
const find = (tests, kw) => tests.find((t) => t.name.includes(kw));

(async () => {
  console.log('== 验收测试计划（C9 按需求逐条 + C11 内容合规）==');

  // ---- 0) 用例分类单元断言 ----
  check('分类：入口可用 → pagesAlive', testPlan.classifyCase('入口可用，页面无 404 或白屏') === 'pagesAlive');
  check('分类：提交+后台 → formWithBackend', testPlan.classifyCase('提交成功，管理后台可见') === 'formWithBackend');
  check('分类：纯后台 → needsBackend', testPlan.classifyCase('非管理员访问管理页被拒绝（403）') === 'needsBackend');
  check('分类：SEO → seo', testPlan.classifyCase('页面标题与描述已配置') === 'seo');

  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-testplan-'));
  // 插入测试专属 block 词（第二轮用），跑完清理
  db.saveWord({ id: TEST_WORD_ID, level: 'block', word: TEST_WORD, category: '单元测试', enabled: true, note: 'qa' });
  guard.invalidate();
  const { srv, port } = await serve(dir);
  try {
    // ---- 第一轮：干净产物 ----
    writeFiles({
      'home.html': PAGE('测试站点', FORM),
      'list.html': PAGE('列表页', '<ul><li><a href="detail.html">详情一</a></li><li>第二条</li></ul>'),
      'detail.html': PAGE('详情页'),
      'assets/styles.css': CSS,
      'assets/main.js': JS,
    });

    const task = {
      previewUrl: `http://127.0.0.1:${port}`,
      c3Result: { pages: ['home.html', 'list.html', 'detail.html'] },
      prd: PRD,
      workflow: { checks: {} },
    };
    const tests = await testPlan.runPlan(task);

    // 通用项
    check('通用项：三页 HTTP 200 均通过',
      ['home.html', 'list.html', 'detail.html'].every((p) => find(tests, `${p} HTTP 200`)?.ok === true));
    check('通用项：无占位符残留检查存在', !!find(tests, '无占位符残留'));
    check('通用项：资源可达（css/js）', find(tests, 'styles.css HTTP 200')?.ok === true && find(tests, 'main.js HTTP 200')?.ok === true);

    // C11 内容合规
    const guardItem = find(tests, '生成内容合规检查');
    check('内容合规：干净产物通过', guardItem?.ok === true && /未命中/.test(guardItem.detail), JSON.stringify(guardItem));

    // PRD 逐条
    const prdItems = tests.filter((t) => t.source === 'prd');
    check('PRD 用例 5 条全部进入报告', prdItems.length === 5, `实际 ${prdItems.length}`);

    const alive = find(tests, '入口可用');
    check('PRD 用例：入口可用 → 通过', alive?.ok === true && !alive.skipped, JSON.stringify(alive));

    const content = find(tests, '首屏与核心卖点');
    check('PRD 用例：首屏展示落到 home.html → 通过', content?.ok === true, JSON.stringify(content));

    const form = find(tests, '提交联系方式成功');
    check('PRD 用例：含表单 → 通过，且注明后端部分未验证',
      form?.ok === true && /静态站/.test(form.detail), JSON.stringify(form));

    const backend = find(tests, '后台改内容');
    check('PRD 用例：需要后端 → 如实标注未验证（skipped）',
      backend?.skipped === true && /静态站/.test(backend.skipReason || ''), JSON.stringify(backend));

    const unknown = find(tests, '收藏后可在我的页面回看');
    check('PRD 用例：无法自动判定 → 标注未验证（skipped）', unknown?.skipped === true, JSON.stringify(unknown));

    // 判定口径：跳过项不参与，其余应全过
    const ran = tests.filter((t) => !t.skipped);
    check('判定口径：跳过项不计入，其余全通过',
      ran.filter((t) => t.ok).length === ran.length,
      `通过 ${ran.filter((t) => t.ok).length}/${ran.length}`);

    // ---- 第二轮：产物写入违规词 → 合规检查失败 ----
    writeFiles({ 'home.html': PAGE('测试站点', `${FORM}<p>我们提供${TEST_WORD}相关服务</p>`) });
    const tests2 = await testPlan.runPlan(task);
    const guard2 = find(tests2, '生成内容合规检查');
    check('内容合规：命中违规词 → 判定失败并指出词与位置',
      guard2?.ok === false && guard2.detail.includes(TEST_WORD) && /home\.html/.test(guard2.detail),
      JSON.stringify(guard2));
  } finally {
    srv.close();
    db.deleteWord(TEST_WORD_ID);
    guard.invalidate();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    check('临时产物目录与测试词条自清理', !fs.existsSync(dir) && !db.findWordById(TEST_WORD_ID));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常：', e); process.exit(1); });
