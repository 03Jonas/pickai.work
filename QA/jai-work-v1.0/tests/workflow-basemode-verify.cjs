/**
 * 自定义工作流基础形态与模板适用性回归。
 * 覆盖 AI 草稿→创建、批量创建、存量读取/保存/复制、运行时注入。
 * DB 方法使用内存替身，不写真实配置；模型使用 mock，不消耗 Key。
 * 运行：node QA/jai-work-v1.0/tests/workflow-basemode-verify.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const SERVER = path.resolve(__dirname, '../../../jai-work-v1.0/server');
const admin = require(path.join(SERVER, 'admin-api.cjs'));
const build = require(path.join(SERVER, 'build-orchestrator.cjs'));
const db = require(path.join(SERVER, 'db.cjs'));
const llm = require(path.join(SERVER, 'llm.cjs'));
const c1 = require(path.join(SERVER, 'c1-mock.cjs'));
const { BUILTIN_SKILLS } = require(path.join(SERVER, 'builtin-skills.cjs'));

let pass = 0;
let fail = 0;
async function test(label, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`PASS ${label}`);
  } catch (e) {
    fail += 1;
    console.error(`FAIL ${label}: ${e.stack}`);
  }
}
const templateIds = Object.values(build.MODE_TEMPLATE_SKILL);
const noTemplate = (cfg) => {
  for (const ids of Object.values(cfg.nodeSkills)) {
    assert.ok(ids.every((id) => !templateIds.includes(id)), '不应包含站点模板');
  }
};

(async () => {
  await test('提示词区分基础分类、工作形态、交付格式', () => {
    const prompt = admin.buildDraftPrompt('一次性整理一批资料，生成报告', true);
    for (const mode of build.BUILTIN_MODES) assert.ok(prompt.includes(`- ${mode}：`));
    assert.ok(prompt.includes('"baseMode":"site|portal|tool|doc|chat"'));
    assert.ok(prompt.includes('result / answer / 纯文档交付不挂任何内置站点模板'));
    assert.ok(prompt.includes('一次性文档整理不是「上传文档建站」'));
  });
  await test('baseMode 大小写/缺省/非法兼容', () => {
    assert.equal(admin.normBaseMode('  DOC '), 'doc');
    assert.equal(admin.normBaseMode('tool'), 'tool');
    assert.equal(admin.normBaseMode('website'), 'site');
    assert.equal(admin.normBaseMode(undefined), 'site');
    assert.equal(admin.optBaseMode('CHAT'), 'chat');
    assert.equal(admin.optBaseMode('nope'), undefined);
  });

  for (const flow of ['result', 'answer']) {
    for (const baseMode of build.BUILTIN_MODES) {
      await test(`${flow}/${baseMode} 存量误挂全部模板被过滤，业务Skill与知识库保留`, () => {
        const source = {
          v: 4, baseMode, flow, outputs: ['docx'],
          nodeSkills: Object.fromEntries(build.NODE_KEYS.map((node) => [node, [...templateIds, 'business-skill']])),
          nodeKnowledge: { generate: ['business-kb'] },
          nodePrompts: { generate: '按文档整理规范输出' },
        };
        const before = JSON.stringify(source);
        const cfg = build.normalizeWorkflowConfig('doc-cleanup', source);
        noTemplate(cfg);
        for (const node of build.NODE_KEYS) assert.deepEqual(cfg.nodeSkills[node], ['business-skill']);
        assert.deepEqual(cfg.nodeKnowledge.generate, ['business-kb']);
        assert.equal(cfg.nodePrompts.generate, source.nodePrompts.generate);
        assert.equal(JSON.stringify(source), before, '不修改输入对象');
      });
    }
  }
  for (const output of ['md', 'docx', 'xlsx', 'pptx']) {
    await test(`full/${output} 纯文件交付同样不保留站点模板`, () => {
      noTemplate(build.normalizeWorkflowConfig('file-project', {
        v: 4, flow: 'full', outputs: [output], nodeSkills: { generate: templateIds },
      }));
    });
  }
  await test('旧档迁移不会给 result/answer/纯文件补站点模板', () => {
    for (const source of [
      { flow: 'result' }, { flow: 'answer' }, { flow: 'full', outputs: ['docx'] },
    ]) noTemplate(build.normalizeWorkflowConfig('legacy-file', source));
    assert.deepEqual(build.normalizeWorkflowConfig('portal', {}).nodeSkills.generate, ['builtin-tpl-portal']);
  });
  await test('v2+ 已显式清空的项目型网页模板不会重新回填', () => {
    assert.deepEqual(build.normalizeWorkflowConfig('site', { v: 2, nodeSkills: { generate: [] } }).nodeSkills.generate, []);
  });
  await test('full/html 保留模板；非法flow维持兼容默认', () => {
    const cfg = build.normalizeWorkflowConfig('site', {
      v: 4, flow: 'bad', outputs: ['html'], nodeSkills: { generate: ['builtin-tpl-site'] },
    });
    assert.equal(cfg.flow, 'full');
    assert.deepEqual(cfg.nodeSkills.generate, ['builtin-tpl-site']);
    assert.equal(build.allowsTemplateSkills({ flow: 'full', outputs: ['docx', 'html'] }), true);
  });

  // 模块边界内存替身：避免与常驻服务/其它会话并行修改真实 DB。
  const original = {};
  const replace = (key, fn) => { original[key] = db[key]; db[key] = fn; };
  const rows = new Map();
  const skills = new Map(BUILTIN_SKILLS.map((s) => [s.id, { ...s }]));
  skills.set('business-skill', { id: 'business-skill', name: 'AI-资料整理', content: 'BUSINESS_RULES' });
  const copy = (value) => value ? JSON.parse(JSON.stringify(value)) : null;
  replace('loadWorkflow', (key) => copy(rows.get(key)));
  replace('saveWorkflow', (key, cfg) => { rows.set(key, copy(cfg)); });
  replace('listWorkflows', () => [...rows].map(([type, config]) => ({ type, config: copy(config), updatedAt: null })));
  replace('listSkills', () => [...skills.values()].map(copy));
  replace('loadSkill', (id) => skills.get(id)?.content || '');
  replace('loadKnowledgeText', () => ['BUSINESS_REFERENCE']);
  replace('listUserGroups', () => []);
  replace('saveSkill', (s) => {
    const skill = { ...s, id: `test-skill-${skills.size}` };
    skills.set(skill.id, skill);
    return { ok: true, skill };
  });
  const originalCaller = llm.makeCaller;
  const aud = { scope: 'group', groupIds: ['test-group'] };
  try {
    for (const baseMode of build.BUILTIN_MODES) {
      await test(`创建full/html/${baseMode} 仍默认挂对应模板`, () => {
        const r = admin.createMode({ name: '网站开发', baseMode, flow: 'full', outputs: ['html'] });
        assert.equal(r.ok, true, r.error);
        assert.deepEqual(r.config.nodeSkills.generate, [build.MODE_TEMPLATE_SKILL[baseMode]]);
      });
    }
    await test('AI一次性文档草稿即使错给site，创建仍不挂官网模板，业务Skill正常复用', async () => {
      llm.makeCaller = () => async () => JSON.stringify({
        key: 'document-cleanup', name: '文档整理', desc: '整理资料并输出报告', baseMode: 'site',
        flow: 'result', outputs: ['docx'], input: { kind: 'material' },
        disabledNodes: ['chat', 'prd', 'confirm'],
        nodePrompts: { generate: '严格按资料整理规范输出' },
        suggestedSkills: [{ name: '资料整理', content: 'BUSINESS_RULES', mounts: ['generate'] }],
      });
      const drafted = await admin.draftWorkflow('一次性文档整理', { withSkills: true });
      assert.equal(drafted.ok, true, drafted.error);
      const d = drafted.draft;
      const created = admin.createMode({ ...d, skills: d.suggestedSkills });
      assert.equal(created.ok, true, created.error);
      noTemplate(created.config);
      assert.deepEqual(created.config.nodeSkills.generate, ['business-skill']);
      assert.deepEqual(created.skills.reused, ['AI-资料整理']);
      assert.equal(created.config.input.kind, 'material');
      assert.equal(created.config.nodePrompts.generate, '严格按资料整理规范输出');
      assert.deepEqual(created.config.outputs, ['docx']);
    });
    await test('批量创建result/answer含html也不默认挂模板，full纯文件同样不挂', () => {
      const r = admin.createModesBatch({
        audience: aud, status: 'draft', items: [
          { name: '单次整理', flow: 'result', outputs: ['html'], baseMode: 'doc' },
          { name: '知识库问答', flow: 'answer', outputs: ['html'], baseMode: 'chat' },
          { name: '报告项目', flow: 'full', outputs: ['docx'], baseMode: 'site' },
          { name: '缺省分类的单次整理', flow: 'result' },
        ],
      });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.created.length, 4);
      for (const item of r.created) noTemplate(db.loadWorkflow(item.mode));
    });
    await test('新建业务Skill仍按指定节点挂载，不被模板过滤误伤', () => {
      const r = admin.createMode({
        name: '资料质检', flow: 'result', outputs: ['md'],
        skills: [{ name: 'AI-资料质检', content: 'CHECK_RULES', mounts: ['generate', 'fix'] }],
      });
      assert.equal(r.ok, true, r.error);
      assert.deepEqual(r.skills.created, ['AI-资料质检']);
      assert.equal(r.config.nodeSkills.generate.length, 1);
      assert.deepEqual(r.config.nodeSkills.generate, r.config.nodeSkills.fix);
      noTemplate(r.config);
    });
    await test('新建full省略基础分类与outputs仍兼容site/html默认', () => {
      const r = admin.createMode({ name: '旧接口默认项目' });
      assert.equal(r.ok, true);
      assert.equal(r.config.baseMode, 'site');
      assert.deepEqual(r.config.nodeSkills.generate, ['builtin-tpl-site']);
    });
    await test('存量误挂：读取过滤、保存清除、复制不传播', () => {
      const key = 'old-result';
      rows.set(key, {
        v: 4, baseMode: 'site', flow: 'result', outputs: ['docx'],
        meta: { name: '旧文档整理' },
        nodeSkills: { generate: ['builtin-tpl-site', 'business-skill'] },
      });
      noTemplate(build.getWorkflowConfig(key));
      assert.ok(db.loadWorkflow(key).nodeSkills.generate.includes('builtin-tpl-site'), '读取不直接改DB');
      const cloned = admin.copyMode(key);
      assert.equal(cloned.ok, true, cloned.error);
      noTemplate(build.getWorkflowConfig(cloned.mode));
      const saved = admin.saveMode(key, { config: db.loadWorkflow(key) });
      assert.equal(saved.ok, true, saved.error);
      noTemplate(db.loadWorkflow(key));
      assert.deepEqual(saved.config.nodeSkills.generate, ['business-skill']);
    });
    await test('切换full→result保存后模板清除，改回full不擅自回填', () => {
      const r = admin.createMode({ name: '切换工作形态', flow: 'full' });
      const changed = admin.saveMode(r.mode, { config: { ...r.config, flow: 'result' } });
      noTemplate(changed.config);
      const restored = admin.saveMode(r.mode, { config: { ...changed.config, flow: 'full' } });
      assert.deepEqual(restored.config.nodeSkills.generate, []);
    });
    for (const flow of ['result', 'answer']) {
      await test(`运行时${flow}旧快照不注入站点模板，保留业务规范/知识库/提示词`, () => {
        const x = build.llmNodeExtras('generate', {
          flow, nodeSkills: { generate: ['builtin-tpl-site', 'business-skill'] },
          nodeKnowledge: { generate: ['business-kb'] }, nodePrompts: { generate: 'CUSTOM_PROMPT' },
        });
        assert.equal(x.skillText, 'BUSINESS_RULES');
        assert.equal(x.knowledgeText, 'BUSINESS_REFERENCE');
        assert.equal(x.override, 'CUSTOM_PROMPT');
      });
    }
    await test('混合html/docx项目实际选docx时不注入站点模板，选html时保留', () => {
      const wf = {
        flow: 'full', outputs: ['html', 'docx'],
        nodeSkills: { generate: ['builtin-tpl-site', 'business-skill'] },
      };
      assert.equal(build.llmNodeExtras('generate', wf, 'docx').skillText, 'BUSINESS_RULES');
      assert.ok(build.llmNodeExtras('generate', wf, 'html').skillText.includes('官网 / 落地页'));
      assert.ok(build.llmNodeExtras('generate', wf, 'html').skillText.includes('BUSINESS_RULES'));
    });
    await test('未选格式的旧会话output=null仍保留项目型网页模板', () => {
      const wf = { flow: 'full', outputs: ['html'], nodeSkills: { chat: ['builtin-tpl-site'] } };
      assert.ok(build.llmNodeExtras('chat', wf, null).skillText.includes('官网 / 落地页'));
      assert.ok(build.llmNodeExtras('chat', wf, '').skillText.includes('官网 / 落地页'));
    });
    for (const flow of ['result', 'full']) {
      await test(`C1真实出题及摘要入口过滤旧chatSkills（${flow}/docx），保留业务规范`, async () => {
        const key = `old-chat-${flow}`;
        rows.set(key, { v: 4, baseMode: 'site', flow, outputs: ['html', 'docx'] });
        const session = c1.createSession({
          type: key, project_name: '整理资料', inputKind: 'ai', output: 'docx',
          chatSkills: ['builtin-tpl-site', 'business-skill'], chatKnowledge: ['business-kb'],
        });
        let questionPrompt = '';
        await c1.nextStep(session, [], async (prompt) => {
          questionPrompt = prompt;
          return JSON.stringify({ slot: 'F1', question: '要整理哪些资料？', type: 'free' });
        });
        assert.ok(questionPrompt.includes('BUSINESS_RULES'));
        assert.ok(questionPrompt.includes('BUSINESS_REFERENCE'));
        assert.ok(!questionPrompt.includes('官网 / 落地页'));
        session.aiCount = 1000; // 达到澄清轮次上限，进入真实finalize→摘要链路。
        let summaryPrompt = '';
        await c1.nextStep(session, [], async (prompt) => {
          if (prompt.includes('需求确认摘要')) {
            summaryPrompt = prompt;
            return JSON.stringify({ sections: [{ title: '资料整理', items: [
              { label: '资料', value: '原始材料' }, { label: '产出', value: '整理报告' },
            ] }] });
          }
          return '需求已记录';
        });
        assert.ok(summaryPrompt.includes('BUSINESS_RULES'));
        assert.ok(summaryPrompt.includes('BUSINESS_REFERENCE'));
        assert.ok(!summaryPrompt.includes('官网 / 落地页'));
      });
    }
    await test('参数校验不变：空批量清单/未选分组拒绝创建', () => {
      assert.equal(admin.createModesBatch({ items: [], audience: aud }).status, 400);
      assert.equal(admin.createModesBatch({ items: [{ name: 'x' }], audience: { scope: 'group', groupIds: [] } }).status, 400);
    });
  } finally {
    for (const [key, fn] of Object.entries(original)) db[key] = fn;
    llm.makeCaller = originalCaller;
  }
  console.log(`RESULT ${pass} passed / ${fail} failed; mock DB only; no real LLM calls`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
