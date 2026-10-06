/**
 * 修正 T27.12：可关闭范围划错了
 *
 * 原设计把 prd / generate / package 都锁成"核心环节不可关"—— 那是**站在项目型的角度**定的。
 * 但单次任务型（不问需求、可直出结果）和问答型（不打包、不沉淀）本来就不需要 prd 和 package。
 * **真正必需的只有 generate（加工）**：关掉它才真的产不出东西。
 *
 * 修正：
 *   1) NODE_TOGGLES 扩到 ['chat','prd','confirm','probe','package']（仅 generate 锁死）
 *   2) FLOW_PRESET 同步：result 关 chat/prd/confirm；answer 再关 probe/package
 *   3) 文案去歧义：wf_node_chat_desc 标明「立项阶段」；wf_toggle_hint 说明"这里管流程、界面由形态决定"
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

/* A) 后端白名单 */
{
  const p = R('server/build-orchestrator.cjs');
  let s = fs.readFileSync(p, 'utf8');

  const oldBlock = [
    "// 可关闭的环节（v4 · 2026-10-05）：节点级细粒度开关，存 disabledNodes 数组（默认空 = 全开）。",
    "// 仅限「可选环节」——关掉不会让流程断裂：",
    "//   chat    需求对话（关掉 = 不做澄清，直接拿用户提供的输入开工）",
    "//   confirm 用户确认（关掉 = 跳过人工确认，生成完直接交付）",
    "//   probe   试跑探测（关掉 = 不做质量探测）",
    "// 核心环节不开放关闭：prd 需求生成 / generate 需求锁定 / package 打包交付（关掉流程就产不出东西）；",
    "// fix 自动修复由 maxFixAttempts 控制（0 = 不修复），故不在此列，避免双开关冲突。",
    "const NODE_TOGGLES = ['chat', 'confirm', 'probe'];",
  ].join('\n');
  must(s.includes(oldBlock), 'NODE_TOGGLES 锚点缺失');

  const newBlock = [
    "// 可关闭的环节（v4 · 2026-10-05）：节点级细粒度开关，存 disabledNodes 数组（默认空 = 全开）。",
    "// 判准是「关掉它，这条流程还产得出东西吗」——只有 generate 过不了这一关：",
    "//   chat     立项澄清（关掉 = 不做需求问答，直接拿用户提供的输入开工 → 单次任务型 / 问答型）",
    "//   prd      需求生成（关掉 = 不产出结构化需求书，加工直接吃原始输入）",
    "//   confirm  用户确认（关掉 = 跳过人工确认，生成完直接交付）",
    "//   probe    试跑探测（关掉 = 不做质量探测 → 问答型这种非交付型不需要）",
    "//   package  打包交付（关掉 = 不归档 zip，结果直接给用户 → 问答型 / 直出结果的场景）",
    "// generate 需求锁定（加工）**唯一必需**，关掉就产不出东西，因此不开放关闭；",
    "// fix 自动修复由 maxFixAttempts 控制（0 = 不修复），故不在此列，避免双开关冲突。",
    "const NODE_TOGGLES = ['chat', 'prd', 'confirm', 'probe', 'package'];",
  ].join('\n');
  s = s.replace(oldBlock, newBlock);
  fs.writeFileSync(p, s);
  console.log('✓ build-orchestrator.cjs：可关闭范围扩到 5 个（仅 generate 锁死）');
}

/* B) 前端可关闭集 + 形态预设 */
{
  const p = R('console/src/pages/WorkflowEditor.jsx');
  let s = fs.readFileSync(p, 'utf8');

  const oldC = [
    "// 节点级开关（v4）：可关闭的「可选环节」——关掉不会让流程断裂；核心环节（需求生成/需求锁定/打包交付）不提供开关",
    "const CLOSABLE_NODES = ['chat', 'confirm', 'probe'];",
    '// 工作形态 → 节点开关预设（选形态时同步重置下方开关，之后可手动微调）',
    'const FLOW_PRESET = {',
    '  full: [],',
    "  result: ['chat', 'confirm'],          // 单次任务型：不澄清、不验收，保留质量探测",
    "  answer: ['chat', 'confirm', 'probe'], // 问答型：只留 输入 → 加工",
    '};',
  ].join('\n');
  must(s.includes(oldC), 'CLOSABLE_NODES 锚点缺失');

  const newC = [
    '// 节点级开关（v4）：可关闭的「可选环节」——判准是「关掉它流程还产得出东西吗」；',
    '// 只有 generate（需求锁定 / 加工）是必需环节，不给开关（显示锁图标）',
    "const CLOSABLE_NODES = ['chat', 'prd', 'confirm', 'probe', 'package'];",
    '// 工作形态 → 节点开关预设（选形态时同步重置下方开关，之后可手动微调）',
    'const FLOW_PRESET = {',
    '  full: [],',
    "  result: ['chat', 'prd', 'confirm'],                            // 单次任务型：不问需求、不验收；保留探测与打包",
    "  answer: ['chat', 'prd', 'confirm', 'probe', 'package'],        // 问答型：只留 输入 → 加工（每次问答即一次运行）",
    '};',
  ].join('\n');
  s = s.replace(oldC, newC);
  fs.writeFileSync(p, s);
  console.log('✓ WorkflowEditor.jsx：CLOSABLE_NODES 扩到 5 个 + 预设更新');
}

/* C) 文案去歧义（五语） */
{
  const DESC = {
    zh: "  wf_node_chat_desc: '【立项阶段】AI 陪用户聊清楚要做什么，逐题收集需求信息',",
    en: "  wf_node_chat_desc: '[Kick-off] AI walks the user through what to build, collecting requirements question by question',",
    th: "  wf_node_chat_desc: '[ขั้นเริ่มโครงการ] AI คุยกับผู้ใช้เพื่อทำความเข้าใจว่าจะสร้างอะไร เก็บความต้องการทีละคำถาม',",
    ms: "  wf_node_chat_desc: '[Peringkat permulaan] AI berbual dengan pengguna untuk memahami apa yang hendak dibina, mengumpul keperluan satu demi satu',",
    fr: "  wf_node_chat_desc: '[Cadrage] L'IA échange avec l'utilisateur pour clarifier ce qu'il faut construire, question par question',",
  };
  const HINT = {
    zh: "  wf_toggle_hint: '带开关的环节可单独关停：关闭后不参与流程，卡片变暗但保留显示，随时可重新开启。这里管的是「流程跑哪些环节」；用户端长什么样由「工作形态」决定。',",
    en: "  wf_toggle_hint: 'Stages with a switch can be turned off individually: excluded from the flow, the card dims but stays visible and can be re-enabled anytime. This controls which stages run; the client UI is decided by Workflow type.',",
    th: "  wf_toggle_hint: 'ขั้นตอนที่มีสวิตช์ปิดได้ทีละขั้น: จะไม่เข้าร่วมกระบวนการ การ์ดจางแต่ยังแสดงอยู่ เปิดใหม่ได้ตลอด ที่นี่ควบคุมว่าขั้นตอนใดทำงาน ส่วนหน้าจอผู้ใช้กำหนดโดยรูปแบบเวิร์กโฟลว์',",
    ms: "  wf_toggle_hint: 'Peringkat dengan suis boleh dimatikan satu per satu: tidak disertakan dalam aliran, kad malap tetapi kekal kelihatan dan boleh dihidupkan semula. Ini mengawal peringkat yang berjalan; antara muka klien ditentukan oleh Jenis aliran kerja.',",
    fr: "  wf_toggle_hint: \"Les étapes dotées d'un interrupteur peuvent être désactivées individuellement : exclues du flux, la carte s'atténue mais reste visible et réactivable. Ce réglage détermine les étapes exécutées ; l'interface client dépend du Type de flux.\",",
  };
  for (const lang of ['zh', 'en', 'th', 'ms', 'fr']) {
    const p = R('console/src/i18n/' + lang + '.js');
    let s = fs.readFileSync(p, 'utf8');
    // 精确整行替换
    s = s.replace(new RegExp('^\\s*wf_node_chat_desc:.*$', 'm'), DESC[lang]);
    s = s.replace(new RegExp('^\\s*wf_toggle_hint:.*$', 'm'), HINT[lang]);
    must(s.includes('【立项阶段】') || s.includes('[Kick-off]') || s.includes('[ขั้นเริ่มโครงการ]') || s.includes('[Peringkat permulaan]') || s.includes('[Cadrage]'), lang + ' wf_node_chat_desc 替换失败');
    fs.writeFileSync(p, s);
    console.log('✓ i18n ' + lang + '：节点文案去歧义');
  }
}

console.log('\n修正补丁应用完成');
