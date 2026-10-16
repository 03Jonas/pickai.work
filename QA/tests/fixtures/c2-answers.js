/**
 * pickai.work · C2 PRD 引擎 · QA 共享 Fixtures
 * 来源：演练记录 #1 瑜伽馆预约 / #2 小区闲置交换 + 构造的 site/portal/tool 边界样例
 * 供 c2-m1m6.test.js、c2-m2m3.test.js、c2-m4m5.test.js 共用（避免双份数据漂移）
 */

// 瑜伽馆预约（演练记录 #1：tool 类，含支付降级、员工角色、敏感数据）
const yogaAnswer = {
  meta: { nickname: 'Jonas', project_name: '瑜伽馆预约', type: 'tool', template_id: 'store_reserve', type_name: '简单业务工具' },
  func: {
    F1: { label: 'both', raw: '给顾客和店里两边都用' },
    F2: { labels: ['reserve', 'stats', 'cancel'], raw: '预约订位、数据统计、取消预约' },
    F3: { labels: ['main', 'record', 'admin', 'course'], raw: '预约首页、我的预约、管理后台、课程介绍' },
    F4: { label: 'self_update', raw: '我提供材料，之后自己能改' },
    F10: { label: 'reserve', raw: '顾客选课+选时间段提交预约' },
    F11: { label: 'yes', raw: '要注册账号' },
    F12: { label: 'both', raw: '顾客和店里的记录都要看' },
  },
  user: {
    U1: { labels: ['customer', 'staff'], raw: '学员+员工' },
    U2: { label: 'small', raw: '几十人' },
    U3: { label: 'beginner', raw: '不太会用手机' },
    U4: { label: 'mobile', raw: '手机为主' },
    U5: { label: 'vivid', color: '粉紫', raw: '活泼明亮' },
  },
  tech: {
    T1: { label: 'self_hosted', raw: '放自己服务器' },
    T2: { labels: ['contact', 'pay', 'health'], raw: '联系方式、交易、健康信息' },
    T3: { label: 'yes', raw: '需要登录' },
    T4: { label: 'month', raw: '一个月内' },
    T5: { label: 'none', raw: '都没有' },
  },
  defaults: [{ item: '在线支付', value: '第二期增量', reason: '支付显著增加复杂度与合规要求' }],
  pending: [],
  conflicts_resolved: [],
};

// 小区闲置交换（演练记录 #2：tool 类，托管部署，无降级项）
const swapAnswer = {
  meta: { nickname: 'Jonas', project_name: '小区闲置交换', type: 'tool', template_id: 'community_swap', type_name: '简单业务工具' },
  func: {
    F1: { label: 'customer', raw: '邻居自己发布自己浏览' },
    F2: { labels: ['message', 'favorite', 'stats'], raw: '留言联系、收藏、统计' },
    F3: { labels: ['main', 'record', 'my', 'admin', 'detail'], raw: '发布页、浏览列表、我的、管理后台、详情' },
    F4: { label: 'self_update', raw: '自己维护内容' },
    F10: { label: 'form', raw: '发布闲置=表单提交' },
    F11: { label: 'yes', raw: '要注册' },
    F12: { label: 'both', raw: '两边都要看' },
  },
  user: {
    U1: { labels: ['customer'], raw: '邻居' },
    U2: { label: 'small', raw: '几十到上百户' },
    U3: { label: 'expert', raw: '年轻人，手机熟练' },
    U4: { label: 'mobile', raw: '手机为主' },
    U5: { label: 'artistic', color: '米白浅木', raw: '文艺清新' },
  },
  tech: {
    T1: { label: 'hosted', raw: 'pickai.work 托管' },
    T2: { labels: ['contact'], raw: '有手机号微信' },
    T4: { label: 'urgent', raw: '越快越好' },
    T5: { label: 'none', raw: '都没有' },
  },
  defaults: [],
  pending: [],
  conflicts_resolved: ['#1 界面简单 vs 功能少 → 用户选界面简单'],
};

// 纯官网（site 类：无表单无后台，L1 基线）
const siteAnswer = {
  meta: { nickname: 'Jonas', project_name: '某公司官网', type: 'site', template_id: 'company_site', type_name: '官网/落地页' },
  func: {
    F1: { label: 'display', raw: '给人看的' },
    F2: { labels: [], raw: '无' },
    F3: { labels: ['main', 'about', 'service', 'contact'], raw: '首页、关于、服务、联系' },
    F4: { label: 'provide_once', raw: '一次性提供材料' },
    F6: { label: 'no', raw: '不要表单' },
    F7: { label: 'no', raw: '不要SEO' },
  },
  user: {
    U1: { labels: ['public'], raw: '公众' },
    U2: { label: 'unknown', raw: '没概念' },
    U3: { label: 'normal', raw: '一般' },
    U4: { label: 'mobile', raw: '手机为主' },
    U5: { label: 'clean', color: '蓝色', raw: '简洁商务' },
  },
  tech: {
    T1: { label: 'hosted', raw: '托管' },
    T2: { labels: ['none'], raw: '无敏感' },
    T4: { label: 'urgent', raw: '越快越好' },
    T5: { label: 'none', raw: '都没有' },
  },
  defaults: [],
  pending: [],
  conflicts_resolved: [],
};

// 无注册工具（tool 类边界：F11=no + F12=user → 我的页/管理页依赖不满足）
const toolNoLogin = {
  meta: { nickname: '测试', project_name: '无登录工具', type: 'tool', template_id: 'store_reserve', type_name: '简单业务工具' },
  func: {
    F1: { label: 'customer', raw: '顾客用' },
    F2: { labels: ['reserve'], raw: '预约' },
    F3: { labels: ['main', 'my', 'admin'], raw: '首页、我的、管理' },
    F4: { label: 'provide_once', raw: '一次性' },
    F10: { label: 'reserve', raw: '预约' },
    F11: { label: 'no', raw: '不注册' },
    F12: { label: 'user', raw: '本人看' },
  },
  user: {
    U1: { labels: ['customer'], raw: '顾客' },
    U2: { label: 'small', raw: '几十人' },
    U3: { label: 'normal', raw: '一般' },
    U4: { label: 'mobile', raw: '手机' },
    U5: { label: 'clean', color: '蓝色', raw: '简洁' },
  },
  tech: {
    T1: { label: 'hosted', raw: '托管' },
    T2: { labels: ['none'], raw: '无敏感' },
    T4: { label: 'urgent', raw: '快' },
    T5: { label: 'none', raw: '无' },
  },
  defaults: [],
  pending: [],
  conflicts_resolved: [],
};

// 内容展示站（portal 类：F8=frequent + F9=large + F2 含 browse/search，验证追加/去重/页面隐含）
const portalAnswer = {
  meta: { nickname: '测试', project_name: '内容展示站', type: 'portal', template_id: 'content_portal', type_name: '信息展示站' },
  func: {
    F1: { label: 'display', raw: '给人看内容' },
    F2: { labels: ['browse', 'search'], raw: '内容分类浏览、搜索' },
    F3: { labels: ['main', 'list', 'post'], raw: '首页、列表、详情' },
    F4: { label: 'self_update', raw: '自己更新内容' },
    F5: { label: 'display', raw: '展示为主' },
    F8: { label: 'frequent', raw: '经常更新' },
    F9: { label: 'large', raw: '内容很多' },
  },
  user: {
    U1: { labels: ['public'], raw: '公众' },
    U2: { label: 'medium', raw: '几百人' },
    U3: { label: 'normal', raw: '一般' },
    U4: { label: 'both', raw: '都要' },
    U5: { label: 'clean', color: '蓝色', raw: '简洁' },
  },
  tech: {
    T1: { label: 'self_hosted', raw: '自己服务器' },
    T2: { labels: ['none'], raw: '无敏感' },
    T4: { label: 'month', raw: '一个月内' },
    T5: { label: 'none', raw: '都没有' },
  },
  defaults: [],
  pending: [],
  conflicts_resolved: [],
};

module.exports = { yogaAnswer, swapAnswer, siteAnswer, toolNoLogin, portalAnswer };
