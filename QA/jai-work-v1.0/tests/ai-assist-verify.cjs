#!/usr/bin/env node
/**
 * 回归验证：AI 辅助配置 —— 工作流优化 / Skill 草稿 / 自动建 Skill（P2-13 · T15 补用例）
 * 运行：node QA/jai-work-v1.0/tests/ai-assist-verify.cjs
 *
 * 背景：T15 引入 workflows/optimize、skills/draft 与「新建工作流时自动创建所需 Skill」，
 *       但它们依赖真实模型 → 此前只能人工点一次，无法进回归。
 *       本脚本用 **mock 接管 llm.makeCaller**（不发起任何真实模型调用、不消耗额度），
 *       把「参数校验 → 提示词注入 → 返回解析 → 归一化兜底 → 落库」整条链路固化。
 *
 * 覆盖：
 *  A. 参数校验（均发生在 makeCaller 之前，断言未触发模型）：未知 mode 400 / 无方向无备注 400 / 非法方向被过滤→400 / draftSkill 空场景 400
 *  B. 平台无模型时的 503 分支（optimize / draftSkill）
 *  C. 提示词注入：优化方向文案 / 管理员备注 / 「现有配置」段落 / withSkills 纪律口径
 *  D. 返回解析与归一化：空串=保持原样 / 新文本被采用 / 非法产出物被兜底 / changes 截断 / suggestedSkills 上限与 exists 与 mounts 过滤 / 非 JSON → 502
 *  E. Skill 草稿解析：字段落定 / 空名兜底「未命名 Skill」/ 非 JSON → 502
 *  F. createMode 自动建 Skill：created / 同名 reused / 非法挂载点被过滤；未传 audience 时默认授权「内测组」
 *
 * 收尾：删除本次自建的工作流与 Skill，零残留。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));
const llm = require(path.join(ROOT, 'server/llm.cjs'));

const TS = Date.now().toString(36);
const PREFIX = `T-AIA-${TS}`;
const SK = `${PREFIX}-SKILL`;
const REAL_MODE = build.allModes()[0].mode; // 一个真实存在的工作模式（用于未触发模型的分支）

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// ---- mock 接管模型 ----
const origMakeCaller = llm.makeCaller;
let callCount = 0; let capturedPrompt = ''; let nextReply = null;
const mockCaller = async (prompt) => {
  callCount += 1; capturedPrompt = String(prompt);
  if (nextReply instanceof Error) throw nextReply;
  return nextReply;
};
mockCaller.config = { model: 'mock-model' };
const useMock = (reply) => { nextReply = reply; callCount = 0; capturedPrompt = ''; llm.makeCaller = () => mockCaller; };
const useNoModel = () => { llm.makeCaller = () => null; };

const createdModes = [];
function cleanup() {
  llm.makeCaller = origMakeCaller;
  for (const m of createdModes) { try { admin.deleteMode(m); } catch { /* ignore */ } }
  try {
    // 本次可能建的 Skill：主用例的 SK + F3 的 `${PREFIX}-S3`（统一按名字前缀兜底）
    for (const s of db.listSkills().filter((x) => x.name === SK || x.name.startsWith(PREFIX))) db.deleteSkill(s.id);
  } catch { /* ignore */ }
}

const validSkill = (over = {}) => ({ name: SK, description: 'd', content: '# 内容', mounts: ['generate'], ...over });

(async () => {
  // ================= A. 参数校验（不应触发模型）=================
  console.log('== A. 参数校验（makeCaller 之前返回）==');
  useMock('{}');
  const a1 = await admin.optimizeWorkflow('__no_such_mode__', { goals: ['prompt_pro'] });
  check('A1 未知工作模式 → 400', a1.status === 400 && /未知工作模式/.test(a1.error || ''), `${a1.status}`);
  const a2 = await admin.optimizeWorkflow(REAL_MODE, {});
  check('A2 无方向且无备注 → 400', a2.status === 400 && /至少选择/.test(a2.error || ''), `${a2.status}`);
  const a3 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['not_a_goal'], note: '' });
  check('A3 全部方向非法（被过滤为空）→ 400', a3.status === 400, `${a3.status}`);
  const a4 = await admin.draftSkill('   ');
  check('A4 Skill 场景为空 → 400', a4.status === 400 && /场景/.test(a4.error || ''), `${a4.status}`);
  check('A5 上述校验全程未触发模型调用', callCount === 0, `callCount=${callCount}`);

  // ================= B. 平台无模型的 503 分支 =================
  console.log('== B. 平台无模型 → 503 ==');
  useNoModel();
  const b1 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro'] });
  check('B1 optimize 无可用模型 → 503', b1.status === 503 && /模型管理/.test(b1.error || ''), `${b1.status}`);
  const b2 = await admin.draftSkill('写一份客服话术');
  check('B2 draftSkill 无可用模型 → 503', b2.status === 503, `${b2.status}`);

  // ================= C. 提示词注入（捕获传给模型的 prompt）=================
  console.log('== C. 提示词注入 ==');
  useMock(JSON.stringify({ nodePrompts: {}, outputs: ['html'], changes: [] }));
  await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro', 'add_skills'], note: '希望更专业些' });
  check('C1 callCount 恰好 1（真实走了模型一次）', callCount === 1, `callCount=${callCount}`);
  check('C2 含「现有配置」段落', capturedPrompt.includes('现有配置'));
  check('C3 含「现有节点提示词」段落（增量优化而非重写）', capturedPrompt.includes('现有节点提示词'));
  check('C4 优化方向渲染为中文文案', capturedPrompt.includes('提示词更专业') && capturedPrompt.includes('补挂当前缺失的领域知识包'));
  check('C5 管理员备注注入', capturedPrompt.includes('希望更专业些'));

  useMock(JSON.stringify({ nodePrompts: {}, outputs: ['html'], changes: [] }));
  await admin.optimizeWorkflow(REAL_MODE, { goals: ['add_skills'], withSkills: true });
  check('C6 withSkills=true → 要求「凡是缺的都必须给出 suggestedSkills」', capturedPrompt.includes('必须给出 suggestedSkills'));
  useMock(JSON.stringify({ nodePrompts: {}, outputs: ['html'], changes: [] }));
  await admin.optimizeWorkflow(REAL_MODE, { goals: ['add_skills'] });
  check('C7 withSkills 缺省 → 口径为「最多 2 个」', capturedPrompt.includes('最多 2 个'));

  // ================= D. 返回解析与归一化 =================
  console.log('== D. 返回解析与归一化 ==');
  const baseWf = build.getWorkflowConfig(REAL_MODE);
  useMock(JSON.stringify({ nodePrompts: { chat: '', prd: '', generate: '', fix: '' }, outputs: [], changes: [] }));
  const d1 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro'] });
  check('D1 空串 = 保持原样（nodePrompts 回落原配置）',
    d1.ok && build.NODE_KEYS.every((k) => d1.optimized.nodePrompts[k] === (baseWf.nodePrompts[k] || '')),
    JSON.stringify(d1.optimized && d1.optimized.nodePrompts));

  useMock(JSON.stringify({ nodePrompts: { chat: '', prd: '', generate: '全新的生成提示词', fix: '' }, outputs: [], changes: [] }));
  const d2 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro'] });
  check('D2 给新文本 → 被采用', d2.ok && d2.optimized.nodePrompts.generate === '全新的生成提示词');

  useMock(JSON.stringify({ nodePrompts: {}, outputs: ['不存在的形态'], maxFixAttempts: 999, changes: [] }));
  const d3 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['outputs_fix'] });
  check('D3 非法产出物被归一化兜底（不抛错、仍在合法集合）',
    d3.ok && Array.isArray(d3.optimized.outputs) && d3.optimized.outputs.length > 0,
    JSON.stringify(d3.optimized && d3.optimized.outputs));

  useMock(JSON.stringify({
    nodePrompts: {}, outputs: [],
    changes: Array.from({ length: 20 }, (_, i) => ({ field: `f${i}`, why: `w${i}` })),
  }));
  const d4 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro'] });
  check('D4 changes 截断 ≤ 8', d4.ok && d4.changes.length <= 8, `${d4.changes && d4.changes.length}`);

  const existingSkillName = (db.listSkills()[0] || {}).name || '不存在';
  useMock(JSON.stringify({
    nodePrompts: {}, outputs: [], changes: [],
    suggestedSkills: [
      { name: existingSkillName, description: 'x', content: 'y', mounts: ['generate'] },
      { name: `${PREFIX}-S1`, description: 'x', content: 'y', mounts: ['prd', 'badnode'] },
      { name: `${PREFIX}-S2`, description: 'x', content: 'y', mounts: ['fix'] },
    ],
  }));
  const d5 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['add_skills'] });
  check('D5 suggestedSkills 上限 2（withSkills=false）', d5.ok && d5.suggestedSkills.length === 2, `${d5.suggestedSkills && d5.suggestedSkills.length}`);
  check('D5 同名已存在 → exists=true（应用时会复用）', d5.suggestedSkills[0].exists === true);
  check('D5 mounts 过滤非法节点', (() => {
    const s1 = d5.suggestedSkills[1];
    return s1 && s1.mounts.includes('prd') && !s1.mounts.includes('badnode');
  })(), JSON.stringify(d5.suggestedSkills[1] && d5.suggestedSkills[1].mounts));

  useMock('这不是 JSON');
  const d6 = await admin.optimizeWorkflow(REAL_MODE, { goals: ['prompt_pro'] });
  check('D6 模型返回不可解析 → 502', d6.status === 502, `${d6.status}`);

  // ================= E. Skill 草稿解析 =================
  console.log('== E. Skill 草稿解析 ==');
  useMock(JSON.stringify({ name: '客服话术', description: '处理日常咨询', content: '# 角色\n你是客服' }));
  const e1 = await admin.draftSkill('写一份客服话术知识包');
  check('E1 正常返回 → 字段落定', e1.ok && e1.draft.name === '客服话术' && /客服/.test(e1.draft.content), JSON.stringify(e1.draft));

  useMock(JSON.stringify({ name: '', description: 'd', content: 'c' }));
  const e2 = await admin.draftSkill('场景');
  check('E2 空名 → 兜底「未命名 Skill」', e2.ok && e2.draft.name === '未命名 Skill', e2.draft && e2.draft.name);

  useMock('oops not json');
  const e3 = await admin.draftSkill('场景');
  check('E3 非 JSON → 502', e3.status === 502, `${e3.status}`);

  // ================= F. createMode 自动建 Skill + 默认授权 =================
  console.log('== F. createMode 自动建 Skill / 默认授权 ==');
  const f1 = admin.createMode({ name: `${PREFIX}-WF1`, desc: 'test', skills: [validSkill()] });
  if (f1.ok) createdModes.push(f1.mode);
  check('F1 新建工作流成功', f1.ok, f1.error);
  check('F1 Skill 被创建并挂载到 generate', (() => {
    if (!f1.ok || !f1.skills) return false;
    const sk = db.listSkills().find((x) => x.name === SK);
    return f1.skills.created.includes(SK) && !!sk && (f1.config.nodeSkills.generate || []).includes(sk.id);
  })(), JSON.stringify(f1.skills));

  const f2 = admin.createMode({ name: `${PREFIX}-WF2`, desc: 'test', skills: [validSkill()] });
  if (f2.ok) createdModes.push(f2.mode);
  check('F2 同名 Skill 二次引用 → reused（不重复创建）', f2.ok && f2.skills.reused.includes(SK), JSON.stringify(f2.skills && f2.skills.reused));

  const f3 = admin.createMode({ name: `${PREFIX}-WF3`, desc: 'test', skills: [validSkill({ name: `${PREFIX}-S3`, mounts: ['badnode'] })] });
  if (f3.ok) createdModes.push(f3.mode);
  check('F3 非法挂载点被过滤 → 不挂载', f3.ok && !f3.skills.mounted.some((x) => x.name === `${PREFIX}-S3`),
    JSON.stringify(f3.skills && f3.skills.mounted));

  const beta = db.listUserGroups().find((g) => g.name === '内测组');
  check('F4 未传 audience → 默认授权「内测组」', (() => {
    const aud = f1.ok && f1.config.audience;
    return !!aud && aud.scope === 'group' && !!beta && aud.groupIds.includes(beta.id);
  })(), f1.ok ? JSON.stringify(f1.config.audience) : 'createMode 失败');

  cleanup();
  console.log(`\nAI 辅助配置验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
