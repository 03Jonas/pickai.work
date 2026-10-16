/**
 * pickai.work · C2 PRD 引擎 · M1 答案解析与归一化
 * 输入：conversation.answer_json（C1 §7）
 * 输出：normalized 中间态（标签+原文+来源），供 M2 骨架裁剪
 * 三步：① 合法性预检（缺必填 → pending 并拒绝）② 字段归一化 ③ 清理 skipped + 降级同步
 */

const { REQUIRED_FIELDS, REQUIRED_BY_TYPE, DEFAULTS_BY_TYPE, TYPE_VALUES } = require('./rules');

/**
 * ① 合法性预检：检查必填字段，缺的写入 pending 并拒绝生成
 * @returns {{ ok: boolean, missing: string[], pending: string[] }}
 */
function validateRequired(answerJson) {
  const missing = [];
  const pending = [];

  if (!answerJson || typeof answerJson !== 'object') {
    return { ok: false, missing: ['answer_json 为空'], pending: ['answer_json 为空'] };
  }

  const type = answerJson.meta?.type;
  if (!TYPE_VALUES.includes(type)) {
    missing.push('meta.type（必须为 site/portal/tool 之一）');
  }

  // 逐段检查硬必填
  for (const [section, fields] of Object.entries(REQUIRED_FIELDS)) {
    for (const field of fields) {
      const val = answerJson[section]?.[field];
      if (val === undefined || val === null || val === '') {
        missing.push(`${section}.${field}`);
      }
    }
  }

  // 类型追加必填（tool → F10）
  const extra = REQUIRED_BY_TYPE[type] || [];
  for (const field of extra) {
    const val = answerJson.func?.[field];
    if (val === undefined || val === null || val === '') {
      missing.push(`func.${field}`);
    }
  }

  return { ok: missing.length === 0, missing, pending: pending.concat(missing) };
}

/**
 * ② 字段归一化：把 label/labels/raw 整理成中间态
 * 规则：
 *  - meta 重命名：project_name→name、template_id→templateId、type_name→typeName
 *  - 单值字段取 label，多选字段取 labels，U5 额外保留 color
 *  - 软缺省字段（F6/F7/F8/F9/F11/F12）缺时填默认值，避免结构无法裁剪
 * ③ 清理 skipped 字段 + defaults 降级同步：
 *  - skipped:true 的节点直接剔除
 *  - defaults 中标注"第二期/暂不承接"的降级项，其对应字段从 tech 移除（如 pay）
 */
function normalize(answerJson) {
  const type = answerJson.meta?.type;

  // meta 重命名
  const meta = {
    name: answerJson.meta?.project_name || '',
    type,
    templateId: answerJson.meta?.template_id || null,
    nickname: answerJson.meta?.nickname || '',
    typeName: answerJson.meta?.type_name || '',
  };

  // 逐段保留 label/labels/raw；单值字段展开为 { label, raw }
  const pick = (obj, field) => {
    const v = obj?.[field];
    if (!v || v.skipped) return undefined;          // 缺省或 skipped → 剔除
    const out = {};
    if (v.label !== undefined) out.label = v.label;
    if (v.labels !== undefined) out.labels = v.labels;
    if (v.raw !== undefined) out.raw = v.raw;
    if (v.color !== undefined) out.color = v.color;
    return out;
  };

  const func = {};
  for (const key of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']) {
    func[key] = pick(answerJson.func, key);
  }

  const user = {};
  for (const key of ['U1', 'U2', 'U3', 'U4', 'U5']) {
    user[key] = pick(answerJson.user, key);
  }

  const tech = {};
  for (const key of ['T1', 'T2', 'T3', 'T4', 'T5']) {
    tech[key] = pick(answerJson.tech, key);
  }

  // 软缺省字段填默认值（仅限该类型相关、且对话未答的）
  const typeDefaults = DEFAULTS_BY_TYPE[type] || {};
  for (const [field, def] of Object.entries(typeDefaults)) {
    if (func[field] === undefined) {
      func[field] = { label: def, raw: '(默认)' };
    }
  }

  // 降级同步：defaults 中"第二期/暂不承接"的项 → 从 tech 移除对应字段
  // 目前只处理 T2 的 pay（在线支付被 R1 降级时，实际不存交易数据）
  const defaults = Array.isArray(answerJson.defaults) ? answerJson.defaults : [];
  const demoted = defaults.filter((d) => /第二期|暂不承接|不做/.test(d.value || ''));
  const hasDemotedPay = demoted.some((d) => /支付|交易|收款/.test(d.item || ''));
  if (hasDemotedPay && tech.T2?.labels?.includes('pay')) {
    tech.T2.labels = tech.T2.labels.filter((l) => l !== 'pay');
    tech.T2.raw = (tech.T2.raw || '') + '（在线支付已降级至第二期，归一化移除）';
  }

  return {
    meta,
    func,
    user,
    tech,
    defaults,
    pending: Array.isArray(answerJson.pending) ? answerJson.pending : [],
    conflictsResolved: Array.isArray(answerJson.conflicts_resolved) ? answerJson.conflicts_resolved : [],
  };
}

module.exports = { validateRequired, normalize };
