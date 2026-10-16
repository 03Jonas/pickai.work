/**
 * pickai.work · C2 PRD 引擎 · M3 复杂度与安全等级计算
 * 输入：M1 归一化中间态 + M2 裁剪结果（crop）
 * 输出：complexity（L1/L2/L3）+ estMinutes + security.level + auth
 * 来源：C2 实现方案 v0.1 §5 复杂度规则 / §6 安全等级 / §3 M3 auth 组装
 * 微调说明：roles 追加 admin 的条件比文档多含 F12=both——both=分类可见隐含管理侧，
 *           否则会出现"有管理页（P04）却无 admin 角色"的不自洽（M6 校验不到，但逻辑矛盾）。
 */

// ---- 复杂度：类型基础分 + 加分项（C2 方案 §5） ----
function computeComplexity(type, func, tech, user) {
  const base = { site: 1, portal: 2, tool: 3 }[type] || 1;
  let score = base;

  if (type === 'site' && func.F6?.label === 'yes') score += 1;          // 要表单
  if (type === 'site' && func.F7?.label === 'yes') score += 0.5;        // 要 SEO
  if (type === 'portal' && func.F8?.label === 'frequent') score += 0.5; // 频繁更新（生成后台）
  if (type === 'portal' && func.F9?.label === 'large') score += 0.5;    // 内容多（分类+搜索）
  if (type === 'tool' && func.F11?.label === 'yes') score += 1;         // 要注册
  const t2 = (tech.T2?.labels || []).filter((l) => l !== 'none');
  if (t2.length > 0) score += 0.5;                                      // 命中敏感数据
  const u1 = user.U1?.labels || [];
  if (u1.includes('staff') || u1.includes('internal')) score += 0.5;    // 含内部角色

  // 分级：≤2 → L1；2.5-4 → L2；≥4.5 → L3（换算表：5/12/22 分钟，取中值）
  const level = score <= 2 ? 'L1' : score <= 4 ? 'L2' : 'L3';
  const estMinutes = { L1: 5, L2: 12, L3: 22 }[level];
  return { level, score, estMinutes };
}

// ---- 安全等级（C2 方案 §6） ----
function computeSecurity(tech) {
  const t2 = (tech.T2?.labels || []).filter((l) => l !== 'none');
  const hasContact = t2.includes('contact');
  const hasBiz = t2.includes('pay') || t2.includes('health');
  return {
    level: hasBiz ? 'encrypt_audit' : hasContact ? 'encrypt' : 'basic',
    encryptFields: hasContact ? ['phone'] : [],
  };
}

// ---- auth 组装（C2 方案 §3 M3） ----
function computeAuth(func, user) {
  const needLogin = func.F11?.label === 'yes';
  const roles = needLogin ? ['user'] : [];
  const u1 = user.U1?.labels || [];
  const f12 = func.F12?.label;
  if (u1.includes('staff') || u1.includes('internal') || f12 === 'owner' || f12 === 'both') {
    if (!roles.includes('admin')) roles.push('admin');
  }
  const adminScope = { owner: '全部记录', user: '本人记录', both: '分类可见' }[f12] || null;
  return { needLogin, roles, adminScope };
}

/**
 * M3 主入口
 * @param {object} n M1 归一化中间态
 * @param {object} cropResult M2 裁剪结果
 * @returns {{ complexity, score, estMinutes, security, auth }}
 */
function compute(n, cropResult) {
  const { level, score, estMinutes } = computeComplexity(n.meta.type, n.func, n.tech, n.user);
  return {
    complexity: level,
    score,
    estMinutes,
    security: computeSecurity(n.tech),
    auth: computeAuth(n.func, n.user),
  };
}

module.exports = { compute, computeComplexity, computeSecurity, computeAuth };
