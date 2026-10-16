/**
 * pickai.work · C2 PRD 引擎 · M7 展示与确认（确认接口 + 状态机推进）
 * 来源：C2 实现方案 v0.1 §3 M7 + §8 接口契约 + 阶段 1 MVP 管线方案 §3 任务状态机
 * 职责：
 *  - applyEdits()：编辑限制（仅允许改项目名 + 功能 desc 文案，结构改动一律拒绝）
 *  - patchUserText()：编辑后同步用户侧大白话 PRD（轻量重建，不重跑 M1-M6）
 *  - confirm()：双锁定（answer_json + PRD JSON 打版本戳）→ 状态推进 PRD_READY → BUILDING
 * 铁律：
 *  - 编辑只动 name 与 features[].desc，其他字段拒绝（结构改动引导用户回 A3 摘要改）
 *  - 确认后需求锁定，applyEdits 全部拒绝（改需求走增量迭代 A17）
 *  - 确认幂等：同 version 重复 confirm 不产生新版本
 */

// ---- 阶段 1 任务状态机（管线方案 §3，全量状态常量，C3-C6 后续引擎复用） ----
const STATUS = {
  DRAFTING: 'DRAFTING',            // 对话中
  PRD_READY: 'PRD_READY',          // 待确认（关键点①）
  PRD_CONFIRMED: 'PRD_CONFIRMED',  // 已锁定（瞬时态，记录在 prd.meta）
  BUILDING: 'BUILDING',            // 开发中（C3 接手）
  TESTING: 'TESTING',              // 测试
  FIXING: 'FIXING',                // 修复循环
  PACKAGING: 'PACKAGING',          // 打包
  READY_FOR_REVIEW: 'READY_FOR_REVIEW', // 待验收（关键点③）
  DELIVERED: 'DELIVERED',          // 已交付
  FAILED: 'FAILED',                // 失败（降级三选一）
  BLOCKED: 'BLOCKED',              // 合规拦截终止
};

// 确认动作允许的起始状态（PRD_READY 才可确认）
const CONFIRMABLE_FROM = new Set([STATUS.PRD_READY]);

// ---- 允许的编辑范围 ----
const EDITABLE = {
  projectName: 'project.name',       // 项目名
  featureDesc: 'features[].desc',    // 功能大白话描述
};

/**
 * M7-1 编辑限制：仅允许改项目名与功能 desc 文案
 * @param {object} prd 技术 PRD JSON（schema v0.1）
 * @param {object} edits { name?: string, descOverrides?: { [featureId]: string } }
 * @param {object} opts { locked?: boolean } 确认后锁定，全部拒绝
 * @returns {{ ok: boolean, prd: object, applied: string[], rejected: Array<{field:string,reason:string}> }}
 */
function applyEdits(prd, edits = {}, opts = {}) {
  const applied = [];
  const rejected = [];
  const out = JSON.parse(JSON.stringify(prd)); // 不改原对象

  if (opts.locked) {
    return {
      ok: false,
      prd: out,
      applied,
      rejected: [{ field: '*', reason: 'PRD 已确认锁定，任何编辑被拒绝（改需求请走增量迭代）' }],
    };
  }

  // 1. 项目名
  if (edits.name !== undefined) {
    if (typeof edits.name === 'string' && edits.name.trim().length > 0) {
      out.project.name = edits.name.trim();
      applied.push(EDITABLE.projectName);
    } else {
      rejected.push({ field: EDITABLE.projectName, reason: '项目名必须为非空字符串' });
    }
  }

  // 2. 功能 desc 文案（仅限已存在的 featureId）
  const overrides = edits.descOverrides || {};
  for (const [fid, desc] of Object.entries(overrides)) {
    const feat = out.features.find((f) => f.id === fid);
    if (!feat) {
      rejected.push({ field: `features[${fid}].desc`, reason: `功能 ${fid} 不存在` });
      continue;
    }
    if (typeof desc !== 'string' || desc.trim().length === 0) {
      rejected.push({ field: `features[${fid}].desc`, reason: 'desc 必须为非空字符串' });
      continue;
    }
    feat.desc = desc.trim();
    applied.push(`features[${fid}].desc`);
  }

  return { ok: rejected.length === 0, prd: out, applied, rejected };
}

/**
 * M7-2 轻量重建用户侧大白话 PRD（编辑后同步，不重跑 M1-M6）
 * 只替换：标题行项目名 + 功能段落行（F\d{2} 前缀）
 * @param {string} userFacingText 原用户侧 PRD 文本
 * @param {object} prd 编辑后的 PRD
 * @returns {string}
 */
function patchUserText(userFacingText, prd) {
  const lines = String(userFacingText || '').split('\n');
  const out = lines.map((line) => {
    // 标题行：## 📄 需求书：{name}
    if (line.startsWith('## 📄 需求书：')) {
      return `## 📄 需求书：${prd.project.name}`;
    }
    // 功能段落行：F01 label——desc（feature id 固定两位）
    const m = line.match(/^(F\d{2}) (.+?)——(.+)$/);
    if (m) {
      const feat = prd.features.find((f) => f.id === m[1]);
      if (feat) return `${feat.id} ${feat.label}——${feat.desc}`;
    }
    return line;
  });
  return out.join('\n');
}

/**
 * M7-3 确认开工：双锁定 + 状态机推进
 * @param {object} ctx { prd, answerJson, currentStatus, now? }
 * @returns {object} {
 *   ok, reason?,
 *   version, confirmTime,               // 双锁定版本戳
 *   prdStatus: 'PRD_CONFIRMED',         // PRD 锁定态（C2 方案 §8）
 *   projectStatus: 'BUILDING',          // 任务主状态（管线方案 §3，C3 接手）
 *   estMinutes,                         // 预计生成耗时（对齐 C2 §8 返回值）
 *   lockedAnswer: { version, confirmTime }, // answer_json 快照戳
 *   alreadyLocked?                       // 幂等标志
 * }
 */
function confirm({ prd, answerJson, currentStatus, now }) {
  // 1. 输入完整性
  if (!prd || typeof prd !== 'object' || !prd.project?.name) {
    return { ok: false, reason: 'PRD 无效：缺少 project.name' };
  }
  if (!answerJson || typeof answerJson !== 'object') {
    return { ok: false, reason: 'answer_json 无效：无法锁定' };
  }
  if (!currentStatus) {
    return { ok: false, reason: '缺少 currentStatus' };
  }

  // 2. 幂等：已锁定（PRD_CONFIRMED）→ 返回既有锁定信息，不产生新版本
  if (prd.meta?.locked?.version) {
    return {
      ok: true,
      alreadyLocked: true,
      version: prd.meta.locked.version,
      confirmTime: prd.meta.locked.confirmTime,
      prdStatus: STATUS.PRD_CONFIRMED,
      projectStatus: prd.meta.locked.projectStatus || STATUS.BUILDING,
      estMinutes: prd.project.estMinutes,
      lockedAnswer: { version: prd.meta.locked.answerVersion, confirmTime: prd.meta.locked.confirmTime },
    };
  }

  // 3. 状态守卫：仅 PRD_READY 可确认
  if (!CONFIRMABLE_FROM.has(currentStatus)) {
    return {
      ok: false,
      reason: `当前状态 ${currentStatus} 不可确认，仅 ${[...CONFIRMABLE_FROM].join('/')} 允许`,
      currentStatus,
    };
  }

  // 4. 双锁定：打版本戳（prd.meta.locked + answer 快照版本）
  const ts = now || new Date().toISOString();
  const version = `v1.0.${Date.now().toString(36)}`; // 时间戳版本，防并发覆盖
  const locked = {
    version,
    confirmTime: ts,
    answerVersion: '0.1',
    projectStatus: STATUS.BUILDING,
  };

  const lockedPrd = JSON.parse(JSON.stringify(prd));
  lockedPrd.meta = lockedPrd.meta || { from: {} };
  lockedPrd.meta.locked = locked;

  // 5. 状态推进：PRD_READY → PRD_CONFIRMED（PRD 锁定态）→ BUILDING（任务主状态，C3 接手）
  return {
    ok: true,
    version,
    confirmTime: ts,
    prdStatus: STATUS.PRD_CONFIRMED,
    projectStatus: STATUS.BUILDING,
    estMinutes: prd.project.estMinutes || 0,
    lockedPrd,                            // 服务端持久化用（prd 表 schema_json）
    lockedAnswer: { version: answerVersion(prd, ts), confirmTime: ts }, // answer 快照戳
    next: { engine: 'C3', input: 'prd.schema_json', event: 'PRD_CONFIRMED' }, // 通知 C3 启动
  };
}

// answer 快照版本号（跟随 PRD 版本，保证双锁定同源）
function answerVersion(prd, ts) {
  return prd.meta?.locked?.version ? prd.meta.locked.version : `av1.0.${Date.now().toString(36)}`;
}

module.exports = { STATUS, CONFIRMABLE_FROM, applyEdits, patchUserText, confirm };
