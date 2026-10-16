/**
 * pickai.work · C2 PRD 引擎 · M6 输出校验器
 * 输入：完整 PRD JSON（C2 方案 §7 schema v0.1）
 * 输出：{ ok, errors: [{ code, msg, path }] }
 * 校验清单（不通过则修规则重跑，不修数据）：
 *   1 schema 完整性   2 必填非空   3 引用一致性   4 测试覆盖   5 安全一致性   6 defaults 可见
 */

const { ALL_PAGE_IDS, TABLE_IDS, MODULE_IDS } = require('./rules');

// schema v0.1 顶层字段 → 期望类型
const TOP_LEVEL_SCHEMA = {
  schemaVersion: 'string',
  project: 'object',
  features: 'array',
  pages: 'array',
  dataModel: 'array',
  auth: 'object',
  style: 'object',
  deploy: 'object',
  security: 'object',
  tests: 'array',
  defaults: 'array',
  meta: 'object',
};

const validTypes = ['string', 'number', 'boolean', 'object', 'array'];
const typeOf = (v) => (Array.isArray(v) ? 'array' : typeof v);

/**
 * 主入口：对 PRD JSON 跑全量 6 项检查
 * @param {object} prd PRD JSON（schema v0.1）
 * @returns {{ ok: boolean, errors: Array<{code,msg,path}> }}
 */
function validate(prd) {
  const errors = [];
  if (!prd || typeof prd !== 'object') {
    return { ok: false, errors: [{ code: 'E1_SCHEMA', msg: 'PRD 不是合法对象', path: '' }] };
  }

  // ---- 1 schema 完整性：顶层字段存在且类型正确 ----
  for (const [field, type] of Object.entries(TOP_LEVEL_SCHEMA)) {
    if (!(field in prd)) {
      errors.push({ code: 'E1_SCHEMA', msg: `缺少顶层字段 ${field}`, path: field });
    } else if (typeOf(prd[field]) !== type) {
      errors.push({ code: 'E1_SCHEMA', msg: `字段 ${field} 类型错误（期望 ${type}，实际 ${typeOf(prd[field])}）`, path: field });
    }
  }
  if (prd.schemaVersion !== '0.1') {
    errors.push({ code: 'E1_SCHEMA', msg: `schemaVersion 必须为 0.1（实际 ${prd.schemaVersion}）`, path: 'schemaVersion' });
  }

  // ---- 2 必填非空：project / features(≥1) / pages(≥1) / deploy ----
  const p = prd.project || {};
  if (!p.name) errors.push({ code: 'E2_REQUIRED', msg: 'project.name 为空', path: 'project.name' });
  if (!p.type || !['site', 'portal', 'tool'].includes(p.type)) {
    errors.push({ code: 'E2_REQUIRED', msg: `project.type 非法（${p.type}）`, path: 'project.type' });
  }
  if (!p.complexity || !['L1', 'L2', 'L3'].includes(p.complexity)) {
    errors.push({ code: 'E2_REQUIRED', msg: `project.complexity 非法（${p.complexity}）`, path: 'project.complexity' });
  }
  if (!Array.isArray(prd.features) || prd.features.length === 0) {
    errors.push({ code: 'E2_REQUIRED', msg: 'features 为空（至少 1 个功能项）', path: 'features' });
  }
  if (!Array.isArray(prd.pages) || prd.pages.length === 0) {
    errors.push({ code: 'E2_REQUIRED', msg: 'pages 为空（至少 1 个页面）', path: 'pages' });
  }
  if (!prd.deploy || !prd.deploy.form || !['node-sqlite', 'static', 'static-lite'].includes(prd.deploy.form)) {
    errors.push({ code: 'E2_REQUIRED', msg: `deploy.form 非法（${prd.deploy?.form}）`, path: 'deploy.form' });
  }

  // ---- 3 引用一致性：features.module / pages.id 必须存在于骨架 ID 全集 ----
  for (const [i, f] of (prd.features || []).entries()) {
    if (!MODULE_IDS.includes(f.module)) {
      errors.push({ code: 'E3_REF', msg: `features[${i}].module 不在骨架模块全集（${f.module}）`, path: `features[${i}].module` });
    }
  }
  for (const [i, pg] of (prd.pages || []).entries()) {
    if (!ALL_PAGE_IDS.includes(pg.id)) {
      errors.push({ code: 'E3_REF', msg: `pages[${i}].id 不在骨架页面全集（${pg.id}）`, path: `pages[${i}].id` });
    }
  }
  const tablesInModel = new Set((prd.dataModel || []).map((t) => t.table));
  for (const t of tablesInModel) {
    if (!TABLE_IDS.includes(t)) {
      errors.push({ code: 'E3_REF', msg: `dataModel 含未知表（${t}）`, path: `dataModel.${t}` });
    }
  }

  // ---- 4 测试覆盖：每个 feature.id 都有 ≥1 条 tests ----
  const featureIds = new Set((prd.features || []).map((f) => f.id));
  const coveredIds = new Set((prd.tests || []).map((t) => t.featureId));
  for (const fid of featureIds) {
    if (!coveredIds.has(fid)) {
      errors.push({ code: 'E4_TEST', msg: `功能 ${fid} 缺少测试用例`, path: `tests.${fid}` });
    }
  }

  // ---- 5 安全一致性：encrypt_audit 必须有 audit_log；needLogin 必须有 user 表 ----
  if (prd.security?.level === 'encrypt_audit' && !tablesInModel.has('audit_log')) {
    errors.push({ code: 'E5_SEC', msg: 'security.level=encrypt_audit 但 dataModel 无 audit_log 表', path: 'security' });
  }
  if (prd.auth?.needLogin === true && !tablesInModel.has('user')) {
    errors.push({ code: 'E5_SEC', msg: 'auth.needLogin=true 但 dataModel 无 user 表', path: 'auth' });
  }

  // ---- 6 defaults 可见：defaults 必须为数组（原样带入 PRD，不吞降级项） ----
  if (!Array.isArray(prd.defaults)) {
    errors.push({ code: 'E6_DEFAULTS', msg: 'defaults 必须为数组（降级项需原样可见）', path: 'defaults' });
  }

  return { ok: errors.length === 0, errors };
}

module.exports = { validate, TOP_LEVEL_SCHEMA };
