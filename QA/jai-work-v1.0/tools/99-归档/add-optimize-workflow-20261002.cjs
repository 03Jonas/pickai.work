/** 追加：工作流 AI 优化（optimizeWorkflow）——在现有配置上增量优化，只回草稿不落库 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/admin-api.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('async function optimizeWorkflow')) { console.log('already added'); process.exit(0); }

const CODE = `
/** AI 优化方向枚举（前端多选；顺序即展示顺序） */
const WF_OPT_GOALS = {
  prompt_pro: '提示词更专业（补纪律、输出格式约束、边界条件）',
  prompt_lean: '提示词更简洁（去掉冗余，降低 token 成本）',
  add_skills: '补挂当前缺失的领域知识包（Skill）',
  outputs_fix: '修产出物形态与探测检查项（当前配置不合理时）',
};

/**
 * AI 优化现有工作流的提示词：把**当前配置**喂给模型做增量优化（不是从零重写）。
 * 纪律写在提示词里：未配置项才给全新提示词；给空串表示不改；每项改动必须附理由。
 */
function buildOptimizePrompt(mode, wf, goals, note) {
  const skillLabel = (ids) => (Array.isArray(ids) ? ids : [])
    .map((id) => {
      const sk = db.listSkills().find((x) => x.id === id);
      return sk ? \`\${sk.name}（\${String(sk.description || '').slice(0, 60)}）\` : id;
    })
    .join('；') || '（无）';
  const cur = build.NODE_KEYS.map((k) => \`### \${k}\\n\${(wf.nodePrompts && wf.nodePrompts[k]) || '（未配置 → 用平台内置提示词）'}\`).join('\\n\\n');
  return [
    '你是 JAI-work 的业务中台助手。管理员会给出一个工作流的**现有配置**，请在保留仍然成立的设定前提下优化它。',
    '',
    '## 工作流定位',
    \`\${(wf.meta && wf.meta.name) || mode}：\${(wf.meta && wf.meta.desc) || '（无描述）'}\`,
    '',
    '## 现有配置',
    \`输入方式：\${(wf.input && wf.input.kind) || 'qa'}\${Array.isArray(wf.input && wf.input.accept) && wf.input.accept.length ? \`（可上传 \${wf.input.accept.join('/')}）\` : ''}\`,
    \`产出物形态：\${(Array.isArray(wf.outputs) && wf.outputs.join('/')) || 'html'}\`,
    \`最大修复轮次：\${wf.maxFixAttempts || 3}\`,
    \`探测检查项：\${JSON.stringify(wf.checks || {})}\`,
    '已挂载 Skill：',
    ...build.NODE_KEYS.map((k) => \`- \${k}：\${skillLabel(wf.nodeSkills && wf.nodeSkills[k])}\`),
    '',
    '## 现有节点提示词（**必须在这些内容基础上修改，不要从零重写**；标「未配置」的才给全新提示词）',
    cur,
    '',
    '## 优化方向（管理员勾选，可能多个）',
    (goals.length ? goals.map((g) => \`- \${WF_OPT_GOALS[g] || g}\`) : ['- （未指定，自行判断最值得改的地方）']).join('\\n'),
    note ? \`\\n管理员补充要求：\${note}\` : '',
    '',
    '## 输出（只输出 JSON，不要任何解释文字）',
    '{"nodePrompts":{"chat":"...","prd":"...","generate":"...","fix":"..."},',
    ' "outputs":["xlsx"],',
    ' "maxFixAttempts":3,',
    ' "checks":{"content":true,"placeholder":true,"assets":true},',
    ' "changes":[{"field":"generate 提示词","why":"改动理由（一句中文）"}],',
    ' "suggestedSkills":[{"name":"知识包名","description":"一句话说明","mounts":["generate"],"content":"markdown 内容"}]}',
    '',
    '## 纪律',
    '- nodePrompts 必须四个键都给：**确定要改的给新全文；不需要改的给空字符串 ""（表示保持原样）**',
    '- 只改真正影响效果的地方，不要为了显得改了而重写全部',
    '- changes 说明每一处改动的理由，管理员要靠它判断你是否改对',
    '- suggestedSkills 最多 2 个，只在确实缺知识包时给；**同名即复用**（已存在同名就别另起名字）；content 300~1200 字的 markdown 可执行指令',
  ].join('\\n');
}

/**
 * AI 优化工作流（2026-10-02）：读现状 → 按方向增量优化 → **只返回草稿**，
 * 管理员在编辑器里预览（改动摘要 + 完整新文本）后自行应用。
 * 归一化兜底：AI 幻觉的超长/非法值都被 normalizeWorkflowConfig 与长度截断挡住。
 */
async function optimizeWorkflow(mode, body) {
  const m = String(mode || '');
  if (!build.allModes().some((x) => x.mode === m)) return { ok: false, status: 400, error: '未知工作模式' };
  const wf = build.getWorkflowConfig(m);
  const goals = (Array.isArray(body && body.goals) ? body.goals : []).map(String).filter((g) => WF_OPT_GOALS[g]).slice(0, 4);
  const note = String((body && body.note) || '').trim().slice(0, 500);
  if (!goals.length && !note) return { ok: false, status: 400, error: '请至少选择一个优化方向，或补充说明你希望怎么改' };

  const caller = llm.makeCaller(null, { byokOnly: false }); // 平台兜底模型
  if (!caller) return { ok: false, status: 503, error: '平台未配置可用模型，无法优化（请先到「模型管理」启用一个）' };

  let raw = '';
  try {
    raw = await caller(buildOptimizePrompt(m, wf, goals, note), { maxTokens: 8000, temperature: 0.3, json: true, timeout: 120000 });
  } catch (e) {
    return { ok: false, status: 502, error: \`模型调用失败：\${e.message}\` };
  }
  const mt = String(raw || '').match(/\\{[\\s\\S]*\\}/);
  if (!mt) return { ok: false, status: 502, error: '模型没有返回可解析的优化草稿，请重试' };
  let o;
  try { o = JSON.parse(mt[0]); } catch (e) { return { ok: false, status: 502, error: \`草稿解析失败：\${e.message}\` }; }

  // 提示词：空串 = 保持原样（AI 明确表示不改）；超长截断
  const npIn = (o.nodePrompts && typeof o.nodePrompts === 'object') ? o.nodePrompts : {};
  const nodePrompts = {};
  for (const k of build.NODE_KEYS) {
    const v = String(npIn[k] == null ? '' : npIn[k]).slice(0, 20000).trim();
    nodePrompts[k] = v || ((wf.nodePrompts && wf.nodePrompts[k]) || '');
  }
  // 其余字段照旧走归一化（非法产出物/超范围修复轮次都被兜住）
  const normalized = build.normalizeWorkflowConfig(m, {
    v: build.CONFIG_VERSION,
    baseMode: wf.baseMode,
    nodePrompts,
    outputs: Array.isArray(o.outputs) ? o.outputs : wf.outputs,
    maxFixAttempts: o.maxFixAttempts,
    checks: (o.checks && typeof o.checks === 'object') ? o.checks : wf.checks,
    input: wf.input,
    status: wf.status,
  });

  const all = db.listSkills();
  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])
    .filter((x) => x && typeof x.name === 'string' && typeof x.content === 'string' && x.name.trim())
    .slice(0, 2)
    .map((x) => ({
      name: x.name.trim().slice(0, 40),
      description: String(x.description || '').trim().slice(0, 200),
      content: String(x.content).slice(0, 20000),
      mounts: (Array.isArray(x.mounts) && x.mounts.length ? x.mounts : ['generate']).filter((k) => build.NODE_KEYS.includes(k)),
      exists: !!all.find((sk) => sk.name === x.name.trim()), // 同名已存在 → 应用时复用，不重复创建
    }));

  return {
    ok: true,
    model: (caller.config && caller.config.model) || '',
    optimized: {
      nodePrompts: normalized.nodePrompts,
      outputs: normalized.outputs,
      maxFixAttempts: normalized.maxFixAttempts,
      checks: normalized.checks,
    },
    changes: (Array.isArray(o.changes) ? o.changes : []).slice(0, 8)
      .map((c) => ({ field: String((c && c.field) || '').slice(0, 40), why: String((c && c.why) || '').slice(0, 200) }))
      .filter((c) => c.field || c.why),
    suggestedSkills,
  };
}
`;

// 插到 draftSkill 之前（Skill 仓库段落前），保持 AI 相关函数聚在一起
const anchor = '/** Skill 仓库 */\nfunction listSkills()';
if (!s.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
s = s.replace(anchor, CODE + '\n' + anchor);

// exports
s = s.replace('  listArtifacts, draftWorkflow,', '  listArtifacts, draftWorkflow, optimizeWorkflow,');

fs.writeFileSync(p, s);
console.log('optimizeWorkflow added');
