/**
 * pickai.work · C2 PRD 引擎 · M5 测试用例种子生成（给 C9 的输入）
 * 输入：M4 生成的 features[] + M1 归一化中间态
 * 输出：tests[]（每条 { featureId, case, level }，level ∈ 功能/质量/部署）
 * 规则（C2 方案 §3 M5）：每个功能项 ≥1 条；通用用例保底 + 按 module 追加专用模板 + 敏感数据附加
 */

// 通用用例：每个 feature 至少 1 条（M6 E4 测试覆盖的保底）
const COMMON_CASE = { case: '入口可用，页面无 404 或白屏', level: '功能' };

// module → 专用种子用例（功能级）
const CASE_BY_MODULE = {
  'tool.reserve': { case: '提交预约成功有提示，记录在我的预约可见', level: '功能' },
  'tool.form':    { case: '提交成功，管理后台可见', level: '功能' },
  'tool.checkin': { case: '打卡成功，连续天数更新', level: '功能' },
  'tool.message': { case: '发布成功，列表可见', level: '功能' },
  'tool.register':{ case: '注册→登录→退出 闭环可用', level: '功能' },
  'tool.admin':   { case: '非管理员访问管理页被拒绝（403）', level: '功能' },
  'tool.stats':   { case: '管理页统计数字与记录数一致', level: '功能' },
  'tool.content': { case: '后台改内容→前台可见（写读闭环）', level: '功能' },
  'tool.cancel':  { case: '取消预约后状态更新，记录同步', level: '功能' },
  'tool.publish': { case: '发布成功后列表可见，可编辑删除', level: '功能' },
  'tool.browse':  { case: '列表正常加载，点击进入详情', level: '功能' },
  'tool.favorite':{ case: '收藏后可在我的页面回看', level: '功能' },
  'tool.contact': { case: '查看联系方式入口可用', level: '功能' },
  'tool.search':  { case: '搜索/筛选结果与数据一致', level: '功能' },
  'site.hero':    { case: '首屏与核心卖点正常展示', level: '功能' },
  'site.form':    { case: '提交联系方式成功有提示，后台可见', level: '功能' },
  'site.seo':     { case: '页面标题与描述已配置', level: '质量' },
  'site.about':   { case: '关于页内容正常展示', level: '功能' },
  'site.service': { case: '服务卡片正常展示', level: '功能' },
  'site.contact': { case: '联系信息展示正确', level: '功能' },
  'portal.list':   { case: '列表正常加载，分页可用', level: '功能' },
  'portal.detail': { case: '详情页内容正常展示', level: '功能' },
  'portal.search': { case: '搜索结果与内容一致', level: '功能' },
  'portal.category': { case: '分类筛选结果正确', level: '功能' },
  'portal.admin':  { case: '后台发布内容→前台可见', level: '功能' },
};

// 敏感数据附加用例（T2 命中且与记录/联系方式相关的 module 才追加）
const SENSITIVE_MODULES = new Set([
  'tool.reserve', 'tool.form', 'tool.checkin', 'tool.message', 'tool.publish',
  'tool.contact', 'site.form',
]);
const SENSITIVE_CASE = { case: '联系方式字段加密存储，管理页外不可见', level: '质量' };

/**
 * 测试种子生成
 * @param {Array<{id,module}>} features M4 生成的 features
 * @param {object} n M1 归一化中间态（读 tech.T2 判断敏感数据）
 * @returns {Array<{featureId,case,level}>}
 */
function seedTests(features, n) {
  const t2 = (n?.tech?.T2?.labels || []).filter((l) => l !== 'none');
  const hasSensitive = t2.length > 0;
  const tests = [];

  for (const f of features) {
    // 1. 通用保底
    tests.push({ featureId: f.id, ...COMMON_CASE });
    // 2. module 专用模板
    const spec = CASE_BY_MODULE[f.module];
    if (spec) tests.push({ featureId: f.id, ...spec });
    // 3. 敏感数据附加
    if (hasSensitive && SENSITIVE_MODULES.has(f.module)) {
      tests.push({ featureId: f.id, ...SENSITIVE_CASE });
    }
  }

  return tests;
}

module.exports = { seedTests, CASE_BY_MODULE };
