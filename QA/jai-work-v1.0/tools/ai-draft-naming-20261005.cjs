/**
 * AI 生成工作流优化（2026-10-05）：
 * 1) 命名纪律：name/desc 必须由 AI 重新提炼，禁止套用用户原文
 * 2) 形态判断强化：flow 必填（T27.9 已有段，强调必填）
 * 3) Skill 前缀：AI 顺带创建的 Skill 统一「AI-」开头（提示词要求 + 后端强制补前缀双保险）
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = p(rel);
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

patch('server/admin-api.cjs', [
  // 1) Skill 段：加 AI- 前缀要求
  [
    "      '- Skill 是团队可复用的知识包：**同名即复用**（如已有「广告法合规」就别另起名字）',",
    [
      "      '- **名称统一以「AI-」开头**（如 AI-客服话术与合规规范）：凡由 AI 生成工作流时顺带创建的 Skill 都带此前缀，便于识别来源',",
      "      '- Skill 是团队可复用的知识包：**同名即复用**（名称含前缀参与比对；如已有「AI-广告法合规」就别另起名字）',",
    ].join('\n'),
    'Skill 段 AI- 前缀',
  ],
  // 2) 命名纪律段（插在工作形态段之前）
  [
    "    '## 工作形态（flow，三选一 —— 决定用户端走哪套界面）',",
    [
      "    '## 命名纪律（name / desc 必须由你重新提炼，这是硬要求）',",
      "    '- name：2~12 字的功能名，突出「这个东西做什么」（如「客服问答助手」「订单表整理」）；',",
      "    '  **禁止**照抄、复述或拼接用户场景原文，禁止把整段需求描述当名称。',",
      "    '- desc：一句话说明（20~50 字），说清给谁用、做什么、产出什么；同样必须是提炼后的表述，不是原文摘抄。',",
      "    '',",
      "    '## 工作形态（flow，三选一 —— 决定用户端走哪套界面；**必填，你必须根据场景判断给出**）',",
    ].join('\n'),
    '命名纪律段',
  ],
  // 3) suggestedSkills 强制前缀（后端兜底，防 AI 忘了带）
  [
    "  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])\n    .filter((s) => s && typeof s.name === 'string' && typeof s.content === 'string')\n    .slice(0, 3)\n    .map((s) => ({\n      name: s.name.trim().slice(0, 40),",
    [
      '  const suggestedSkills = (Array.isArray(o.suggestedSkills) ? o.suggestedSkills : [])',
      "    .filter((s) => s && typeof s.name === 'string' && typeof s.content === 'string')",
      '    .slice(0, 3)',
      '    .map((s) => ({',
      "      // AI 顺带创建的 Skill 统一「AI-」前缀（提示词已要求；这里兜底强制，先补前缀再截断防止吃掉前缀）",
      "      name: (() => { const n = s.name.trim(); return (n.startsWith('AI-') ? n : 'AI-' + n).slice(0, 40); })(),",
    ].join('\n'),
    'suggestedSkills 强制前缀',
  ],
]);
done('server/admin-api.cjs：提示词纪律 + Skill 前缀双保险');
console.log('\n补丁完成');
