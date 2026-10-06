/** 问答型流程修正：保留「告诉我你想做什么」页（跳过上传步），description 进入问答背景 */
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

// ---------- 1) WizardPage.pickType：answer → 保留 step3（起名+描述），只跳过上传步 ----------
patch('app/src/pages/WizardPage.jsx', [
  [
    [
      '  // 卡片点击路由：问答型 → 直接进问答（无上传、无起名，项目名自动生成、后台自动建，聊天记录照常挂项目）；',
      '  // doc → 上传步；有模板 → 模板步；无模板（chat）直接起名',
      '  const pickType = (tp) => {',
      "    if ((tp.flow || 'full') === 'answer') {",
      '      const d = new Date();',
      "      const stamp = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;",
      '      onStart({',
      '        type: tp.key,',
      '        typeName: tp.type_name,',
      '        template_id: null,',
      "        project_name: `${tp.name} · ${stamp}`, // 自动命名，无需用户起名",
      "        flow: 'answer',",
      "        description: '',",
      "        nickname: nickname.trim() || t('w_default_nick'),",
      '      });',
      '      return;',
      '    }',
      '    setType(tp);',
      '    setOutput(outputsOf(tp)[0] || null); // 默认选中第一种产出物',
      '    setStep(isMaterial(tp) ? 2 : 3);',
      '  };',
    ].join('\n'),
    [
      '  // 卡片点击路由：问答型 → 跳过上传步，保留「告诉我你想做什么」描述页 → 开始后直接进问答；',
      '  // doc → 上传步；有模板 → 模板步；无模板（chat）直接起名',
      '  const pickType = (tp) => {',
      '    setType(tp);',
      '    setOutput(outputsOf(tp)[0] || null); // 默认选中第一种产出物',
      "    setStep((tp.flow || 'full') === 'answer' ? 3 : (isMaterial(tp) ? 2 : 3));",
      '  };',
    ].join('\n'),
    'pickType 恢复描述页',
  ],
]);
done('app WizardPage：answer → 保留描述页（跳过上传）');

// ---------- 2) QaPage：askQa 带 description（用户在描述页填的需求） ----------
patch('app/src/pages/QaPage.jsx', [
  [
    '      const r = await api.askQa({ mode: wizard.type, question: q, history });',
    "      const r = await api.askQa({ mode: wizard.type, question: q, history, description: wizard.description || '' });",
    'askQa 带 description',
  ],
]);
done('app QaPage：askQa 带 description');

// ---------- 3) server /api/qa：description 拼进回答背景 ----------
patch('server/index.cjs', [
  [
    '      const prompt = [',
    "        hist ? `以下是本次对话的上下文（仅供你参考，不必复述）：\\n${hist}\\n` : '',",
    "        `用户提问：${q}`,",
    [
      '      // 用户在「告诉我你想做什么」页填的需求背景（有值才拼）',
      "      const descBg = String(body.description || '').trim().slice(0, 1000);",
      '      const prompt = [',
      "        descBg ? `## 用户背景（提问前填写的需求，供你理解场景）\\n${descBg}\\n` : '',",
      "        hist ? `以下是本次对话的上下文（仅供你参考，不必复述）：\\n${hist}\\n` : '',",
      "        `用户提问：${q}`,",
    ].join('\n'),
    'description 拼入问答背景',
  ],
]);
done('server /api/qa：description 背景');

console.log('\n补丁完成');
