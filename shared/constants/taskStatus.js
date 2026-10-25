/**
 * 任务状态模型 · 公共层
 *
 * 为什么抽出来：同一份「状态 → i18n key / 颜色 / 集合」在两端散落 5 处 ——
 *   用户端 MyAppsDrawer / BuildPage / ProjectPage，中台 TasksPage / StatsPage。
 *   其中 READY_FOR_REVIEW 的 key 是 st_review（不是机械推导的 st_ready_for_review），
 *   漏掉这条映射就会在列表里直接显示未翻译的 key 名（09-30 中台任务总览「状态列英文」根因）。
 *
 * 两端 i18n 均已含全部 st_* 词条（zh/en/th/ms/fr），故可安全共用。
 */

// 全量状态（顺序即生命周期顺序）
export const TASK_STATUS = [
  'ACTIVE', // 历史状态：问答型早期创建时用（现为创建即 DELIVERED），保留以兼容存量数据
  'DRAFTING', 'PRD_READY', 'BUILDING', 'TESTING', 'PACKAGING',
  'READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED',
];

// 状态 → i18n key（注意 READY_FOR_REVIEW → st_review 特例）
export const STATUS_I18N = {
  ACTIVE: 'st_active',
  DRAFTING: 'st_drafting',
  PRD_READY: 'st_prd_ready',
  BUILDING: 'st_building',
  TESTING: 'st_testing',
  PACKAGING: 'st_packaging',
  READY_FOR_REVIEW: 'st_review',
  DELIVERED: 'st_delivered',
  FAILED: 'st_failed',
  STOPPED: 'st_stopped',
};

// 状态 → MUI Chip color
// 注：BUILDING / PACKAGING 同属构建管线（RUNNING），用同一个 primary 色 —— 2026-10-08 用户要求「打包中与构建中同色」，
//     避免同一管线的两个阶段视觉上被当成不同性质（原 PACKAGING 用 warning 琥珀）
export const STATUS_COLOR = {
  ACTIVE: 'primary',
  DRAFTING: 'default',
  PRD_READY: 'info',
  BUILDING: 'primary',
  TESTING: 'info',
  PACKAGING: 'primary',
  READY_FOR_REVIEW: 'success',
  DELIVERED: 'info',   // 2026-10-08 用户指定：#0288D1 蓝 —— 与「待验收」的青（success）区分开
  FAILED: 'error',
  STOPPED: 'default',
};

// 未知状态回退：key 走 st_<小写>，颜色走 default
export const statusKey = (s) => STATUS_I18N[s] || `st_${String(s || 'unknown').toLowerCase()}`;
export const statusColor = (s) => STATUS_COLOR[s] || 'default';

// 状态是否用 filled 实心 Chip 变体（就绪 / 失败类用实心，其余描边）
export const STATUS_FILLED = new Set(['READY_FOR_REVIEW', 'DELIVERED', 'FAILED']);
export const statusFilled = (s) => STATUS_FILLED.has(String(s || ''));

// 状态集合
export const TERMINAL = new Set(['DELIVERED', 'FAILED', 'STOPPED']);   // 终态（不再变化）
export const RUNNING = new Set(['BUILDING', 'TESTING', 'PACKAGING']);  // 构建管线运行态
export const ACTIVE = new Set([                                        // 非终态（可回进度页）
  'DRAFTING', 'PRD_READY', 'BUILDING', 'TESTING', 'PACKAGING', 'READY_FOR_REVIEW',
]);
