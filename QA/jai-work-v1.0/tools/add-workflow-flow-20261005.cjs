/**
 * T27.1 + T27.3 第一波：工作形态（flow 截断位）数据模型 + 下发
 *
 * 模型：形态 ＝ 输入方式（已有 input.kind）× 截断位（新增 flow 枚举）
 *   full   全流程    ：现状，项目型（默认）
 *   result 到出结果   ：单次任务型（不做验收、不留档）
 *   answer 到回答     ：问答型（只留 输入 → 加工）
 *
 * 本波只做「配置层 + 下发」，**不动执行链路**（后端短路必须与用户端外壳同时上，否则半成品会崩）。
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

/* ---------------- 1) build-orchestrator.cjs ---------------- */
{
  const p = R('server/build-orchestrator.cjs');
  let s = fs.readFileSync(p, 'utf8');

  // 1.1 版本号（配置面新增 flow 字段；v3 起版本号与迁移基线解耦，故升级不影响老存档迁移）
  const A = 'const CONFIG_VERSION = 3; // v3：可配置工作流框架（input 输入方式 / outputs 产出物形态 / status 生命周期 / audience 可见范围）';
  must(s.includes(A), 'CONFIG_VERSION 锚点缺失');
  s = s.replace(A, 'const CONFIG_VERSION = 4; // v4：+ flow 工作形态（截断位）；v3 = input 输入方式 / outputs 产出物形态 / status 生命周期 / audience 可见范围');

  // 1.2 常量与语义说明
  const B = "const NODE_KEYS = ['chat', 'prd', 'generate', 'fix'];";
  must(s.includes(B), 'NODE_KEYS 锚点缺失');
  const FLOW_BLOCK = [
    '',
    '// ---- 工作形态（v4 · 2026-10-05）：流程「截断位」----',
    '// 骨架：输入 → [澄清] → 加工 → [校验] → [确认] → [留档]，截断位决定走到哪一步为止：',
    "//   full   全流程  ：全部走完（项目型 / 现有行为 / 默认）",
    "//   result 到出结果 ：输入 → 澄清 → 加工 → 校验，不做验收、不留档（单次任务型：上传或填表 → 出结果）",
    "//   answer 到回答   ：输入 → 加工，不做澄清/校验/验收/留档（问答型：基于知识库持续问答）",
    '// ⚠️ 刻意用「1 个枚举」而非「3 个独立布尔」：布尔有 8 种组合、多数画不出对应界面；',
    '//    枚举天然保证流程是「连续前缀」，杜绝「跳过校验却保留确认」这类无法渲染的组合。',
    "const WORKFLOW_FLOWS = ['full', 'result', 'answer'];",
    "const DEFAULT_FLOW = 'full';",
  ];
  s = s.replace(B, B + '\n' + FLOW_BLOCK.join('\n'));

  // 1.3 配置默认值
  const C = "    runtime: (input && input.runtime === 'node') ? 'node' : 'static', // T11：运行时（static 静态站 / node 带后端）";
  must(s.includes(C), 'runtime 锚点缺失');
  s = s.replace(C, C + '\n    // 工作形态（v4）：截断位；默认 full = 现有全流程行为\n    flow: DEFAULT_FLOW,');

  // 1.4 输入白名单
  const D = "  // 生命周期\n  const st = String(input.status || '');\n  if (['draft', 'active', 'disabled'].includes(st)) cfg.status = st;";
  must(s.includes(D), '生命周期锚点缺失');
  s = s.replace(D, D + '\n  // 工作形态（v4）：截断位枚举；非法值忽略（保持默认 full = 现有行为）\n  const fl = String(input.flow || \'\');\n  if (WORKFLOW_FLOWS.includes(fl)) cfg.flow = fl;');

  // 1.5 判定函数
  const E = '/**\n * 产出物形态推导（v3）：**用户选定 > 工作流配置 outputs[0] > html**';
  must(s.includes(E), 'pickArtifact 注释锚点缺失');
  s = s.replace(E, '/** 工作形态判定（v4）：mode → 截断位 key；老配置缺字段一律 full（现有行为） */\nfunction flowOf(mode) {\n  const f = String(getWorkflowConfig(mode).flow || \'\');\n  return WORKFLOW_FLOWS.includes(f) ? f : DEFAULT_FLOW;\n}\n\n' + E);

  // 1.6 导出
  const F = 'NODE_KEYS, MODE_TO_C2_TYPE,';
  must(s.includes(F), '导出锚点缺失');
  s = s.replace(F, 'NODE_KEYS, WORKFLOW_FLOWS, DEFAULT_FLOW, flowOf, MODE_TO_C2_TYPE,');

  fs.writeFileSync(p, s);
  console.log('✓ build-orchestrator.cjs：flow 字段 + flowOf + 导出（CONFIG_VERSION 3 → 4）');
}

/* ---------------- 2) admin-api.cjs：向导卡片下发 flow ---------------- */
{
  const p = R('server/admin-api.cjs');
  let s = fs.readFileSync(p, 'utf8');
  const A = '        // v3：把配置面下发给用户端 —— 向导按 input.kind 渲染输入步，按 outputs 展示「将交付」\n        input: cfg.input,\n        outputs: cfg.outputs,';
  must(s.includes(A), 'appTypesWithOverrides 锚点缺失');
  s = s.replace(A, A + '\n        // v4：工作形态（截断位）—— 用户端按它决定走哪套外壳（full 项目型 / result 单次任务型 / answer 问答型）\n        flow: build.flowOf(mode),');
  fs.writeFileSync(p, s);
  console.log('✓ admin-api.cjs：向导卡片下发 flow');
}

console.log('\n第一波补丁应用完成（仅配置层与下发，未触碰执行链路）');
