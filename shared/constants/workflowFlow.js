/**
 * 工作形态（flow）· 公共常量
 *
 * 三档形态（见 docs/03-功能设计/13-可配置工作流框架 §2.1）：
 *   full   项目型（完整管线）
 *   result 单次任务型
 *   answer 问答型
 *
 * 为什么抽出来：同一份「形态 → 配色」在两端各写一份，且 **full 的颜色还不一样**
 * （用户端 primary / 中台 default）—— 同一形态在两端显示成两种颜色，跨端对不上。
 *
 * 注：i18n 文案键各端前缀不同（用户端 `flow_*` / 中台 `wf_flow_*` / 终端 `content_flow_*`），
 *    属于文案契约，不在本件统一；本件只统一**枚举与配色**。
 */

/** 全部形态（顺序即展示顺序） */
export const WORKFLOW_FLOWS = ['full', 'result', 'answer'];

/** 形态 → MUI Chip color（项目型=品牌主色 / 单次任务=信息蓝 / 问答=青绿） */
export const FLOW_COLOR = {
  full: 'primary',
  result: 'info',
  answer: 'secondary',
};

/** 取形态配色（未知形态回落 default） */
export const flowColor = (f) => FLOW_COLOR[f] || 'default';
