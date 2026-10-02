/** 一次性补丁：继续迭代 —— 内容层注入「原项目现状」到生成/修复节点上下文 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/build-orchestrator.cjs';
let s = fs.readFileSync(p, 'utf8');

const INJECT = [
  '  // 继续迭代（内容层）：交付格式已由 meta.output 继承（工程层）；这里把「原项目现状」注入生成上下文，',
  '  // 让模型知道原项目长什么样、本轮只改用户指定的部分，其余保持与原项目一致。',
  "  const iterateNote = mode === ITERATE_MODE ? String((task.answerJson && task.answerJson.meta && task.answerJson.meta.iterateNote) || '').trim() : '';",
  '  const iterateCtx = iterateNote',
  '    ? [',
  "      '',",
  "      '## 原项目现状（本轮交付格式与原项目一致；只修改用户本轮指定的部分，其余保持与原项目相同）',",
  '      iterateNote,',
  "    ].join('\\n')",
  "    : '';",
  '',
].join('\n');

const anchor1 = '  // 节点级提示词覆盖 + skill 挂载（生成节点 / 修复节点分别取）';
if (s.includes('const iterateCtx')) { console.log('already patched'); process.exit(0); }
if (!s.includes(anchor1)) { console.log('ANCHOR1 MISSING'); process.exit(1); }
s = s.replace(anchor1, INJECT + anchor1);

const anchor2 = '    knowledgeTexts: { generate: genX.knowledgeText, fix: fixX.knowledgeText }, // B13：知识库注入（在 Skill 之后）';
if (!s.includes(anchor2)) { console.log('ANCHOR2 MISSING'); process.exit(1); }
s = s.replace(anchor2, '    knowledgeTexts: { generate: genX.knowledgeText + iterateCtx, fix: fixX.knowledgeText + iterateCtx }, // B13：知识库注入 + 继续迭代的原项目现状');

fs.writeFileSync(p, s);
console.log('patched ok');
