/**
 * QA · 批量建工作流（2026-10-05，2026-10-06 增补「完整配置」）
 * 运行：node QA/jai-work-v1.0/tests/workflow-batch.test.js
 *
 * 覆盖后端两个新函数（mock llm.makeCaller，**不触发真 LLM**）：
 *   draftWorkflowsBatch：缺项 400 / 无模型走模拟数据 / 非法清单被归一化兜住 / 非 JSON 502 / 抛错 502
 *                        / **阶段二为每条补齐节点提示词与建议 Skill**
 *   createModesBatch  ：空清单 400 / 可见范围非分组必选 400 / 正常批量创建（复用 createMode）/ 超上限截断
 *                        / **透传 AI 配置 → 落库带提示词 + 创建并挂载 Skill**
 * 创建类用例用 db-snapshot 快照 workflows + skills 两表，结束还原，**不污染生产库**。
 */
const assert = require('node:assert');
const path = require('node:path');
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const llm = require(path.join(SERVER, 'llm.cjs'));
const db = require(path.join(SERVER, 'db.cjs'));
const { snapshot, restore } = require('./helpers/db-snapshot.cjs');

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

const INPUT = { goal: '把行政日常事务标准化', duty: '每月做考勤表、报销汇总', requirement: '产出 Excel，字段固定' };

// 阶段二（draftWorkflow）返回的单条完整配置草稿
const MOCK_ONE = {
  key: 'x', name: 'AI 起的名字（不应覆盖清单里的名字）', desc: 'AI 的说明（不应覆盖）',
  input: { kind: 'material', accept: ['.xlsx'] },
  outputs: ['xlsx'],
  flow: 'result',
  disabledNodes: ['chat', 'prd', 'confirm'],
  nodePrompts: { chat: '问清楚', prd: '固化需求', generate: '出表', fix: '只修错的' },
  suggestedSkills: [{ name: '考勤规范', description: 'd', content: '# 规范', mounts: ['generate'] }],
};

/** 按提示词分流：拆分清单 vs 单条完整配置 */
function mockCallerByPrompt(splitObj) {
  return () => {
    const fn = async (prompt) => (String(prompt).includes('批量创建')
      ? JSON.stringify(splitObj)
      : JSON.stringify(MOCK_ONE));
    fn.config = { model: 'mock-1' };
    return fn;
  };
}

(async () => {
  console.log('— 批量建工作流 —');
  const orig = llm.makeCaller;

  // ---------- draftWorkflowsBatch ----------
  try {
    await ok('draftWorkflowsBatch：缺项 → 400', async () => {
      const r = await admin.draftWorkflowsBatch({ goal: 'x', duty: '', requirement: 'y' });
      assert.equal(r.ok, false);
      assert.equal(r.status, 400);
    });

    await ok('draftWorkflowsBatch：平台无模型 → 模拟清单（mocked:true，不报错）', async () => {
      llm.makeCaller = () => null;
      const r = await admin.draftWorkflowsBatch(INPUT);
      assert.equal(r.ok, true, r.error);
      assert.equal(r.mocked, true);
      assert.ok(Array.isArray(r.workflows) && r.workflows.length > 0, '应返回模拟清单');
      assert.ok(r.workflows.every((w) => w.name && w.desc), '每条都要有名称与说明');
    });

    await ok('draftWorkflowsBatch：非法清单 → 归一化兜住（空名剔除 / 条数上限）+ 阶段二补齐提示词与 Skill', async () => {
      llm.makeCaller = mockCallerByPrompt({
        reason: '按场景拆分',
        workflows: [
          { name: '  考勤表整理  ', desc: '每月考勤', flow: 'result' },
          { name: '', desc: '空名应被剔除', flow: 'full' },
          ...Array.from({ length: 12 }, (_, i) => ({ name: `批量${i}`, desc: 'd', flow: 'full' })),
        ],
      });
      const r = await admin.draftWorkflowsBatch(INPUT, { withSkills: true });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.mocked, false);
      assert.equal(r.model, 'mock-1');
      assert.ok(r.workflows.length <= 8, `条数应 ≤8，实际 ${r.workflows.length}`);
      assert.equal(r.workflows[0].name, '考勤表整理', '名称应 trim 且保留清单里的名字');
      assert.ok(r.workflows.every((w) => w.name), '不应含空名条目');
      // 阶段二：节点提示词 + 建议 Skill（AI- 前缀）+ 形态取生成结果
      assert.equal(r.workflows[0].flow, 'result', 'flow 应取阶段二生成结果（与 disabledNodes 成对）');
      assert.equal(r.workflows[0].nodePrompts.chat, '问清楚', '应带节点提示词');
      assert.equal(r.workflows[0].suggestedSkills.length, 1, '应带建议 Skill');
      assert.ok(r.workflows[0].suggestedSkills[0].name.startsWith('AI-'), '建议 Skill 名称应加 AI- 前缀');
      assert.deepEqual(r.genFailed, [], '本用例不应有单条生成失败');
    });

    await ok('draftWorkflowsBatch：单条配置生成失败 → 不阻断整体（进 genFailed，条目退回基础配置）', async () => {
      llm.makeCaller = () => {
        const fn = async (prompt) => {
          if (String(prompt).includes('批量创建')) {
            return JSON.stringify({ workflows: [{ name: '甲', desc: 'd', flow: 'full' }] });
          }
          throw new Error('单条挂了');
        };
        fn.config = { model: 'mock-1' };
        return fn;
      };
      const r = await admin.draftWorkflowsBatch(INPUT, { withSkills: true });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.workflows.length, 1);
      assert.equal(r.genFailed.length, 1, '失败明细应回传');
      assert.equal(r.genFailed[0].name, '甲');
      assert.ok(!r.workflows[0].nodePrompts, '失败条目不应带提示词');
    });

    await ok('draftWorkflowsBatch：模型返回非 JSON → 502', async () => {
      llm.makeCaller = () => {
        const fn = async () => '我拆不出来';
        fn.config = { model: 'mock' };
        return fn;
      };
      const r = await admin.draftWorkflowsBatch(INPUT);
      assert.equal(r.ok, false);
      assert.equal(r.status, 502);
    });

    await ok('draftWorkflowsBatch：模型调用抛错 → 502（不冒泡 500）', async () => {
      llm.makeCaller = () => {
        const fn = async () => { throw new Error('network down'); };
        fn.config = { model: 'mock' };
        return fn;
      };
      const r = await admin.draftWorkflowsBatch(INPUT);
      assert.equal(r.ok, false);
      assert.equal(r.status, 502);
      assert.match(r.error, /network down/);
    });
  } finally {
    llm.makeCaller = orig;
  }

  // ---------- createModesBatch ----------
  const groupId = (db.listUserGroups()[0] || {}).id;
  const aud = { scope: 'group', groupIds: [groupId] };
  const wfSnap = snapshot(db.db, 'workflows');
  const skSnap = snapshot(db.db, 'skills');

  try {
    await ok('createModesBatch：空清单 → 400', () => {
      const r = admin.createModesBatch({ items: [], audience: aud });
      assert.equal(r.ok, false);
      assert.equal(r.status, 400);
    });

    await ok('createModesBatch：可见范围非「按分组」→ 400', () => {
      const r = admin.createModesBatch({ items: [{ name: '甲' }], audience: { scope: 'public', groupIds: [] } });
      assert.equal(r.ok, false);
      assert.equal(r.status, 400);
      assert.match(r.error, /可见范围/);
    });

    await ok('createModesBatch：按分组但未勾任何分组 → 400（必选兜底）', () => {
      const r = admin.createModesBatch({ items: [{ name: '甲' }], audience: { scope: 'group', groupIds: [] } });
      assert.equal(r.ok, false);
      assert.equal(r.status, 400);
    });

    await ok('createModesBatch：正常批量创建（复用 createMode，逐条落库 + 可见范围按分组）', () => {
      const items = [
        { name: 'QA批量-考勤表', desc: '每月考勤', flow: 'result' },
        { name: 'QA批量-报销汇总', desc: '报销', flow: 'full' },
      ];
      const r = admin.createModesBatch({ items, audience: aud });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.created.length, 2, '应全部创建成功');
      assert.equal(r.failed.length, 0);
      assert.equal(r.total, 2);
      for (const c of r.created) {
        const cfg = db.loadWorkflow(c.mode);
        assert.ok(cfg, `工作流 ${c.mode} 应已落库`);
        assert.equal(cfg.meta.name, c.name, 'meta.name 应与清单一致');
        assert.equal(cfg.audience.scope, 'group', '可见范围应为按分组');
        assert.deepEqual(cfg.audience.groupIds, [groupId], '分组 id 应写入');
      }
    });

    await ok('createModesBatch：透传 AI 配置 → 落库带节点提示词 + 新建并挂载 Skill（本次修复点）', () => {
      const items = [{
        name: 'QA批量-带配置', desc: 'd', flow: 'result',
        input: { kind: 'material', accept: ['.xlsx'] },
        outputs: ['xlsx'],
        nodePrompts: { chat: '问', prd: '固', generate: '做', fix: '改' },
        disabledNodes: ['chat', 'prd', 'confirm'],
        suggestedSkills: [{ name: 'QA批量-知识包', description: 'd', content: '# K', mounts: ['generate'] }],
      }];
      const r = admin.createModesBatch({ items, audience: aud });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.created.length, 1);
      assert.equal(r.failed.length, 0);

      const cfg = db.loadWorkflow(r.created[0].mode);
      assert.equal(cfg.nodePrompts.chat, '问', '节点提示词应落库');
      assert.equal(cfg.nodePrompts.generate, '做');
      assert.equal(cfg.input.kind, 'material', '输入方式应落库');
      assert.deepEqual(cfg.outputs, ['xlsx'], '产出物应落库');
      assert.deepEqual([...cfg.disabledNodes].sort(), ['chat', 'confirm', 'prd'], '形态开关应落库');

      assert.equal(r.skills.created.length, 1, '应新建 1 个 Skill');
      assert.equal(r.skills.mounted.length, 1, '应挂载 1 处');
      const skill = db.listSkills().find((s) => s.name === 'QA批量-知识包');
      assert.ok(skill, 'Skill 应已入库');
      assert.ok((cfg.nodeSkills.generate || []).includes(skill.id), 'Skill 应挂到 generate 节点');
    });

    await ok('createModesBatch：超出条数上限 → 只创建前 8 条', () => {
      const items = Array.from({ length: 12 }, (_, i) => ({ name: `QA批量-上限${i}`, desc: 'd' }));
      const r = admin.createModesBatch({ items, audience: aud });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.total, 8, '应截断到 8 条');
    });
  } finally {
    restore(db.db, 'workflows', wfSnap); // 还原：不污染生产库
    restore(db.db, 'skills', skSnap);
  }

  console.log(`\n🎉 批量建工作流测试 ${passed} 项全绿`);
})();
