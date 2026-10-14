/**
 * T27.9 · AI 自动判定工作形态
 * 1) server/admin-api.cjs
 *    - buildDraftPrompt 追加「工作形态」段（flow + disabledNodes）
 *    - draftWorkflow 归一化输入与返回值带上 flow / disabledNodes
 *    - createMode 接受 flow / disabledNodes
 * 2) console/src/constants.js：抽出 FLOW_PRESET + WORKFLOW_FLOWS（WorkflowEditor / WorkflowsPage 共用）
 * 3) console/src/pages/WorkflowEditor.jsx：删本地 FLOW_PRESET，改 import
 * 4) console/src/pages/WorkflowsPage.jsx：新建弹窗展示 AI 建议形态 + 可人工覆盖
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
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 50))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- 1) 后端：buildDraftPrompt 追加形态段 ----------
const FLOW_SECTION = [
  '    \'## 工作形态（flow，三选一 —— 决定用户端走哪套界面）\',',
  '    \'- full：项目型 —— 做一个东西并交付、可继续迭代（长期产物）。输入多以对话澄清需求，如建站 / 做方案交付。\',',
  '    \'- result：单次任务型 —— 按规范加工输入、出一份结果，不验收不沉淀、可换输入反复跑，如「把一批订单表汇总成标准表」。\',',
  '    \'- answer：问答型 —— 直接提问、依据知识库作答，持续高频，如「基于知识库的客服问答」。\',',
  '    \'另外给出 disabledNodes（要关闭的环节，可选值仅 chat/prd/confirm/probe/package；不关就给空数组）：\',',
  '    \'- 单次任务型常用 ["chat","prd","confirm"]（不问需求、不验收，保留探测与打包）\',',
  '    \'- 问答型常用 ["chat","prd","confirm","probe","package"]（只留 输入 → 加工，每次问答即一次运行）\',',
].join('\n');

const FLOW_JSON = [
  '    \' \"flow\":\"full|result|answer\",\',',
  '    \' \"disabledNodes\":[],\',',
].join('\n');

patch('server/admin-api.cjs', [
  [
    "    '- fix：怎么改（只改失败的，不回退已通过的）',\n    skillSection,",
    "    '- fix：怎么改（只改失败的，不回退已通过的）',\n" + FLOW_SECTION + '\n    skillSection,',
    'buildDraftPrompt 形态段',
  ],
  [
    '    \' \"outputs\":[\"xlsx\"],\',',
    '    \' \"outputs\":[\"xlsx\"],\',\n' + FLOW_JSON,
    'buildDraftPrompt JSON 输出',
  ],
  // draftWorkflow：归一化输入带 flow / disabledNodes
  [
    '    input: o.input,\n    outputs: o.outputs,\n    nodePrompts: o.nodePrompts,\n    meta: {',
    '    input: o.input,\n    outputs: o.outputs,\n    nodePrompts: o.nodePrompts,\n    flow: o.flow,\n    disabledNodes: o.disabledNodes,\n    meta: {',
    'draftWorkflow 归一化输入',
  ],
  // draftWorkflow：返回值带 flow / disabledNodes
  [
    '      input: cfg.input,\n      outputs: cfg.outputs,\n      nodePrompts: cfg.nodePrompts,\n      suggestedSkills,',
    '      input: cfg.input,\n      outputs: cfg.outputs,\n      nodePrompts: cfg.nodePrompts,\n      flow: cfg.flow,\n      disabledNodes: cfg.disabledNodes,\n      suggestedSkills,',
    'draftWorkflow 返回值',
  ],
  // createMode：接受 flow / disabledNodes
  [
    '    input: b.input,\n    outputs: b.outputs,\n    nodePrompts: b.nodePrompts,\n    // 可见范围',
    '    input: b.input,\n    outputs: b.outputs,\n    nodePrompts: b.nodePrompts,\n    flow: b.flow,\n    disabledNodes: b.disabledNodes,\n    // 可见范围',
    'createMode 接受形态',
  ],
]);
done('server/admin-api.cjs：draftPrompt 形态段 + draft 返回 + createMode');

// ---------- 2) constants.js：抽出 FLOW 常量 ----------
patch('console/src/constants.js', [
  [
    "export const WORKFLOW_FLOW_COLOR = { full: 'default', result: 'info', answer: 'secondary' };\nexport const workflowFlowColor = (f) => WORKFLOW_FLOW_COLOR[f] || 'default';",
    [
      "export const WORKFLOW_FLOW_COLOR = { full: 'default', result: 'info', answer: 'secondary' };",
      'export const workflowFlowColor = (f) => WORKFLOW_FLOW_COLOR[f] || \'default\';',
      '',
      '// 工作形态（v4）：截断位枚举 + 形态 → 节点开关预设（选中形态时同步重置 disabledNodes，之后可手动微调）',
      "export const WORKFLOW_FLOWS = ['full', 'result', 'answer'];",
      'export const FLOW_PRESET = {',
      '  full: [],',
      "  result: ['chat', 'prd', 'confirm'],                        // 单次任务型：不问需求、不验收；保留探测与打包",
      "  answer: ['chat', 'prd', 'confirm', 'probe', 'package'],    // 问答型：只留 输入 → 加工（每次问答即一次运行）",
      '};',
      'export const flowLabelKey = (k) => `wf_flow_${k}`;',
      'export const flowDescKey = (k) => `wf_flow_${k}_desc`;',
    ].join('\n'),
    'constants.js FLOW_PRESET',
  ],
]);
done('console/src/constants.js：FLOW_PRESET / WORKFLOW_FLOWS');

// ---------- 3) WorkflowEditor：改用共用常量 ----------
patch('console/src/pages/WorkflowEditor.jsx', [
  [
    "// 工作形态 → 节点开关预设（选形态时同步重置下方开关，之后可手动微调）\nconst FLOW_PRESET = {\n  full: [],\n  result: ['chat', 'prd', 'confirm'],                            // 单次任务型：不问需求、不验收；保留探测与打包\n  answer: ['chat', 'prd', 'confirm', 'probe', 'package'],        // 问答型：只留 输入 → 加工（每次问答即一次运行）\n};\n",
    '',
    'WorkflowEditor 删本地 FLOW_PRESET',
  ],
]);
done('console/src/pages/WorkflowEditor.jsx：删本地重复定义');

// 补 WorkflowEditor 的 import（复用已有 constants import 行）
{
  const f = p('console/src/pages/WorkflowEditor.jsx');
  let s = fs.readFileSync(f, 'utf8');
  const impOld = "import { workflowStatusColor } from '../constants';";
  if (!s.includes(impOld)) { console.log('  ✗ WorkflowEditor constants import 行未找到'); process.exit(1); }
  s = s.replace(impOld, "import { workflowStatusColor, FLOW_PRESET } from '../constants';");
  fs.writeFileSync(f, s);
}
done('console/src/pages/WorkflowEditor.jsx：import FLOW_PRESET');

// ---------- 4) WorkflowsPage：AI 建议形态 + 人工覆盖 ----------
patch('console/src/pages/WorkflowsPage.jsx', [
  // import 补 Box + FLOW 常量
  [
    "import {\n  Typography, Table, TableHead, TableBody, TableRow, TableCell,\n  Button, Stack, Chip, Alert, Tooltip, IconButton,\n  Dialog, DialogTitle, DialogContent, DialogActions, TextField, CircularProgress,\n  Checkbox, FormControlLabel,\n} from '@mui/material';",
    "import {\n  Typography, Table, TableHead, TableBody, TableRow, TableCell,\n  Button, Stack, Chip, Alert, Tooltip, IconButton,\n  Dialog, DialogTitle, DialogContent, DialogActions, TextField, CircularProgress,\n  Checkbox, FormControlLabel, Box,\n} from '@mui/material';",
    'WorkflowsPage import Box',
  ],
  // import 补 FLOW_PRESET / WORKFLOW_FLOWS
  [
    "import { workflowStatusColor, workflowFlowColor } from '../constants';",
    "import { workflowStatusColor, workflowFlowColor, FLOW_PRESET, WORKFLOW_FLOWS } from '../constants';",
    'WorkflowsPage import',
  ],
  // state：草稿形态 + 是否被人工改过
  [
    "  const [autoSkills, setAutoSkills] = useState(true);  // 自动创建所需 skill（AI 识别 + 同名复用 + 挂载节点）",
    [
      '  const [autoSkills, setAutoSkills] = useState(true);  // 自动创建所需 skill（AI 识别 + 同名复用 + 挂载节点）',
      "  const [draftFlow, setDraftFlow] = useState('full');   // 新建工作流的形态（AI 建议 → 人工可覆盖）",
      '  const [flowEdited, setFlowEdited] = useState(false);  // 人工是否手动改过形态（改过则用形态预设覆盖 AI 的 disabledNodes）',
    ].join('\n'),
    'WorkflowsPage state',
  ],
  // doDraft：记录 AI 建议形态
  [
    "      setDraft({ key: r.draft.key, name: r.draft.name, desc: r.draft.desc });\n      setPendingDraft(r.draft);",
    "      setDraft({ key: r.draft.key, name: r.draft.name, desc: r.draft.desc });\n      setPendingDraft(r.draft);\n      setDraftFlow(r.draft.flow || 'full'); // AI 建议的形态（下方可人工覆盖）\n      setFlowEdited(false);",
    'doDraft 记录形态',
  ],
  // doDraft 提示追加形态
  [
    "          + (autoSkills && n ? t('wf_ai_skills_found', { n }) : ''),",
    "          + `（建议形态：${t('wf_flow_' + (r.draft.flow || 'full'))}）`\n          + (autoSkills && n ? t('wf_ai_skills_found', { n }) : ''),",
    'doDraft 提示形态',
  ],
  // doCreate：带上 flow / disabledNodes
  [
    "          input: pendingDraft.input,\n          outputs: pendingDraft.outputs,\n          nodePrompts: pendingDraft.nodePrompts,",
    "          input: pendingDraft.input,\n          outputs: pendingDraft.outputs,\n          nodePrompts: pendingDraft.nodePrompts,\n          flow: draftFlow,\n          // 形态：人工改过 → 用形态预设；没改 → 尊重 AI 给的节点开关（AI 未给则按形态预设兜底）\n          disabledNodes: flowEdited\n            ? (FLOW_PRESET[draftFlow] || [])\n            : (pendingDraft.disabledNodes && pendingDraft.disabledNodes.length\n              ? pendingDraft.disabledNodes\n              : (FLOW_PRESET[draftFlow] || [])),",
    'doCreate 带形态',
  ],
  // 关闭弹窗时重置
  [
    "      setDraft(EMPTY_DRAFT);\n      setScene('');\n      setPendingDraft(null);\n      setDraftMsg(null);",
    "      setDraft(EMPTY_DRAFT);\n      setScene('');\n      setPendingDraft(null);\n      setDraftMsg(null);\n      setDraftFlow('full');\n      setFlowEdited(false);",
    'doCreate 重置形态',
  ],
]);
done('console/src/pages/WorkflowsPage.jsx：doDraft / doCreate 逻辑');

// 弹窗 UI：形态选择器（草稿生成前也可手选）
patch('console/src/pages/WorkflowsPage.jsx', [
  [
    "                {/* 模式标识由系统自动生成（wf-xxx），不再让用户填 —— 避免为命名格式纠结 */}",
    [
      '                {/* 工作形态（v4）：AI 会按场景给建议，这里可人工覆盖 */}',
      '                <Box>',
      '                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>',
      '                    <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{t(\'wf_flow\')}</Typography>',
      '                    {pendingDraft && !flowEdited && (',
      '                      <Chip size="small" variant="outlined" color="info" label={t(\'wf_ai_flow_suggested\')} />',
      '                    )}',
      '                  </Stack>',
      '                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>',
      '                    {WORKFLOW_FLOWS.map((k) => {',
      '                      const on = draftFlow === k;',
      '                      return (',
      '                        <Chip key={k} size="small" clickable',
      '                          label={t(\'wf_flow_\' + k)}',
      '                          color={on ? workflowFlowColor(k) : \'default\'}',
      '                          variant={on ? \'filled\' : \'outlined\'}',
      '                          onClick={() => { setDraftFlow(k); setFlowEdited(true); }} />',
      '                      );',
      '                    })}',
      '                  </Stack>',
      '                  <Typography variant="caption" color="text.secondary" sx={{ display: \'block\', mt: 0.5 }}>',
      "                    {t('wf_flow_' + draftFlow + '_desc')}",
      '                  </Typography>',
      '                </Box>',
      '                {/* 模式标识由系统自动生成（wf-xxx），不再让用户填 —— 避免为命名格式纠结 */}',
    ].join('\n'),
    '新建弹窗形态选择器',
  ],
]);
done('console/src/pages/WorkflowsPage.jsx：形态选择器 UI');

// 新建按钮打开弹窗时重置形态
{
  const f = p('console/src/pages/WorkflowsPage.jsx');
  let s = fs.readFileSync(f, 'utf8');
  const oldStr = 'onClick={() => { setDraft(EMPTY_DRAFT); setCreateMsg(null); setCreateOpen(true); }}';
  if (s.includes(oldStr)) {
    s = s.replace(oldStr, "onClick={() => { setDraft(EMPTY_DRAFT); setDraftFlow('full'); setFlowEdited(false); setPendingDraft(null); setScene(''); setDraftMsg(null); setCreateMsg(null); setCreateOpen(true); }}");
    fs.writeFileSync(f, s);
    done('新建按钮重置形态');
  } else {
    console.log('  · 新建按钮锚点未找到（跳过，可能写法不同）');
  }
}

console.log('\n全部补丁应用完成');
