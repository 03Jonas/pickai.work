/**
 * pickai.work · C2 PRD 引擎 · M8 LLM 润色器（可选增强，默认开启、失败静默降级）
 * 作用范围：仅 features[].desc（大白话描述）与用户侧 PRD 的功能段落文案
 * 输入：结构化功能项（id+label+骨架预置描述）
 * 输出：一句 ≤40 字的大白话
 * 铁律：只能润色文案，不能增删字段、改结构、改 schema（M8 返回时结构字段原样不动）
 * 降级：LLM 超时/失败/非预期输出 → 用骨架预置描述，PRD 照样成立（LLM 是锦上添花，不是必要条件）
 * 批量：所有功能项一次调用（合并成一条 prompt），控制成本
 * 来源：C2 实现方案 v0.1 §3 M8 + §11 验收 #6（降级生效）/ #8（幂等）
 *
 * 接入方式：阶段 1 未接真模型时调用 llmCaller 缺省 → 直接降级；
 *           联调/真实接入时注入 async llmCaller = async (prompt) => string
 */

const MAX_LEN = 40; // 一句 ≤40 字（C2 方案 §3 M8 输出规格）

// ---- 批量润色 prompt 构造（所有功能项一次调用） ----
function buildPrompt(projectName, type, features) {
  const list = features.map((f) => `${f.id} ${f.label}：${f.desc}`).join('\n');
  return [
    '你是 pickai.work 平台的文案润色助手。',
    `项目：${projectName}（应用类型：${type}）`,
    '把以下每个功能项的"功能描述"润色成一句给不懂技术的普通人看的大白话，要求：',
    '1. 说人话，不堆术语；2. 保留原意，不夸大、不承诺效果；3. 每句 ≤40 字；4. 与功能描述相同的语言（原文是中文就用简体中文，是 English 就用 English）。',
    '只输出 JSON，格式如 {"F01": "润色后的描述", "F02": "..."}，不要输出任何其他内容。',
    '',
    '功能项列表：',
    list,
  ].join('\n');
}

// ---- 输出校验：单条润色结果 ----
function validPolish(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.length > 0 && t.length <= MAX_LEN;
}

// ---- LLM 输出解析（宽松：剥离代码块包裹，取首个 JSON 对象；失败返回 null） ----
function parseResult(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

// 默认 LLM 调用器：阶段 1 未接入真实模型 → 返回 null，触发静默降级
async function defaultCaller() {
  return null;
}

/**
 * M8 主入口：批量润色 features desc + 重建用户侧 PRD 功能段落
 * @param {object} prd 技术 PRD JSON（M6 校验通过后的产物）
 * @param {string} userFacingText 用户侧大白话 PRD（A4 展示文本）
 * @param {object} ctx
 * @param {Function} [ctx.llmCaller] 异步 LLM 调用器（缺省 → 降级）
 * @param {Function} [ctx.rebuildText] 用户侧文本重建函数（用润色后的 features 重生成）
 * @returns {Promise<{prd, userFacingText, polished: boolean, changed: number, reason?: string}>}
 */
async function polish(prd, userFacingText, ctx = {}) {
  const llmCaller = ctx.llmCaller || defaultCaller;
  const features = prd.features || [];
  if (features.length === 0) {
    return { prd, userFacingText, polished: false, changed: 0, reason: 'no-features' };
  }

  const prompt = buildPrompt(prd.project?.name || '', prd.project?.type || '', features);

  let raw;
  try {
    raw = await llmCaller(prompt);
  } catch {
    raw = null; // LLM 抛错 → 降级
  }

  const map = parseResult(raw);
  if (!map) {
    return { prd, userFacingText, polished: false, changed: 0, reason: 'llm-unavailable' };
  }

  // 逐条应用：只替换 desc，结构字段（id/label/module/priority）原样不动（铁律）
  let changed = 0;
  for (const f of features) {
    const t = map[f.id];
    if (validPolish(t)) {
      f.desc = t.trim();
      changed++;
    }
    // 非法（缺失/非字符串/空/超长）→ 保留骨架预置 desc
  }

  // 用户侧 PRD 功能段落重建（仅当有润色成功时）
  let newText = userFacingText;
  if (changed > 0 && typeof ctx.rebuildText === 'function') {
    newText = ctx.rebuildText();
  }

  return { prd, userFacingText: newText, polished: changed > 0, changed };
}

module.exports = { polish, buildPrompt, parseResult, validPolish, MAX_LEN };
