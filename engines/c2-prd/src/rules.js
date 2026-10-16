/**
 * pickai.work · C2 PRD 引擎 · 共享规则
 * 来源：应用模板骨架 v1.0（页面 ID/表清单）+ C1 对话引擎 Prompt v0.1（§7 answer_json 结构）
 * 作用：M1 必填项预检、M6 引用一致性校验共用的"骨架 ID 全集"与"必填规则"
 */

// ---- 骨架页面 ID 全集（应用模板骨架 v1.0） ----
const PAGE_IDS = {
  tool: ['P01', 'P02', 'P03', 'P04', 'P05'],   // 操作首页/记录页/我的页/管理页/详情页
  site: ['P10', 'P11', 'P12', 'P13'],           // 首页/关于页/服务产品页/联系页
  portal: ['P20', 'P21', 'P22'],                // 首页/列表页/详情页
};
const ALL_PAGE_IDS = [...new Set(Object.values(PAGE_IDS).flat())];

// ---- 骨架表 ID 全集（类型 A/B/C + 共用核心表） ----
const TABLE_IDS = [
  'sys_config', 'site_config', 'form_submit', 'page_content',
  'content_item', 'content_category',
  'user', 'biz_record', 'stat_config',
  'admin_account', 'audit_log',
];

// ---- 骨架模块 ID 规范（features.module 引用，格式：类型.功能key） ----
// 由 C2 方案 §3 M2 定义，M6 校验 module 前缀必须落在合法类型内
// v0.2 扩展：补入 tool.form/checkin/message/search（C1 模板库 F2/F10 对应模块，M4 features 组装引用）
const MODULE_IDS = [
  'tool.reserve', 'tool.stats', 'tool.cancel', 'tool.register', 'tool.admin',
  'tool.content', 'tool.publish', 'tool.browse', 'tool.favorite', 'tool.contact',
  'tool.form', 'tool.checkin', 'tool.message', 'tool.search',
  'site.hero', 'site.about', 'site.service', 'site.contact', 'site.form', 'site.seo',
  'portal.list', 'portal.detail', 'portal.category', 'portal.search', 'portal.admin',
];

// ---- M1 必填项预检规则（缺则拒绝生成，回 C1 补问） ----
// 硬必填：缺了无法正确生成 PRD 结构
const REQUIRED_FIELDS = {
  meta: ['nickname', 'project_name', 'type', 'template_id'],
  func: ['F1', 'F2', 'F3', 'F4'],
  user: ['U1', 'U2', 'U3', 'U4', 'U5'],
  tech: ['T1', 'T2', 'T4', 'T5'],
};
// 类型追加必填：tool 必须有 F10（核心动作决定 biz_record 字段，缺了无法生成业务表）
const REQUIRED_BY_TYPE = {
  tool: ['F10'],
  site: [],
  portal: [],
};
// 软缺省字段（缺时不拦截，归一化填默认值；按类型限定，避免污染无关类型）
const DEFAULTS_BY_TYPE = {
  site: { F6: 'no', F7: 'no' },        // 表单/SEO：缺省不生成
  portal: { F8: 'frequent', F9: 'small' }, // 更新频繁（生成后台）/ 内容少（单列表）
  tool: { F11: 'no', F12: 'owner' },   // 注册：缺省无账号体系 / 记录归属：缺省仅管理页
};

// ---- 类型合法值 ----
const TYPE_VALUES = ['site', 'portal', 'tool'];

module.exports = { PAGE_IDS, ALL_PAGE_IDS, TABLE_IDS, MODULE_IDS, REQUIRED_FIELDS, REQUIRED_BY_TYPE, DEFAULTS_BY_TYPE, TYPE_VALUES };
