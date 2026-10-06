/**
 * 中台共享常量
 */

// 工作流状态 → MUI Chip color（WorkflowEditor 与 WorkflowsPage 共用，原两处逐字重复）
export const WORKFLOW_STATUS_COLOR = { active: 'success', draft: 'warning', disabled: 'default' };
export const workflowStatusColor = (s) => WORKFLOW_STATUS_COLOR[s] || 'default';
// 工作形态（v4）：项目型 / 单次任务型 / 问答型 → MUI Chip color
export const WORKFLOW_FLOW_COLOR = { full: 'default', result: 'info', answer: 'secondary' };
export const workflowFlowColor = (f) => WORKFLOW_FLOW_COLOR[f] || 'default';

// 工作形态（v4）：截断位枚举 + 形态 → 节点开关预设（选中形态时同步重置 disabledNodes，之后可手动微调）
export const WORKFLOW_FLOWS = ['full', 'result', 'answer'];
export const FLOW_PRESET = {
  full: [],
  result: ['chat', 'prd', 'confirm'],                        // 单次任务型：不问需求、不验收；保留探测与打包
  answer: ['chat', 'prd', 'confirm', 'probe', 'package'],    // 问答型：只留 输入 → 加工（每次问答即一次运行）
};
export const flowLabelKey = (k) => `wf_flow_${k}`;
export const flowDescKey = (k) => `wf_flow_${k}_desc`;
