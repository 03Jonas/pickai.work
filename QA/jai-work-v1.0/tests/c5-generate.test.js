/**
 * JAI-work · T4/T5 · C5 生成引擎冒烟测试
 * 运行：node QA/jai-work-v1.0/tests/c5-generate.test.js
 *
 * 覆盖（docs/jai-work-v1.0/07-LLM生成闭环-技术方案/07-LLM生成闭环-技术方案.md §2/§3/§6-T4）：
 * 1. parseFileTree：正常 / 无 JSON / 结构不符 / 元素缺字段
 * 2. validateFileTree：path 白名单（拒绝穿越/绝对路径/子目录）/ 缺入口 / 超限 /
 *    JS 语法错 / HTML 截断 / 引用不存在资源 / 合法通过
 * 3. generate（mock caller）：
 *    - caller=null → {error:'no_llm'} 静默降级
 *    - 无 caller → no_llm（编排器据此抛 NO_LLM_KEY）
 *    - 锚点+逐页全绿 → files 完整（5 页 + styles.css + main.js）
 *    - 输出截断 → validate 失败带 errors
 *    - 修复模式（attempt=2 + prevFiles 合并）→ 通过
 */

const assert = require('node:assert');
const path = require('node:path');

const c5 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c5-generate/src/index'));

const PRD = {
  project: { name: '搬家公司', desc: '同城搬家一站式服务', type: 'site', complexity: 'L1' },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'about', name: '关于', route: 'about.html' },
    { id: 'service', name: '服务', route: 'service.html' },
    { id: 'contact', name: '联系', route: 'contact.html' },
    { id: 'activity', name: '动态', route: 'activity.html' },
  ],
  features: [{ id: 'showcase', label: '案例展示', module: 'site.showcase', desc: '展示搬家案例' }],
  meta: { from: { projectId: 'p_test_c5' } },
};
const AJ = { user: { U5: { label: 'business' } }, func: {}, tech: {} };

const OK_HTML = (title) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${title}</title><link rel="stylesheet" href="assets/styles.css"></head><body><h1>${title}</h1><a href="home.html">回首页</a><script src="assets/main.js"></script></body></html>`;
const OK_CSS = ':root{--color-primary:#1E40AF;}body{margin:0;font-family:sans-serif;}';
const OK_JS = "document.addEventListener('DOMContentLoaded',function(){});";

/** mock caller：按 prompt 特征返回预置响应序列 */
function mockCaller(responses) {
  let i = 0;
  const fn = async () => {
    const r = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return r;
  };
  fn.calls = () => i;
  return fn;
}

async function run() {
  console.log('— 开始 C5 生成引擎冒烟测试 —');

  // ===== 1. parseFileTree =====
  const p1 = c5.parseFileTree('{"files":[{"path":"home.html","content":"x"}]}');
  assert.ok(p1.ok && p1.files[0].path === 'home.html', '正常 JSON 应解析成功');
  const p2 = c5.parseFileTree('没有 JSON 在这里');
  assert.strictEqual(p2.ok, false, '无 JSON 应失败');
  const p3 = c5.parseFileTree('{"foo":1}');
  assert.strictEqual(p3.ok, false, '缺 files 数组应失败');
  const p4 = c5.parseFileTree('{"files":[{"path":"home.html"}]}');
  assert.strictEqual(p4.ok, false, '元素缺 content 应失败');
  // 宽松：带代码块包裹
  const p5 = c5.parseFileTree('好的，如下：\n```json\n{"files":[{"path":"home.html","content":"x"}]}\n```');
  assert.ok(p5.ok, '剥代码块后应解析成功');
  console.log('✅ parseFileTree 5 组用例通过（正常/无JSON/结构错/缺字段/代码块包裹）');

  // ===== 2. validateFileTree =====
  // 合法通过
  const v1 = c5.validateFileTree([
    { path: 'home.html', content: OK_HTML('首页') },
    { path: 'about.html', content: OK_HTML('关于') },
    { path: 'assets/styles.css', content: OK_CSS },
    { path: 'assets/main.js', content: OK_JS },
  ]);
  assert.ok(v1.ok, `合法文件树应通过: ${JSON.stringify(v1.errors || [])}`);
  // path 白名单：子目录/穿越/绝对路径/非常规扩展
  const v2 = c5.validateFileTree([{ path: 'sub/evil.html', content: OK_HTML('x') }, { path: 'home.html', content: OK_HTML('x') }]);
  assert.ok(!v2.ok && v2.errors.some((e) => e.file === 'sub/evil.html'), '子目录 path 应被拒');
  const v3 = c5.validateFileTree([{ path: '../evil.html', content: OK_HTML('x') }]);
  assert.ok(!v3.ok, '穿越 path 应被拒');
  const v4 = c5.validateFileTree([{ path: 'home.html', content: OK_HTML('x') }, { path: 'C:\\evil.html', content: 'x' }]);
  assert.ok(!v4.ok, '绝对路径应被拒');
  // 缺入口
  const v5 = c5.validateFileTree([{ path: 'about.html', content: OK_HTML('x') }]);
  assert.ok(!v5.ok && v5.errors.some((e) => e.file === 'home.html'), '缺 home.html 应报错');
  // 文件超限
  const v6 = c5.validateFileTree([
    { path: 'home.html', content: OK_HTML('x') },
    { path: 'assets/big.js', content: 'var x="' + 'a'.repeat(201 * 1024) + '";' },
  ]);
  assert.ok(!v6.ok && v6.errors.some((e) => e.type === 'GENERATE_PARSE'), '超 200KB 应被拒');
  // JS 语法错
  const v7 = c5.validateFileTree([
    { path: 'home.html', content: OK_HTML('x') },
    { path: 'assets/main.js', content: 'function {{{' },
  ]);
  assert.ok(!v7.ok && v7.errors.some((e) => e.type === 'SYNTAX'), 'JS 语法错应报 SYNTAX');
  // HTML 截断
  const v8 = c5.validateFileTree([{ path: 'home.html', content: '<!DOCTYPE html><html><body>截断' }]);
  assert.ok(!v8.ok && v8.errors.some((e) => /截断/.test(e.message)), 'HTML 截断应被抓');
  // 引用不存在资源
  const v9 = c5.validateFileTree([
    { path: 'home.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="assets/missing.css"></head><body>x</body></html>' },
  ]);
  assert.ok(!v9.ok && v9.errors.some((e) => e.type === 'REFERENCE'), '引用不存在资源应报 REFERENCE');
  // 文件数超限
  const many = [{ path: 'home.html', content: OK_HTML('x') }];
  for (let i = 0; i < c5.MAX_FILES; i++) many.push({ path: `assets/f${i}.css`, content: 'a{}' });
  const v10 = c5.validateFileTree(many);
  assert.ok(!v10.ok && v10.errors.some((e) => /超上限/.test(e.message)), '文件数超限应被拒');
  console.log('✅ validateFileTree 10 组用例通过（白名单/穿越/入口/大小/语法/截断/引用/数量）');

  // ===== 3. generate：无 Key 降级 / 目标页面清单守卫 =====
  const g1 = await c5.generate({ prd: PRD, answerJson: AJ, caller: null });
  assert.strictEqual(g1.error, 'no_llm', 'caller=null 应返回 no_llm');
  // 已无「仅支持 site」限制：c5 接受任意模式，页面清单由编排器按模式下发
  const g2 = await c5.generate({ prd: { ...PRD, project: { ...PRD.project, type: 'tool' } }, answerJson: AJ, caller: mockCaller([]), mode: 'tool', pages: [] });
  assert.ok(g2.error && g2.stage === 'validate', '空页面清单应在 validate 阶段失败');
  console.log('✅ generate 守卫通过（no_llm 静默降级 / 空页面清单拒绝）');

  // ===== 4. generate：mock 全绿路径 =====
  const goodResponses = [
    // 锚点：styles.css + home.html + designNotes
    JSON.stringify({
      files: [
        { path: 'assets/styles.css', content: OK_CSS },
        { path: 'home.html', content: OK_HTML('搬家公司 · 首页') },
      ],
      designNotes: '蓝色商务风',
    }),
    // 其余 4 页
    JSON.stringify({ files: [{ path: 'about.html', content: OK_HTML('关于') }] }),
    JSON.stringify({ files: [{ path: 'service.html', content: OK_HTML('服务') }] }),
    JSON.stringify({ files: [{ path: 'contact.html', content: OK_HTML('联系') }] }),
    JSON.stringify({ files: [{ path: 'activity.html', content: OK_HTML('动态') }] }),
  ];
  const goodCaller = mockCaller(goodResponses);
  const g3 = await c5.generate({ prd: PRD, answerJson: AJ, caller: goodCaller });
  assert.ok(g3.ok, `全绿路径应成功: ${g3.error}`);
  const gotPaths = g3.files.map((f) => f.path).sort();
  assert.deepStrictEqual(gotPaths, [
    'about.html', 'activity.html', 'assets/main.js', 'assets/styles.css',
    'contact.html', 'home.html', 'service.html',
  ], `应含 5 页 + styles.css + main.js，实际: ${gotPaths.join(',')}`);
  assert.strictEqual(goodCaller.calls(), 5, `应调用 5 次（1 锚点 + 4 页），实际 ${goodCaller.calls()}`);
  console.log('✅ mock 全绿路径通过（5 页 + css + 自动补 main.js，共 5 次调用）');

  // ===== 5. generate：截断输出 → validate 失败带 errors =====
  const badCaller = mockCaller([
    JSON.stringify({ files: [{ path: 'home.html', content: '<!DOCTYPE html><html><body>截断了' }] }),
  ]);
  const g4 = await c5.generate({ prd: PRD, answerJson: AJ, caller: badCaller });
  // 截断发生在锚点阶段：全量校验在最后，但锚点缺 main.js 由引擎补齐，home 缺 </html> → validate 失败
  assert.strictEqual(g4.ok, false, '截断输出应失败');
  assert.ok(Array.isArray(g4.errors) && g4.errors.some((e) => e.type === 'SYNTAX'), '应带 SYNTAX 错误');
  console.log('✅ 截断输出被抓（SYNTAX 错误回传，可进修复循环）');

  // ===== 6. generate：修复模式（attempt=2 + prevFiles 合并） =====
  const prevFiles = [
    { path: 'home.html', content: OK_HTML('首页') },
    { path: 'about.html', content: '<!DOCTYPE html><html><body>截断' }, // 坏的
    { path: 'assets/styles.css', content: OK_CSS },
    { path: 'assets/main.js', content: OK_JS },
  ];
  const fixResponses = [
    JSON.stringify({ files: [{ path: 'about.html', content: OK_HTML('关于 · 修复版') }] }),
  ];
  const fixCaller = mockCaller(fixResponses);
  const g5 = await c5.generate({
    prd: PRD, answerJson: AJ, caller: fixCaller, attempt: 2, prevFiles,
    errors: [{ type: 'SYNTAX', file: 'about.html', message: '缺 </html>（疑似截断）' }],
    pages: ['home.html', 'about.html'],
  });
  assert.ok(g5.ok, `修复模式应成功: ${g5.error}`);
  const about = g5.files.find((f) => f.path === 'about.html');
  assert.ok(about && about.content.includes('修复版'), 'about.html 应被新内容覆盖');
  assert.ok(g5.files.some((f) => f.path === 'home.html'), '修复后应保留未坏的 home.html（合并语义）');
  console.log('✅ 修复模式通过（只修坏文件 + 与上一轮合并）');

  console.log('\n🎉 C5 生成引擎冒烟测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
