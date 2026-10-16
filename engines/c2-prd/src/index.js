/**
 * pickai.work · C2 PRD 引擎 · 模块出口
 * 当前版本：M1（归一化）+ M2（骨架裁剪）+ M3（复杂度/安全）+ M4（组装器）+ M5（测试种子）+ M6（校验器）+ M7（展示与确认）+ M8（LLM 润色器）
 * 三个入口：
 *  - prepareAnswerJson()：中间态（normalized + crop + calc），供模块级调试/测试
 *  - buildPrd()：完整管线（M1-M6，同步），输出 schema v0.1 PRD JSON + 用户侧大白话文本
 *  - polishPrd()：M8 可选增强（异步，LLM 失败静默降级），接真 LLM 时在 buildPrd 之后调用
 * 确认链路：buildPrd() → m7.applyEdits()（可选编辑）→ m7.confirm()（双锁定 + 状态推进 BUILDING）
 */

const m1 = require('./m1-normalize');
const m2 = require('./m2-crop');
const m3 = require('./m3-complexity');
const m4 = require('./m4-assemble');
const m5 = require('./m5-seeds');
const m6 = require('./m6-validate');
const m7 = require('./m7-confirm');
const m8 = require('./m8-polish');

module.exports = {
  m1,
  m2,
  m3,
  m4,
  m5,
  m6,
  m7,
  m8,
  STATUS: m7.STATUS, // 阶段 1 任务状态机全量常量（C3-C6 后续引擎复用，管线方案 §3）
  // M1 + M2 + M3 组合入口：预检通过 → 归一化 → 裁剪 → 计算
  prepareAnswerJson(answerJson) {
    const pre = m1.validateRequired(answerJson);
    if (!pre.ok) {
      return { ok: false, step: 'required', missing: pre.missing, normalized: null };
    }
    const normalized = m1.normalize(answerJson);
    const crop = m2.crop(normalized);
    const calc = m3.compute(normalized, crop);
    return { ok: true, step: 'prd-parts', normalized, crop, calc, missing: [] };
  },
  // 完整管线：M1-M6 全跑（C2 方案 §8 POST /prd/generate 的同步实现）
  buildPrd(answerJson) {
    const pre = m1.validateRequired(answerJson);
    if (!pre.ok) {
      return { ok: false, step: 'required', missing: pre.missing, prd: null, userFacingText: null };
    }
    const normalized = m1.normalize(answerJson);
    const crop = m2.crop(normalized);
    const calc = m3.compute(normalized, crop);
    const { prd, userFacingText } = m4.assemble(normalized, crop, calc);
    prd.tests = m5.seedTests(prd.features, normalized);
    const check = m6.validate(prd);
    if (!check.ok) {
      // M6 不过 → 修规则重跑，不修数据（C2 方案 §9）
      return { ok: false, step: 'validate', errors: check.errors, prd, userFacingText };
    }
    return { ok: true, step: 'prd-ready', prd, userFacingText, missing: [] };
  },
  // M8 可选增强：LLM 润色 features desc（异步，失败静默降级，不阻断 PRD）
  // 用法：const r = buildPrd(answer); const p = await polishPrd(r.prd, r.userFacingText, { llmCaller, normalized, crop, calc });
  async polishPrd(prd, userFacingText, ctx = {}) {
    const { normalized, crop, calc, llmCaller } = ctx;
    return m8.polish(prd, userFacingText, {
      llmCaller,
      rebuildText: () => m4.buildUserFacingText(normalized, crop, calc, prd.features),
    });
  },
};
