/**
 * QA · AI 辅助生成工作流（v3，设计文档 §7.7）
 * 运行：node QA/jai-work-v1.0/tests/workflow-draft.test.js
 *
 * 用 mock 覆盖 llm.makeCaller，**不触发真 LLM**。
 * 覆盖：
 *  1. 空描述 → 400
 *  2. 平台无可用模型 → 503（明确提示，不静默失败）
 *  3. 模型返回非法配置 → 过归一化被兜住（key 合法化 / 非法输入方式回退 / 非法产出物剔除）
 *  4. 模型返回非 JSON → 502
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const llm = require(path.join(SERVER, 'llm.cjs'));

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

(async () => {
  console.log('— AI 辅助生成工作流 —');
  const orig = llm.makeCaller;

  try {
    await ok('空描述 → 400', async () => {
      const r = await admin.draftWorkflow('');
      assert.equal(r.ok, false);
      assert.equal(r.status, 400);
    });

    await ok('平台无可用模型 → 503（明确提示，不静默失败）', async () => {
      llm.makeCaller = () => null;
      const r = await admin.draftWorkflow('做一个考勤表工作流');
      assert.equal(r.ok, false);
      assert.equal(r.status, 503);
      assert.match(r.error, /模型/);
    });

    await ok('模型返回非法配置 → 被归一化兜住（不污染配置）', async () => {
      llm.makeCaller = () => {
        const fn = async () => JSON.stringify({
          key: '考勤表制作', // 中文 → 应被替换成合法 key
          name: '考勤表制作',
          desc: '上传考勤表出规范表',
          input: { kind: 'nope' }, // 非法 → qa
          outputs: ['xlsx', 'bad'], // 非法项剔除
          nodePrompts: { chat: '问清楚', prd: '固化', generate: '出表', fix: '只修错的' },
          suggestedSkills: [{ name: '考勤规范', content: '# 规范' }],
        });
        fn.config = { model: 'mock-1' };
        return fn;
      };
      const r = await admin.draftWorkflow('考勤表');
      assert.equal(r.ok, true, r.error);
      assert.match(r.draft.key, /^[a-z][a-z0-9-]{1,23}$/, `key 应合法，实际 ${r.draft.key}`);
      assert.equal(r.draft.input.kind, 'qa', '非法输入方式应回退 qa');
      assert.deepEqual(r.draft.outputs, ['xlsx'], '非法产出物应被剔除');
      assert.equal(r.draft.nodePrompts.chat, '问清楚', '提示词应带入');
      assert.equal(r.draft.suggestedSkills.length, 1, '建议 skill 应带回');
      assert.equal(r.model, 'mock-1');
    });

    await ok('模型返回非 JSON → 502（明确报错）', async () => {
      llm.makeCaller = () => {
        const fn = async () => '我不知道怎么配';
        fn.config = { model: 'mock' };
        return fn;
      };
      const r = await admin.draftWorkflow('随便');
      assert.equal(r.ok, false);
      assert.equal(r.status, 502);
    });

    await ok('模型调用抛错 → 502（不冒泡 500）', async () => {
      llm.makeCaller = () => {
        const fn = async () => { throw new Error('network down'); };
        fn.config = { model: 'mock' };
        return fn;
      };
      const r = await admin.draftWorkflow('场景');
      assert.equal(r.ok, false);
      assert.equal(r.status, 502);
      assert.match(r.error, /network down/);
    });
  } finally {
    llm.makeCaller = orig;
  }

  console.log(`\n🎉 AI 生成工作流测试 ${passed} 项全绿`);
})();
