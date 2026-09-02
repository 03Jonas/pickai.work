/**
 * JAI-work · C2 PRD 引擎 · M8 LLM 润色器 · QA 验证
 * 覆盖：降级路径（无 LLM / 抛错 / 非 JSON / 空对象）、成功路径（合法替换 / 限长 /
 *       部分非法保底 / 用户侧文本重建）、铁律（结构字段不变）、幂等、polishPrd 便捷入口集成
 * 运行：node QA/c2-m8.test.js
 * 注意：所有用例串行执行（await）+ 各自使用 prd 深拷贝副本，避免异步并发污染共享对象
 */
const assert = require('assert');
const path = require('path');
const idx = path.join(__dirname, '../../..', 'jai-work-v1.0', 'engines', 'c2-prd', 'src', 'index.js');
const { buildPrd, polishPrd, m8, m6 } = require(idx);
const { yogaAnswer, siteAnswer } = require(path.join(__dirname, 'fixtures', 'c2-answers.js'));

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
};

const clone = (o) => JSON.parse(JSON.stringify(o));

// ---- 准备：真实对话 → 完整 PRD（复用共享 fixture） ----
const built = buildPrd(yogaAnswer);
assert.ok(built.ok, '前置：buildPrd 应成功');
const { prd, userFacingText } = built;
const builtSite = buildPrd(siteAnswer);
assert.ok(builtSite.ok, '前置：官网 buildPrd 应成功');

// 快照：结构字段（铁律对比用，润色前后必须完全一致）
const snapshotStructure = (p) => ({
  ids: p.features.map((f) => f.id),
  labels: p.features.map((f) => f.label),
  modules: p.features.map((f) => f.module),
  priorities: p.features.map((f) => f.priority),
  pages: JSON.stringify(p.pages),
  dataModel: JSON.stringify(p.dataModel),
  auth: JSON.stringify(p.auth),
  security: JSON.stringify(p.security),
  tests: JSON.stringify(p.tests),
  defaults: JSON.stringify(p.defaults),
});

// 便捷 helper：构造成功/失败 mock LLM
const okCaller = (map) => async () => JSON.stringify(map);
const failCaller = async () => { throw new Error('LLM 超时'); };
const garbageCaller = async () => '抱歉我无法理解你的要求';
const nullCaller = async () => null;
const emptyCaller = async () => JSON.stringify({});

(async () => {

  // ================= 1. 降级路径 =================
  console.log('\n【1. 降级路径（LLM 不可用 → 静默降级，PRD 照常）】');

  await test('M8.1 无 llmCaller（阶段 1 默认）→ desc 不变、polished=false', async () => {
    const p = clone(prd);
    const r = await m8.polish(p, userFacingText, {});
    assert.strictEqual(r.polished, false);
    assert.strictEqual(r.changed, 0);
    assert.strictEqual(r.reason, 'llm-unavailable');
    assert.strictEqual(r.userFacingText, userFacingText, '降级时用户侧文本不变');
    assert.deepStrictEqual(r.prd.features.map((f) => f.desc), prd.features.map((f) => f.desc), 'desc 全部保留骨架预置');
  });

  await test('M8.2 llmCaller 抛错 → 降级', async () => {
    const p = clone(prd);
    const r = await m8.polish(p, userFacingText, { llmCaller: failCaller });
    assert.strictEqual(r.polished, false);
    assert.strictEqual(r.reason, 'llm-unavailable');
  });

  await test('M8.3 llmCaller 返回非 JSON → 降级', async () => {
    const p = clone(prd);
    const r = await m8.polish(p, userFacingText, { llmCaller: garbageCaller });
    assert.strictEqual(r.polished, false);
    assert.strictEqual(r.reason, 'llm-unavailable');
  });

  await test('M8.4 llmCaller 返回 null / 空对象 → 降级（空对象无合法项）', async () => {
    const p1 = clone(prd);
    const r1 = await m8.polish(p1, userFacingText, { llmCaller: nullCaller });
    assert.strictEqual(r1.polished, false);
    const p2 = clone(prd);
    const r2 = await m8.polish(p2, userFacingText, { llmCaller: emptyCaller });
    assert.strictEqual(r2.polished, false);
    assert.strictEqual(r2.changed, 0);
  });

  // ================= 2. 成功路径 =================
  console.log('\n【2. 成功路径（LLM 正常输出 → 只替换 desc）】');

  await test('M8.5 合法输出 → desc 全部替换、changed>0、polished=true', async () => {
    const p = clone(prd);
    const map = {};
    for (const f of p.features) map[f.id] = `新版：${f.label}，用起来很简单`;
    const r = await m8.polish(p, userFacingText, { llmCaller: okCaller(map) });
    assert.strictEqual(r.polished, true);
    assert.strictEqual(r.changed, p.features.length);
    for (const f of r.prd.features) assert.strictEqual(f.desc, map[f.id]);
  });

  await test('M8.6 限长校验：超过 40 字的润色结果被拒绝（保留预置）', async () => {
    const p = clone(prd);
    const f0 = p.features[0];
    const map = { [f0.id]: '这是一句非常非常长的话'.repeat(10) }; // 远超 40 字
    const r = await m8.polish(p, userFacingText, { llmCaller: okCaller(map) });
    assert.strictEqual(r.changed, 0, '超长项应被拒，整体不视为润色成功');
    assert.strictEqual(r.prd.features[0].desc, f0.desc, '超长结果保留骨架预置');
    // 边界：恰好 40 字允许
    const p40 = clone(prd);
    const map40 = { [p40.features[0].id]: '一'.repeat(40) };
    const r40 = await m8.polish(p40, userFacingText, { llmCaller: okCaller(map40) });
    assert.strictEqual(r40.prd.features[0].desc, '一'.repeat(40));
    assert.strictEqual(r40.polished, true);
  });

  await test('M8.7 部分非法（缺失 id / 空串 / 非字符串）→ 只替换合法的', async () => {
    const p = clone(prd);
    const f0 = p.features[0];
    const f1 = p.features[1];
    const map = {
      [f0.id]: '合法的新描述',
      [f1.id]: '',           // 空串 → 拒
      'F999': '幽灵功能',     // 不存在的 id → 忽略
    };
    const r = await m8.polish(p, userFacingText, { llmCaller: okCaller(map) });
    assert.strictEqual(r.changed, 1);
    assert.strictEqual(r.prd.features[0].desc, '合法的新描述');
    assert.strictEqual(r.prd.features[1].desc, f1.desc, '空串保留预置');
    assert.strictEqual(r.prd.features.length, p.features.length, '功能项数量不变');
  });

  await test('M8.8 用户侧文本重建：功能段落出现润色后的描述', async () => {
    const p = clone(prd);
    const map = {};
    for (const f of p.features) map[f.id] = `润色后：${f.label}的清爽描述`;
    const r = await m8.polish(p, userFacingText, {
      llmCaller: okCaller(map),
      rebuildText: () => '【重建】' + p.features.map((f) => `${f.id} ${f.label}——${f.desc}`).join('\n'),
    });
    assert.strictEqual(r.polished, true);
    assert.ok(r.userFacingText.includes('润色后：'), '用户侧文本含润色描述');
    assert.ok(r.userFacingText.includes('【重建】'), 'rebuildText 回调被调用');
  });

  // ================= 3. 铁律与幂等 =================
  console.log('\n【3. 铁律（只动 desc，不碰结构）与幂等】');

  await test('M8.9 铁律：润色后结构字段（id/label/module/priority/pages/dataModel/auth/security/tests/defaults）完全不变', async () => {
    const p = clone(prd);
    const before = snapshotStructure(p);
    const map = {};
    for (const f of p.features) map[f.id] = '结构不变测试描述';
    const r = await m8.polish(p, userFacingText, { llmCaller: okCaller(map) });
    const after = snapshotStructure(r.prd);
    assert.deepStrictEqual(after, before, '结构字段全部原样');
    assert.strictEqual(r.prd.schemaVersion, '0.1', 'schemaVersion 不变');
  });

  await test('M8.10 幂等：同一 LLM 输出跑两次 → 结果一致', async () => {
    const p = clone(prd);
    const map = {};
    for (const f of p.features) map[f.id] = '幂等描述内容';
    const caller = okCaller(map);
    const r1 = await m8.polish(p, userFacingText, { llmCaller: caller });
    const r2 = await m8.polish(r1.prd, r1.userFacingText, { llmCaller: caller });
    assert.deepStrictEqual(r2.prd.features, r1.prd.features);
    assert.strictEqual(r2.userFacingText, r1.userFacingText);
  });

  // ================= 4. polishPrd 便捷入口集成 =================
  console.log('\n【4. polishPrd 便捷入口（buildPrd → polishPrd 全链路）】');

  await test('M8.11 polishPrd：降级时 PRD 照常成立（无 llmCaller）', async () => {
    const site = buildPrd(siteAnswer);
    const p = clone(site.prd);
    const r = await polishPrd(p, site.userFacingText, {});
    assert.strictEqual(r.polished, false);
    assert.strictEqual(r.prd.project.name, '某公司官网');
    const check = m6.validate(r.prd);
    assert.ok(check.ok, `M6 复验应通过：${JSON.stringify(check.errors)}`);
  });

  await test('M8.12 polishPrd：成功路径全链路（buildPrd → 润色 → M6 复验通过）', async () => {
    const site = buildPrd(siteAnswer);
    const p = clone(site.prd);
    const map = {};
    for (const f of p.features) map[f.id] = '官网润色描述';
    const pre = require(idx).prepareAnswerJson(siteAnswer);
    const r = await polishPrd(p, site.userFacingText, {
      llmCaller: okCaller(map),
      normalized: pre.normalized,
      crop: pre.crop,
      calc: pre.calc,
    });
    assert.strictEqual(r.polished, true);
    assert.strictEqual(r.prd.features[0].desc, '官网润色描述');
    assert.ok(r.userFacingText.includes('官网润色描述'), '用户侧文本经 rebuildText 重建含润色文案');
    const check = m6.validate(r.prd);
    assert.ok(check.ok, `M6 复验应通过：${JSON.stringify(check.errors)}`);
  });

  // ================= 5. 工具函数 =================
  console.log('\n【5. 工具函数】');

  await test('M8.13 buildPrompt：合并所有功能项为一条 prompt，含项目与类型上下文', () => {
    const prompt = m8.buildPrompt('瑜伽馆预约', 'tool', prd.features);
    assert.ok(prompt.includes('瑜伽馆预约'));
    assert.ok(prompt.includes('tool'));
    for (const f of prd.features) assert.ok(prompt.includes(`${f.id} ${f.label}`), `prompt 含 ${f.id}`);
  });

  await test('M8.14 parseResult：剥离代码块包裹 / 取首个 JSON 对象 / 非法输入返回 null', () => {
    assert.deepStrictEqual(m8.parseResult('```json\n{"F01": "a"}\n```'), { F01: 'a' });
    assert.deepStrictEqual(m8.parseResult('{"F01": "a"}'), { F01: 'a' });
    assert.strictEqual(m8.parseResult('plain text'), null);
    assert.strictEqual(m8.parseResult('[1,2,3]'), null, '数组不是对象');
    assert.strictEqual(m8.parseResult(''), null);
    assert.strictEqual(m8.parseResult(null), null);
  });

  console.log(`\nM8 验证完成：${passed} 项全部通过\n`);
})().catch((e) => {
  console.error('M8 测试执行异常：', e);
  process.exitCode = 1;
});
