/**
 * T27.12 节点级开关（细粒度微调）
 * · 后端：disabledNodes 白名单（NODE_TOGGLES = chat/confirm/probe），默认空 = 全开，老存档零迁移
 * · 前端：节点卡片加开关，关闭时整卡变暗（不移除），随时可重开；核心环节（prd/generate/package）不给开关、显示锁图标
 * · 形态联动：切换「工作形态」时按预设重置这些开关
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

/* ---------------- A) 后端：disabledNodes ---------------- */
{
  const p = R('server/build-orchestrator.cjs');
  let s = fs.readFileSync(p, 'utf8');

  const A = "const DEFAULT_FLOW = 'full';";
  must(s.includes(A), 'DEFAULT_FLOW 锚点缺失');
  s = s.replace(A, A + [
    '',
    '// 可关闭的环节（v4 · 2026-10-05）：节点级细粒度开关，存 disabledNodes 数组（默认空 = 全开）。',
    "// 仅限「可选环节」——关掉不会让流程断裂：",
    '//   chat    需求对话（关掉 = 不做澄清，直接拿用户提供的输入开工）',
    '//   confirm 用户确认（关掉 = 跳过人工确认，生成完直接交付）',
    '//   probe   试跑探测（关掉 = 不做质量探测）',
    '// 核心环节不开放关闭：prd 需求生成 / generate 需求锁定 / package 打包交付（关掉流程就产不出东西）；',
    '// fix 自动修复由 maxFixAttempts 控制（0 = 不修复），故不在此列，避免双开关冲突。',
    "const NODE_TOGGLES = ['chat', 'confirm', 'probe'];",
  ].join('\n'));

  const B = '    // 工作形态（v4）：截断位；默认 full = 现有全流程行为\n    flow: DEFAULT_FLOW,';
  must(s.includes(B), 'flow 默认值锚点缺失');
  s = s.replace(B, B + '\n    // 节点级开关（v4）：被关闭的环节（默认空 = 全部开启）\n    disabledNodes: [],');

  const C = "  const fl = String(input.flow || '');\n  if (WORKFLOW_FLOWS.includes(fl)) cfg.flow = fl;";
  must(s.includes(C), 'flow 白名单锚点缺失');
  s = s.replace(C, C + '\n  // 节点级开关（v4）：只收可关闭白名单内的 key，去重；非法项忽略（不会把核心环节关掉）\n  if (Array.isArray(input.disabledNodes)) {\n    cfg.disabledNodes = [...new Set(input.disabledNodes.filter((k) => NODE_TOGGLES.includes(k)))];\n  }');

  const D = 'WORKFLOW_FLOWS, DEFAULT_FLOW, flowOf,';
  must(s.includes(D), '导出锚点缺失');
  s = s.replace(D, 'WORKFLOW_FLOWS, DEFAULT_FLOW, flowOf, NODE_TOGGLES,');

  fs.writeFileSync(p, s);
  console.log('✓ build-orchestrator.cjs：disabledNodes 白名单 + 默认值 + 导出');
}

/* ---------------- B) 前端 WorkflowEditor ---------------- */
{
  const p = R('console/src/pages/WorkflowEditor.jsx');
  let s = fs.readFileSync(p, 'utf8');

  // B1 MUI import
  const i1 = '  FormControlLabel, Checkbox, Radio, Divider, Alert, Chip, Slider,';
  must(s.includes(i1), 'MUI import 锚点缺失');
  s = s.replace(i1, '  FormControlLabel, Checkbox, Radio, Divider, Alert, Chip, Slider, Switch,');

  // B2 icon import
  const i2 = "import CloseIcon from '@mui/icons-material/Close';";
  must(s.includes(i2), 'icon import 锚点缺失');
  s = s.replace(i2, i2 + "\nimport LockOutlinedIcon from '@mui/icons-material/LockOutlined';");

  // B3 常量（放在 LLM_NODE_KEYS 之后）
  const c1 = "const LLM_NODE_KEYS = NODES.filter((n) => n.kind === 'llm').map((n) => n.key);";
  must(s.includes(c1), 'LLM_NODE_KEYS 锚点缺失');
  s = s.replace(c1, c1 + [
    '',
    '// 节点级开关（v4）：可关闭的「可选环节」——关掉不会让流程断裂；核心环节（需求生成/需求锁定/打包交付）不提供开关',
    "const CLOSABLE_NODES = ['chat', 'confirm', 'probe'];",
    '// 工作形态 → 节点开关预设（选形态时同步重置下方开关，之后可手动微调）',
    'const FLOW_PRESET = {',
    '  full: [],',
    "  result: ['chat', 'confirm'],          // 单次任务型：不澄清、不验收，保留质量探测",
    "  answer: ['chat', 'confirm', 'probe'], // 问答型：只留 输入 → 加工",
    '};',
  ].join('\n'));

  // B4 toggleNode（放在 patchAudience 之后）
  const f1 = "  const patchAudience = (p) => commit({ ...config, audience: { ...config.audience, ...p } }, true);";
  must(s.includes(f1), 'patchAudience 锚点缺失');
  s = s.replace(f1, f1 + [
    '',
    '  /** 节点级开关（v4）：切换某个可选环节的启用状态（关闭后该环节不参与流程，卡片变暗但保留显示） */',
    '  const toggleNode = (key) => {',
    '    const cur = config.disabledNodes || [];',
    '    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];',
    '    commit({ ...config, disabledNodes: next });',
    '  };',
  ].join('\n'));

  // B5 节点卡片：加 off 状态 + 开关 + 变暗
  const oldCard = [
    '                    <Paper elevation={0} onClick={() => setOpenNode(n.key)} data-jai-node={n.key}',
    '                      sx={{',
    "                        p: 1.25, borderRadius: '14px', cursor: 'pointer', position: 'relative',",
    "                        bgcolor: active ? tone.bg : 'background.paper',",
    "                        border: '1.5px solid', borderColor: active ? 'primary.main' : 'divider',",
    '                        boxShadow: active ? 2 : 0,',
    "                        transition: 'border-color .15s, box-shadow .15s',",
    "                        '&:hover': { boxShadow: 2 },",
    '                      }}>',
    '                      <Stack direction="row" spacing={0.75} alignItems="center">',
    '                        <Box sx={{',
    "                          width: 24, height: 24, borderRadius: '8px', flexShrink: 0,",
    "                          display: 'flex', alignItems: 'center', justifyContent: 'center',",
    '                          bgcolor: tone.bg, color: tone.text,',
    '                        }}>',
    '                          {nodeIcon(n)}',
    '                        </Box>',
    '                        <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{t(n.labelKey)}</Typography>',
    "                        {!!hasCfg && <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />}",
    '                      </Stack>',
    '                      <Typography sx={{ fontSize: 11.5, color: \'text.secondary\', mt: 0.6, lineHeight: 1.5 }}>',
    '                        {t(n.descKey)}',
    '                      </Typography>',
    '                      <Typography sx={{ fontSize: 10.5, color: tone.text, mt: 0.5, fontWeight: 600 }}>{kindLabel}</Typography>',
    '                    </Paper>',
  ].join('\n');
  must(s.includes(oldCard), '节点卡片锚点缺失');

  const newCard = [
    '                    <Paper elevation={0} onClick={() => setOpenNode(n.key)} data-jai-node={n.key}',
    '                      sx={{',
    "                        p: 1.25, borderRadius: '14px', cursor: 'pointer', position: 'relative',",
    "                        bgcolor: active ? tone.bg : 'background.paper',",
    "                        border: '1.5px solid', borderColor: active ? 'primary.main' : 'divider',",
    '                        boxShadow: active ? 2 : 0,',
    "                        transition: 'border-color .15s, box-shadow .15s',",
    "                        '&:hover': { boxShadow: 2 },",
    '                      }}>',
    '                      <Stack direction="row" spacing={0.75} alignItems="center">',
    '                        {/* 关闭的环节整体变暗（保留占位与可读性，不从界面移除） */}',
    '                        <Box sx={{',
    "                          display: 'flex', alignItems: 'center', gap: 0.75, flex: 1, minWidth: 0,",
    "                          opacity: off ? 0.45 : 1, transition: 'opacity .15s',",
    '                        }}>',
    '                          <Box sx={{',
    "                            width: 24, height: 24, borderRadius: '8px', flexShrink: 0,",
    "                            display: 'flex', alignItems: 'center', justifyContent: 'center',",
    '                            bgcolor: tone.bg, color: tone.text,',
    '                          }}>',
    '                            {nodeIcon(n)}',
    '                          </Box>',
    '                          <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{t(n.labelKey)}</Typography>',
    "                          {!!hasCfg && !off && <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />}",
    '                        </Box>',
    '                        {CLOSABLE_NODES.includes(n.key) ? (',
    '                          <Tooltip title={off ? t(\'wf_node_toggle_off\') : t(\'wf_node_toggle_on\')}>',
    '                            <Switch size="small" checked={!off} onClick={(e) => e.stopPropagation()}',
    '                              onChange={() => toggleNode(n.key)} />',
    '                          </Tooltip>',
    '                        ) : (',
    '                          <Tooltip title={t(\'wf_node_core_hint\')}>',
    "                            <Box sx={{ display: 'flex', alignItems: 'center', pr: 0.25 }}>",
    "                              <LockOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />",
    '                            </Box>',
    '                          </Tooltip>',
    '                        )}',
    '                      </Stack>',
    "                      <Box sx={{ opacity: off ? 0.45 : 1, transition: 'opacity .15s' }}>",
    "                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.6, lineHeight: 1.5 }}>",
    '                          {t(n.descKey)}',
    '                        </Typography>',
    '                        <Typography sx={{ fontSize: 10.5, color: tone.text, mt: 0.5, fontWeight: 600 }}>{kindLabel}</Typography>',
    '                      </Box>',
    '                    </Paper>',
  ].join('\n');
  s = s.replace(oldCard, newCard);

  // B6 map 里补 off 变量
  const v1 = '                const kindLabel = n.kind === \'llm\' ? t(\'wf_kind_llm\') : (n.kind === \'human\' ? t(\'wf_kind_human\') : t(\'wf_kind_fixed\'));';
  must(s.includes(v1), 'kindLabel 锚点缺失');
  s = s.replace(v1, v1 + '\n                const off = (config.disabledNodes || []).includes(n.key); // v4 节点级开关：该环节是否被关闭');

  // B7 画布顶部提示补一句开关说明
  const h1 = '            {t(\'wf_graph_hint\')}';
  must(s.includes(h1), 'wf_graph_hint 锚点缺失');
  s = s.replace(h1, '            {t(\'wf_graph_hint\')}\n            <Box component="span" sx={{ display: \'block\', mt: 0.25 }}>{t(\'wf_toggle_hint\')}</Box>');

  // B8 形态切换联动节点开关
  const p1 = '                    <Box key={k} onClick={() => commit({ ...config, flow: k })}';
  must(s.includes(p1), '形态卡片锚点缺失');
  s = s.replace(p1, '                    <Box key={k} onClick={() => commit({ ...config, flow: k, disabledNodes: [...(FLOW_PRESET[k] || [])] })}');

  fs.writeFileSync(p, s);
  console.log('✓ WorkflowEditor.jsx：节点开关 + 变暗 + 形态联动');
}

/* ---------------- C) i18n 五语 ---------------- */
{
  const MAP = {
    zh: [
      "  wf_toggle_hint: '带开关的环节可单独关停：关闭后不参与流程，卡片变暗但保留显示，随时可重新开启。',",
      "  wf_node_toggle_on: '关闭这个环节（关闭后不参与流程）',",
      "  wf_node_toggle_off: '开启这个环节',",
      "  wf_node_core_hint: '核心环节（流程必需），不可关闭',",
    ],
    en: [
      "  wf_toggle_hint: 'Stages with a switch can be turned off individually: excluded from the flow, the card dims but stays visible and can be re-enabled anytime.',",
      "  wf_node_toggle_on: 'Turn off this stage (excluded from the flow)',",
      "  wf_node_toggle_off: 'Turn on this stage',",
      "  wf_node_core_hint: 'Core stage (required by the flow) — cannot be turned off',",
    ],
    th: [
      "  wf_toggle_hint: 'ขั้นตอนที่มีสวิตช์สามารถปิดได้ทีละขั้น: จะไม่เข้าร่วมกระบวนการ การ์ดจะจางลงแต่ยังแสดงอยู่ เปิดใหม่ได้ตลอด',",
      "  wf_node_toggle_on: 'ปิดขั้นตอนนี้ (จะไม่เข้าร่วมกระบวนการ)',",
      "  wf_node_toggle_off: 'เปิดขั้นตอนนี้',",
      "  wf_node_core_hint: 'ขั้นตอนหลัก (จำเป็นต่อกระบวนการ) ปิดไม่ได้',",
    ],
    ms: [
      "  wf_toggle_hint: 'Peringkat dengan suis boleh dimatikan satu per satu: tidak disertakan dalam aliran, kad menjadi malap tetapi kekal kelihatan dan boleh dihidupkan semula bila-bila masa.',",
      "  wf_node_toggle_on: 'Matikan peringkat ini (tidak disertakan dalam aliran)',",
      "  wf_node_toggle_off: 'Hidupkan peringkat ini',",
      "  wf_node_core_hint: 'Peringkat teras (diperlukan aliran) — tidak boleh dimatikan',",
    ],
    fr: [
      "  wf_toggle_hint: \"Les étapes dotées d'un interrupteur peuvent être désactivées individuellement : exclues du flux, la carte s'atténue mais reste visible et réactivable à tout moment.\",",
      "  wf_node_toggle_on: 'Désactiver cette étape (exclue du flux)',",
      "  wf_node_toggle_off: 'Activer cette étape',",
      "  wf_node_core_hint: 'Étape essentielle (requise par le flux) — non désactivable',",
    ],
  };
  for (const [lang, add] of Object.entries(MAP)) {
    const rel = 'console/src/i18n/' + lang + '.js';
    const p = R(rel);
    let s = fs.readFileSync(p, 'utf8');
    const arr = s.split('\n');
    const i = arr.findIndex((l) => l.trim().startsWith('wf_flow_hint:'));
    must(i > 0, rel + ' 未找到 wf_flow_hint 锚点');
    arr.splice(i + 1, 0, ...add);
    fs.writeFileSync(p, arr.join('\n'));
    console.log('✓ i18n ' + lang + '：4 个节点开关 key 已加');
  }
}

console.log('\nT27.12 补丁应用完成');
