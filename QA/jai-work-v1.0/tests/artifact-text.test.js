/**
 * QA · 产出物框架 · 文本类（Ⅰ 直出型）
 * 运行：node QA/jai-work-v1.0/tests/artifact-text.test.js（模块级，零外部依赖，用 mock LLM）
 *
 * 验证设计文档 §2.4 / §7.3 的抽象是否成立：
 *   **一个 text 生成器覆盖 md / json / csv / 源码包**，差异只在输出协议与落盘规则。
 *
 * 覆盖：
 *  1. md / json / csv 单文件生成（含围栏剥离）
 *  2. 源码包多文件生成（JSON 文件树）
 *  3. 校验器：md 层级/代码块、json 可解析、csv 列数、源码包入口
 *  4. 失败返回 errors → 编排器可进修复循环（stage='validate'）
 *  5. 路径安全围栏（拒绝 .. 与绝对路径）
 *  6. 修复轮：把失败项与上一轮产物回传给模型
 *  7. 注册表装配：generator/validator 成对可查
 */
const assert = require('node:assert');
const path = require('node:path');
const ENGINES = path.join(__dirname, '../../../jai-work-v1.0/engines');
const artifacts = require(path.join(ENGINES, 'artifacts', 'index.js'));
require(path.join(ENGINES, 'artifacts', 'builtin.js')).install();
// 装配真实编排器：html 的校验器（test-plan）在 server 层注册，只有拉起编排器才完整
require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));
const textGen = require(path.join(ENGINES, 'artifacts', 'generators', 'text.js'));
const textVal = require(path.join(ENGINES, 'artifacts', 'validators', 'text.js'));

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

const PRD = { project: { name: '考勤表', type: 'doc', summary: '把上传的考勤原始数据整理成规范表' } };
const mkCaller = (out) => async () => out;

console.log('— 产出物框架 · 文本类 —');

(async () => {
  // ---- 1. 单文件生成 ----
  await ok('md：单文件生成 + 围栏剥离 + 文件名取自结论卡', async () => {
    const r = await textGen.generate({
      artifact: artifacts.get('md'),
      prd: PRD,
      caller: mkCaller('```markdown\n# 考勤说明\n\n正文\n```'),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].path, '考勤表.md');
    assert.ok(r.files[0].content.startsWith('# 考勤说明'), '应剥掉 markdown 围栏');
  });

  await ok('json：合法输出通过；非法输出返回 errors 走修复循环（stage=validate）', async () => {
    const good = await textGen.generate({ artifact: artifacts.get('json'), prd: PRD, caller: mkCaller('{"a":1}') });
    assert.equal(good.ok, true, good.error);
    assert.equal(good.files[0].path, '考勤表.json');

    const bad = await textGen.generate({ artifact: artifacts.get('json'), prd: PRD, caller: mkCaller('{不是 JSON') });
    assert.equal(bad.ok, false);
    assert.equal(bad.stage, 'validate');
    assert.ok(Array.isArray(bad.errors) && bad.errors.length, '应带 errors 供修复循环回传');
  });

  await ok('csv：单文件生成', async () => {
    const r = await textGen.generate({
      artifact: artifacts.get('csv'), prd: PRD, caller: mkCaller('姓名,日期,工时\n张三,10-01,8'),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files[0].path, '考勤表.csv');
  });

  // ---- 2. 多文件生成 ----
  await ok('源码包：JSON 文件树 → 多文件', async () => {
    const tree = JSON.stringify({
      files: [
        { path: 'main.py', content: 'print("hi")' },
        { path: 'README.md', content: '# 用法' },
      ],
      summary: '一个最小脚本',
    });
    const r = await textGen.generate({ artifact: artifacts.get('code'), prd: PRD, caller: mkCaller(tree) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files.length, 2);
    assert.deepEqual(r.files.map((f) => f.path), ['main.py', 'README.md']);
    assert.equal(r.summary, '一个最小脚本');
  });

  // ---- 3. 路径安全围栏 ----
  await ok('源码包：拒绝目录穿越与绝对路径', async () => {
    const evil = JSON.stringify({ files: [{ path: '../../etc/passwd', content: 'x' }] });
    const r = await textGen.generate({ artifact: artifacts.get('code'), prd: PRD, caller: mkCaller(evil) });
    assert.equal(r.ok, false);
    assert.match(r.error, /非法文件路径/);

    const abs = JSON.stringify({ files: [{ path: '/etc/passwd', content: 'x' }] });
    const r2 = await textGen.generate({ artifact: artifacts.get('code'), prd: PRD, caller: mkCaller(abs) });
    assert.equal(r2.ok, false);
  });

  // ---- 4. 校验器 ----
  await ok('md 校验：层级连续 / 代码块闭合 / 无占位符', async () => {
    const good = textVal.md([{ path: 'a.md', content: '# 标题\n\n## 小节\n\n```js\nconst a=1;\n```\n' }]);
    assert.ok(good.every((c) => c.ok), `应全过：${JSON.stringify(good)}`);

    const jump = textVal.md([{ path: 'a.md', content: '# 标题\n\n### 跳级\n' }]);
    assert.equal(jump.find((c) => c.name === '标题层级连续').ok, false);

    const unclosed = textVal.md([{ path: 'a.md', content: '# 标题\n\n```js\nconst a=1;\n' }]);
    assert.equal(unclosed.find((c) => c.name === '代码块闭合').ok, false);

    const ph = textVal.md([{ path: 'a.md', content: '# 标题\n\nTODO: 待补充\n' }]);
    assert.equal(ph.find((c) => c.name === '无占位符').ok, false);
  });

  await ok('csv 校验：列数一致才通过', async () => {
    const good = textVal.csv([{ path: 'a.csv', content: 'a,b\n1,2\n3,4' }]);
    assert.ok(good.every((c) => c.ok), JSON.stringify(good));

    const bad = textVal.csv([{ path: 'a.csv', content: 'a,b\n1,2\n3' }]);
    assert.equal(bad.find((c) => c.name === '列数一致').ok, false);
  });

  await ok('源码包校验：必须有入口文件', async () => {
    const good = textVal.code([{ path: 'main.py', content: 'print(1)' }]);
    assert.equal(good.find((c) => c.name === '含入口文件').ok, true);

    const bad = textVal.code([{ path: 'lib/helper.py', content: 'x=1' }]);
    assert.equal(bad.find((c) => c.name === '含入口文件').ok, false);
  });

  await ok('json 校验：不可解析 → 不通过', async () => {
    const r = textVal.json([{ path: 'a.json', content: '{"a":}' }]);
    assert.equal(r.find((c) => c.name === 'JSON 可解析').ok, false);
  });

  // ---- 5. 修复轮 ----
  await ok('修复轮：把失败项与上一轮产物回传给模型', async () => {
    let captured = '';
    const caller = async (p) => { captured = p; return '# 修好了\n'; };
    await textGen.generate({
      artifact: artifacts.get('md'),
      prd: PRD,
      caller,
      attempt: 2,
      errors: [{ message: '标题层级跳级：## → ####' }],
      prevFiles: [{ path: 'a.md', content: '# 旧内容' }],
    });
    assert.match(captured, /上一轮未通过的问题/, '应包含失败项段落');
    assert.match(captured, /标题层级跳级/, '应带上具体错误');
    assert.match(captured, /上一轮产物/, '应带上上一轮产物');
    assert.match(captured, /# 旧内容/, '应带上旧产物内容');
  });

  await ok('提示词：含输出协议 + 结论卡 + 素材 + 管理员提示词 + skill', async () => {
    let captured = '';
    const caller = async (p) => { captured = p; return '# x\n'; };
    await textGen.generate({
      artifact: artifacts.get('md'),
      prd: PRD,
      caller,
      material: { text: '原始考勤数据：张三 8 小时' },
      config: { nodePrompts: { generate: '必须用公司模板格式' } },
      skillText: '考勤计算规范：迟到扣 50',
    });
    assert.match(captured, /输出协议/);
    assert.match(captured, /考勤表/, '结论卡里的项目名');
    assert.match(captured, /原始考勤数据/);
    assert.match(captured, /必须用公司模板格式/);
    assert.match(captured, /考勤计算规范/);
  });

  // ---- 6. 注册表装配 ----
  await ok('注册表：generator / validator 成对可查（加产出物=加注册项+实现）', async () => {
    assert.equal(typeof artifacts.getGenerator('text'), 'function');
    assert.equal(typeof artifacts.getGenerator('site'), 'function');
    for (const id of ['md', 'json', 'csv', 'code']) {
      assert.equal(typeof artifacts.getValidator(id), 'function', `缺少校验器 ${id}`);
    }
    // 注册表里每个**已实现**的产出物都应能解析到生成器与校验器。
    // ⚠️ xlsx / docx / pptx 的生成器在 T3 / T4 落地 —— 届时把 IMPLEMENTED 放开为「全部 selectable」。
    const IMPLEMENTED = new Set(['html', 'md', 'json', 'csv', 'code']);
    for (const a of artifacts.selectable()) {
      if (!IMPLEMENTED.has(a.id)) continue;
      assert.ok(artifacts.getGenerator(a.generator), `${a.id} 缺生成器`);
      assert.ok(artifacts.getValidator(a.validator), `${a.id} 缺校验器`);
    }
  });

  console.log(`\n🎉 文本类产出物测试 ${passed} 项全绿`);
})();
