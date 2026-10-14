/** 修复 index.cjs /qa 损坏段 + QaPage 补 taskId（问答项目化落库） */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);

// ---------- 1) index.cjs：重写 /qa 的 hist~prompt 损坏段 ----------
{
  const f = p('server/index.cjs');
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === 'const hist = (task');
  const end = lines.findIndex((l) => l.trim() === "].filter(Boolean).join('\\n');");
  if (start < 0 || end < 0 || end <= start) { console.log('✗ 区间定位失败 start=' + start + ' end=' + end); process.exit(1); }
  const replacement = [
    "      const hist = (task",
    '        ? (task.qaMessages || []).slice(-8)',
    "        : (Array.isArray(body.history) ? body.history : []).slice(-8))",
    "        .map((m) => `${m && m.role === 'user' ? '用户' : '助手'}：${String((m && m.content) || '').slice(0, 600)}`)",
    "        .filter(Boolean).join('\\n');",
    "      // 用户在「告诉我你想做什么」页填的需求背景（有值才拼）",
    "      const descBg = String(body.description || '').trim().slice(0, 1000);",
    '      const prompt = [',
    "        descBg ? `## 用户背景（提问前填写的需求，供你理解场景）\\n${descBg}\\n` : '',",
    "        hist ? `以下是本次对话的上下文（仅供你参考，不必复述）：\\n${hist}\\n` : '',",
    '        `用户提问：${q}`,',
    "        '',",
    "        '要求：只依据上面的参考资料回答，不要编造；资料里没有的内容，直接说明暂时无法确认，并提示用户可以点「转人工」联系客服。'",
    "          + '回答用中文、口语、简洁，像客服说话。',",
    "      ].filter(Boolean).join('\\n');",
  ];
  lines.splice(start, end - start + 1, ...replacement);
  fs.writeFileSync(f, lines.join('\n'));
  done('server/index.cjs：/qa 损坏段已重写（含 description 背景）');
}

// ---------- 2) QaPage：askQa 补 taskId（历史取自项目 + 逐条落库） ----------
{
  const f = p('app/src/pages/QaPage.jsx');
  let s = fs.readFileSync(f, 'utf8');
  const oldStr = "      const r = await api.askQa({ mode: wizard.type, question: q, history, description: wizard.description || '' });";
  if (!s.includes(oldStr)) { console.log('✗ QaPage 锚点缺失'); process.exit(1); }
  s = s.replace(oldStr, "      const r = await api.askQa({ taskId: wizard.taskId, mode: wizard.type, question: q, history, description: wizard.description || '' });");
  fs.writeFileSync(f, s);
  done('app QaPage：askQa 带 taskId（问答逐条落库到项目）');
}

console.log('\n修复完成');
