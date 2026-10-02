/**
 * 中台共享常量
 */

// 工作流状态 → MUI Chip color（WorkflowEditor 与 WorkflowsPage 共用，原两处逐字重复）
export const WORKFLOW_STATUS_COLOR = { active: 'success', draft: 'warning', disabled: 'default' };
export const workflowStatusColor = (s) => WORKFLOW_STATUS_COLOR[s] || 'default';
