/** AI 优化：一并创建并挂载 Skill —— 勾选框常驻 + 勾选即主动要求 AI 检查 Skill 缺口 */
const fs = require('fs');
const BASE = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';

// ---------- 1) 后端：optimizeWorkflow 支持 withSkills（勾选时强制要求 AI 检查并给出 Skill 建议） ----------
const ap = BASE + 'server/admin-api.cjs';
let a = fs.readFileSync(ap, 'utf8');
if (!a.includes('function buildOptimizePrompt(mode, wf, goals, note, withSkills)')) {
  a = a.replace(
    'function buildOptimizePrompt(mode, wf, goals, note) {',
    'function buildOptimizePrompt(mode, wf, goals, note, withSkills) {'
  );
  const A = "    '- suggestedSkills 最多 2 个，只在确实缺知识包时给；**同名即复用**（已存在同名就别另起名字）；content 300~1200 字的 markdown 可执行指令',";
  if (!a.includes(A)) { console.log('A MISSING'); process.exit(1); }
  a = a.replace(A, A + `
    withSkills
      ? '- 管理员要求检查 Skill 缺口：**逐个节点判断是否缺少领域知识包，凡是缺的都必须给出 suggestedSkills**（不要因为"看起来够了"就跳过）'
      : '- suggestedSkills 最多 2 个，只在确实缺知识包时给',`);

  const B = "  const note = String((body && body.note) || '').trim().slice(0, 500);";
  if (!a.includes(B)) { console.log('B MISSING'); process.exit(1); }
  a = a.replace(B, B + "\n  const withSkills = !!(body && body.withSkills); // 勾选「一并创建并挂载」→ 强制要求 AI 补齐 Skill 建议");

  const C = "    raw = await caller(buildOptimizePrompt(m, wf, goals, note), { maxTokens: 8000, temperature: 0.3, json: true, timeout: 120000 });";
  if (!a.includes(C)) { console.log('C MISSING'); process.exit(1); }
  a = a.replace(C, "    raw = await caller(buildOptimizePrompt(m, wf, goals, note, withSkills), { maxTokens: 8000, temperature: 0.3, json: true, timeout: 120000 });");

  // 勾选时最多给 3 个（一个节点一个），默认 2 个
  a = a.replace('    .slice(0, 2)\n    .map((x) => ({\n      name: x.name.trim().slice(0, 40),', '    .slice(0, withSkills ? 3 : 2)\n    .map((x) => ({\n      name: x.name.trim().slice(0, 40),');

  fs.writeFileSync(ap, a);
  console.log('admin-api patched');
}

// ---------- 2) api.js：透传 withSkills ----------
const apif = BASE + 'console/src/api.js';
let f = fs.readFileSync(apif, 'utf8');
if (!f.includes('withSkills = false')) {
  f = f.replace(
    "  optimizeWorkflow(mode, goals, note) { return post('/admin/workflows/optimize', { mode, goals, note }); },",
    "  optimizeWorkflow(mode, goals, note, withSkills = false) { return post('/admin/workflows/optimize', { mode, goals, note, withSkills }); },"
  );
  fs.writeFileSync(apif, f);
  console.log('api.js patched');
}

// ---------- 3) WorkflowEditor：勾选框移到生成前（常驻），生成时随请求带上 ----------
const wp = BASE + 'console/src/pages/WorkflowEditor.jsx';
let w = fs.readFileSync(wp, 'utf8');
if (w.includes('wf_opt_with_skills')) {
  // 3a) 请求带上 withSkills
  w = w.replace(
    '      const r = await api.optimizeWorkflow(mode, optGoals, optNote.trim());',
    '      const r = await api.optimizeWorkflow(mode, optGoals, optNote.trim(), optWithSkills);'
  );

  // 3b) 把勾选框从结果区移到生成区（方向 chips 之后、补充说明之前）——按行操作
  const lines = w.split('\n');
  const oldStart = lines.findIndex((l) => l.includes('{!!(optResult && optResult.suggestedSkills && optResult.suggestedSkills.length) && ('));
  if (oldStart >= 0) {
    let oldEnd = -1;
    for (let i = oldStart; i < lines.length; i += 1) {
      if (lines[i].trim() === ')}') { oldEnd = i; break; }
    }
    if (oldEnd < 0) { console.log('checkbox block end not found'); process.exit(1); }
    lines.splice(oldStart, oldEnd - oldStart + 1);
    w = lines.join('\n');
  }

  const anchor = '            <AutoGrowTextField\n              label={t(\'wf_opt_note\')}';
  if (!w.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
  const box = [
    '            <FormControlLabel',
    '              control={<Checkbox size="small" checked={optWithSkills} onChange={(e) => setOptWithSkills(e.target.checked)} />}',
    "              label={<Typography sx={{ fontSize: 13.5 }}>{t('wf_opt_with_skills')}</Typography>}",
    '            />',
    anchor,
  ].join('\n');
  w = w.replace(anchor, box);
  fs.writeFileSync(wp, w);
  console.log('WorkflowEditor patched');
} else {
  console.log('WorkflowEditor: checkbox not found, skip');
}
