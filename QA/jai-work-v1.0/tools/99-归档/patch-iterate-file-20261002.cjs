/** 补丁 2：文件类产物（Word/Excel/PPT）路径同样注入「原项目现状」，并把注入块前移到分支之前 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/build-orchestrator.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('iterateCtx = \'\';\n  const iterateCtx2')) { console.log('already patched 2'); process.exit(0); }

// 1) 把注入块从原位置删除
const start = s.indexOf('  // 继续迭代（内容层）：交付格式已由 meta.output 继承');
const endMark = "  // 节点级提示词覆盖 + skill 挂载（生成节点 / 修复节点分别取）";
const end = s.indexOf(endMark);
if (start < 0 || end < 0 || end < start) { console.log('BLOCK NOT FOUND'); process.exit(1); }
s = s.slice(0, start) + s.slice(end);

// 2) 插到 buildStage 开头（wf/max 之后、caller 之前）
const anchor = '  const wf = task.workflow || getWorkflowConfig(mode);';
if (!s.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
const block = [
  anchor,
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
].join('\n');
s = s.replace(anchor, block);

// 3) buildFileStage 签名与 skillText 注入
s = s.replace(
  'async function buildFileStage(task, art, { caller, wf, max }) {',
  "async function buildFileStage(task, art, { caller, wf, max, iterateCtx = '' }) {"
);
s = s.replace(
  '    skillText: genX.skillText,\n',
  "    skillText: genX.skillText + (iterateCtx || ''),\n"
);
// 4) 三处调用补参
s = s.split('return buildFileStage(task, art, { caller, wf, max });').join('return buildFileStage(task, art, { caller, wf, max, iterateCtx });');

fs.writeFileSync(p, s);
console.log('patched 2 ok');
