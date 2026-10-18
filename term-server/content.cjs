/**
 * pickai.work V2.2 · 终端管理平台 · 内容库（工作流 / Skill / 知识库）
 *
 * 链路：**中台上传 → 终端保存（本模块）→ 分配 → 推送（经 instance_configs 期望态下发）**
 * 设计：`docs/terminal/01-设计说明/04-内容分发（工作流·Skill·知识库）.md`
 *
 * 定位（用户 2026-10-15 定案）：终端是「**二次加工 + 分发中心**」，不是内容产地 ——
 *   · 能做：**看 / 改 / 推**（改 = 元信息级：名称/描述/启用/挂载关系/正文）
 *   · 不做：**新建**（内容只从中台上传而来）
 *
 * 关键口径：
 *   ① **内容 id 沿用来源 id**（`sk_xxx` / `kb_xxx` / 工作流 mode key）——
 *      这样工作流 `data.nodeSkills` / `data.nodeKnowledge` 里的引用**天然有效**，
 *      推送落库到实例后引用不会失配。id 由 `<时间戳 base36><随机 4 位>` 组成，跨实例撞号概率极低。
 *   ② `content_hash` = 内容稳定序列化后的 sha256 前 32 位 → **幂等键**（重复上传判重、重复推送判重）。
 *   ③ `group_id` **仅终端内整理用** —— 不参与推送，推送到实例时一律未分组（§4.4）。
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');
const logger = require('./logger.cjs');

// ---------------------------------------------------------------------------
// 上限（防单次刷爆；设计说明 §4.5）
// ---------------------------------------------------------------------------
const LIMITS = {
  payloadBytes: 5 * 1024 * 1024, // 单次上传载荷 5 MB
  skills: 200,                   // 单套携带的 Skill 数
  kbDocs: 2000,                  // 单个知识库的条目数
  nameLen: 120,
  contentLen: 256 * 1024,        // 单个 Skill / 知识库条目的正文上限 256 KB
  batchMax: 200,                 // 单次批量操作（删除 / 移动分组 / 分发）的条数上限
};

const CONTENT_TYPES = ['workflow', 'skill', 'knowledge'];
const TYPE_LABEL = { workflow: '工作流', skill: 'Skill', knowledge: '知识库' };

/** 稳定序列化（对象键排序）—— 保证同一内容无论键序如何都得到同一 hash */
function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

/** 内容 hash（32 位 hex） */
function hashOf(obj) {
  return crypto.createHash('sha256').update(stableStringify(obj), 'utf8').digest('hex').slice(0, 32);
}

/** UTF-8 字节数（体积上限按字节算，不是字符串长度） */
function byteLen(s) {
  return Buffer.byteLength(String(s == null ? '' : s), 'utf8');
}

function str(v, max = LIMITS.nameLen) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function fail(status, error) {
  return { ok: false, status, error };
}

// ---------------------------------------------------------------------------
// 上传载荷校验
// ---------------------------------------------------------------------------

/**
 * 校验中台上传的一整套内容。
 * 载荷形态：
 *   { workflow: {id?, name, mode, data}, skills?: [{id?, name, description?, content, enabled?}],
 *     knowledgeBases?: [{id?, name, description?, enabled?, docs?: [{id?, title, content, sortOrder?}]}] }
 */
function validateUpload(body) {
  if (!body || typeof body !== 'object') return fail(400, '请求体必须是 JSON 对象');

  const wf = body.workflow;
  if (!wf || typeof wf !== 'object') return fail(400, '缺少 workflow');
  if (!str(wf.name)) return fail(400, 'workflow.name 必填');
  if (wf.data === undefined || wf.data === null) return fail(400, 'workflow.data 必填');

  const skills = body.skills === undefined ? [] : body.skills;
  if (!Array.isArray(skills)) return fail(400, 'skills 必须是数组');
  if (skills.length > LIMITS.skills) return fail(413, `携带的 Skill 超过上限（${LIMITS.skills}）`);
  for (const s of skills) {
    if (!s || typeof s !== 'object') return fail(400, 'skills 元素必须是对象');
    if (!str(s.name)) return fail(400, 'skill.name 必填');
    if (!str(s.content, LIMITS.contentLen)) return fail(400, `skill「${str(s.name)}」内容不能为空`);
    if (byteLen(s.content) > LIMITS.contentLen) return fail(413, `skill「${str(s.name)}」正文超限`);
  }

  const kbs = body.knowledgeBases === undefined ? [] : body.knowledgeBases;
  if (!Array.isArray(kbs)) return fail(400, 'knowledgeBases 必须是数组');
  for (const kb of kbs) {
    if (!kb || typeof kb !== 'object') return fail(400, 'knowledgeBases 元素必须是对象');
    if (!str(kb.name)) return fail(400, 'knowledgeBase.name 必填');
    if (kb.docs !== undefined && !Array.isArray(kb.docs)) return fail(400, `知识库「${str(kb.name)}」docs 必须是数组`);
    if (Array.isArray(kb.docs) && kb.docs.length > LIMITS.kbDocs) {
      return fail(413, `知识库「${str(kb.name)}」条目超过上限（${LIMITS.kbDocs}）`);
    }
    for (const d of (kb.docs || [])) {
      if (!d || typeof d !== 'object') return fail(400, '知识库条目必须是对象');
      if (!str(d.title)) return fail(400, '知识库条目标题必填');
    }
  }

  const bytes = byteLen(stableStringify(body));
  if (bytes > LIMITS.payloadBytes) {
    return fail(413, `载荷超限（${(bytes / 1024 / 1024).toFixed(1)} MB > ${LIMITS.payloadBytes / 1024 / 1024} MB）`);
  }
  return { ok: true, bytes, skills, kbs };
}

// ---------------------------------------------------------------------------
// 入库（幂等）
// ---------------------------------------------------------------------------

/** 工作流内容 hash：只看「名称 + 模式 + 配置本体」（不含分组等终端本地字段） */
function wfHash(wf) {
  return hashOf({ name: str(wf.name), mode: str(wf.mode, 80), data: wf.data == null ? {} : wf.data });
}
function skHash(s) {
  return hashOf({ name: str(s.name), description: str(s.description, 500), content: String(s.content || ''), enabled: s.enabled !== false });
}
function kbHash(kb) {
  return hashOf({
    name: str(kb.name), description: str(kb.description, 500), enabled: kb.enabled !== false,
    docs: (kb.docs || []).map((d, i) => ({ title: str(d.title), content: String(d.content || ''), sortOrder: Number(d.sortOrder) || i })),
  });
}

/**
 * 入库一整套内容（幂等）。
 * 幂等口径：
 *   · 同 id 且 **hash 相同** → `deduped`（不重写库）
 *   · 同 id 且 **hash 不同** → `updated`（覆盖，视为内容已更新）
 *   · 同 hash 但 **id 不同** → 直接复用已有条目（视为重复内容，不新建）
 * @returns {{ok:boolean, results:Array, ids:object, error?:string, status?:number}}
 */
function ingest(instanceId, body) {
  const v = validateUpload(body);
  if (!v.ok) return v;

  const wf = body.workflow;
  const skills = v.skills;
  const kbs = v.kbs;
  const src = instanceId ? String(instanceId) : null;
  const results = [];
  const ids = { workflow: null, skills: [], knowledgeBases: [] };

  // ---- 工作流 ----
  const wHash = wfHash(wf);
  const wfId = str(wf.id, 80) || wf.mode || `cw_${Date.now().toString(36)}`;
  const curWf = db.findContentWorkflow(wfId);
  if (curWf && curWf.contentHash === wHash) {
    results.push({ type: 'workflow', id: wfId, result: 'deduped' });
    ids.workflow = wfId;
  } else {
    const dupWf = curWf ? null : db.listContentWorkflows().find((x) => x.contentHash === wHash);
    if (dupWf) {
      results.push({ type: 'workflow', id: dupWf.id, result: 'deduped' });
      ids.workflow = dupWf.id;
    } else {
      const saved = db.saveContentWorkflow({
        id: wfId, name: str(wf.name), mode: str(wf.mode, 80), data: wf.data,
        groupId: curWf ? curWf.groupId : null, // 已存在则保留终端已设的分组
        sourceInstanceId: src, sourceRefId: str(wf.mode || wf.id, 80), contentHash: wHash,
      });
      results.push({ type: 'workflow', id: saved.id, result: curWf ? 'updated' : 'created' });
      ids.workflow = saved.id;
    }
  }

  // ---- Skill（逐个独立入库：可单独分发到其他实例）----
  for (const s of skills) {
    const h = skHash(s);
    const sid = str(s.id, 80) || `cs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const cur = db.findContentSkill(sid);
    if (cur && cur.contentHash === h) {
      results.push({ type: 'skill', id: sid, result: 'deduped' });
      ids.skills.push(sid);
      continue;
    }
    const dup = cur ? null : db.listContentSkills().find((x) => x.contentHash === h);
    if (dup) {
      results.push({ type: 'skill', id: dup.id, result: 'deduped' });
      ids.skills.push(dup.id);
      continue;
    }
    const saved = db.saveContentSkill({
      id: sid, name: str(s.name), description: str(s.description, 500), content: String(s.content || ''),
      enabled: s.enabled !== false, groupId: cur ? cur.groupId : null,
      sourceInstanceId: src, sourceRefId: str(s.id, 80), contentHash: h,
    });
    results.push({ type: 'skill', id: saved.id, result: cur ? 'updated' : 'created' });
    ids.skills.push(saved.id);
  }

  // ---- 知识库（含条目，整组替换）----
  for (const kb of kbs) {
    const h = kbHash(kb);
    const kid = str(kb.id, 80) || `ckb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const cur = db.findContentKb(kid);
    if (cur && cur.contentHash === h) {
      results.push({ type: 'knowledge', id: kid, result: 'deduped' });
      ids.knowledgeBases.push({ id: kid, docCount: cur.docCount });
      continue;
    }
    const dup = cur ? null : db.listContentKbs().find((x) => x.contentHash === h);
    if (dup) {
      results.push({ type: 'knowledge', id: dup.id, result: 'deduped' });
      ids.knowledgeBases.push({ id: dup.id, docCount: dup.docCount });
      continue;
    }
    const saved = db.saveContentKb({
      id: kid, name: str(kb.name), description: str(kb.description, 500), enabled: kb.enabled !== false,
      sourceInstanceId: src, sourceRefId: str(kb.id, 80), contentHash: h,
      docs: (kb.docs || []).map((d, i) => ({ title: str(d.title), content: String(d.content || ''), sortOrder: Number(d.sortOrder) || i })),
    });
    results.push({ type: 'knowledge', id: saved.id, result: cur ? 'updated' : 'created' });
    ids.knowledgeBases.push({ id: saved.id, docCount: saved.docCount });
  }

  // 台账（每条内容一行，便于溯源与审计）
  for (const r of results) {
    db.saveContentUpload({
      instanceId: src, contentType: r.type, contentId: r.id,
      contentHash: wHash, result: r.result,
    });
  }
  logger.info('内容入库', { from: src || '-', workflow: ids.workflow, skills: ids.skills.length, kbs: ids.knowledgeBases.length });

  return {
    ok: true,
    ids,
    results,
    summary: {
      created: results.filter((x) => x.result === 'created').length,
      updated: results.filter((x) => x.result === 'updated').length,
      deduped: results.filter((x) => x.result === 'deduped').length,
    },
    bytes: v.bytes,
  };
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------

/**
 * 列表（按类型）；knowledge 带 docCount，workflow 不含 data 本体（列表不需要）
 * ⚠️ workflow 额外补 **`flow`**（形态：full / result / answer）—— 列表不带 data 本体，
 *    但「形态」列要显示中文，故在服务端提取这一个字段（前端拿不到 data）。
 */
function listContent(type) {
  if (type === 'workflow') {
    return {
      ok: true,
      type,
      items: withAssignCount('workflow', db.listContentWorkflows().map((w) => ({
        ...w, flow: (w.data && w.data.flow) || 'full', data: undefined,
      }))),
    };
  }
  if (type === 'skill') return { ok: true, type, items: withAssignCount('skill', db.listContentSkills()) };
  if (type === 'knowledge') return { ok: true, type, items: withAssignCount('knowledge', db.listContentKbs()) };
  return fail(400, '未知内容类型');
}

/** 给列表项补 `assignCount`（已分发目标数）—— 列表要显示「已分发 N 个目标」 */
function withAssignCount(type, items) {
  try {
    return items.map((it) => ({ ...it, assignCount: db.listContentAssignments(type, it.id).length }));
  } catch {
    return items;   // 计数失败不该影响列表本身
  }
}

function getContent(type, id) {
  if (type === 'workflow') return db.findContentWorkflow(id);
  if (type === 'skill') return db.findContentSkill(id);
  if (type === 'knowledge') return db.findContentKb(id, true);
  return null;
}

function deleteContent(type, id) {
  if (type === 'workflow') return db.deleteContentWorkflow(id);
  if (type === 'skill') return db.deleteContentSkill(id);
  if (type === 'knowledge') return db.deleteContentKb(id);
  return fail(400, '未知内容类型');
}

/**
 * 编辑内容（**元信息级**；节点配置本体不在可改范围 —— 设计说明 §2.3）。
 * workflow 可改：name / groupId；skill 可改：name / description / content / enabled / groupId；
 * knowledge 可改：name / description / enabled。
 * 改完重算 content_hash（供推送侧判「与实例已有内容是否一致」）。
 */
function updateContent(type, id, patch = {}) {
  if (type === 'workflow') {
    const cur = db.findContentWorkflow(id);
    if (!cur) return fail(404, '内容不存在');
    return {
      ok: true,
      item: db.saveContentWorkflow({
        ...cur, id: cur.id,
        name: patch.name === undefined ? cur.name : str(patch.name),
        mode: cur.mode, data: cur.data,
        groupId: patch.groupId === undefined ? cur.groupId : (patch.groupId || null),
        sourceInstanceId: cur.sourceInstanceId, sourceRefId: cur.sourceRefId,
        contentHash: wfHash({ name: patch.name === undefined ? cur.name : patch.name, mode: cur.mode, data: cur.data }),
      }),
    };
  }
  if (type === 'skill') {
    const cur = db.findContentSkill(id);
    if (!cur) return fail(404, '内容不存在');
    const content = patch.content === undefined ? cur.content : String(patch.content);
    if (!content.trim()) return fail(400, 'Skill 正文不能为空');
    if (byteLen(content) > LIMITS.contentLen) return fail(413, 'Skill 正文超限');
    const name = patch.name === undefined ? cur.name : str(patch.name);
    if (!name) return fail(400, '名称不能为空');
    const description = patch.description === undefined ? cur.description : str(patch.description, 500);
    const enabled = patch.enabled === undefined ? cur.enabled : patch.enabled !== false;
    return {
      ok: true,
      item: db.saveContentSkill({
        ...cur, id: cur.id, name, description, content, enabled,
        groupId: patch.groupId === undefined ? cur.groupId : (patch.groupId || null),
        contentHash: skHash({ name, description, content, enabled }),
      }),
    };
  }
  if (type === 'knowledge') {
    const cur = db.findContentKb(id, true);
    if (!cur) return fail(404, '内容不存在');
    const name = patch.name === undefined ? cur.name : str(patch.name);
    if (!name) return fail(400, '名称不能为空');
    const description = patch.description === undefined ? cur.description : str(patch.description, 500);
    const enabled = patch.enabled === undefined ? cur.enabled : patch.enabled !== false;
    const docs = patch.docs === undefined ? cur.docs : patch.docs;
    if (!Array.isArray(docs)) return fail(400, 'docs 必须是数组');
    if (docs.length > LIMITS.kbDocs) return fail(413, `条目超过上限（${LIMITS.kbDocs}）`);
    return {
      ok: true,
      item: db.saveContentKb({
        ...cur, id: cur.id, name, description, enabled, docs,
        contentHash: kbHash({ name, description, enabled, docs }),
      }),
    };
  }
  return fail(400, '未知内容类型');
}

// ---------------------------------------------------------------------------
// 分组（**仅供终端整理**；不参与推送）
// ---------------------------------------------------------------------------

function listGroups(type) {
  if (!['workflow', 'skill', 'knowledge'].includes(type)) return { ok: false, status: 400, error: '只有工作流 / Skill / 知识库支持分组' };
  return { ok: true, groups: db.listContentGroups(type) };
}

function saveGroup(type, body = {}) {
  const id = str(body.id, 60);
  if (id) return db.updateContentGroup(id, body.name);
  return db.saveContentGroup(type, body.name);
}

/** 删组：组内内容回到「未分组」（清空 group_id），再删组行 */
function deleteGroup(id) {
  const g = db.findContentGroup(id);
  if (!g) return fail(404, '分组不存在');
  let moved = 0;
  if (g.type === 'workflow') {
    for (const w of db.listContentWorkflows()) {
      if (w.groupId === g.id) { db.setContentWorkflowGroup(w.id, null); moved += 1; }
    }
  } else if (g.type === 'skill') {
    for (const s of db.listContentSkills()) {
      if (s.groupId === g.id) { db.setContentSkillGroup(s.id, null); moved += 1; }
    }
  }
  const r = db.deleteContentGroup(g.id);
  return r.ok ? { ok: true, moved } : r;
}

/** 把内容移动到分组（group_id 空 / 未分组哨兵 → 归未分组） */
function moveToGroup(type, id, groupId) {
  if (type === 'workflow') {
    if (!db.findContentWorkflow(id)) return fail(404, '内容不存在');
    return { ok: true, item: db.setContentWorkflowGroup(id, groupId) };
  }
  if (type === 'skill') {
    if (!db.findContentSkill(id)) return fail(404, '内容不存在');
    return { ok: true, item: db.setContentSkillGroup(id, groupId) };
  }
  if (type === 'knowledge') {
    if (!db.findContentKb(id)) return fail(404, '内容不存在');
    return { ok: true, item: db.setContentKbGroup(id, groupId) };
  }
  return fail(400, '只有工作流 / Skill / 知识库支持分组');
}

// ---------------------------------------------------------------------------
// 批量操作（批量删除 / 批量移动分组 / 批量分发）
// 对齐中台「知识库批量删除」「工作流批量调整分组」的交互：工具行进按钮 → 列表勾选 → 弹窗确认。
// ⚠️ 逐条执行并收集失败明细 —— 批量**允许部分成功**，界面按 `failed` 明细提示（不整体回滚）
// ---------------------------------------------------------------------------

/** 归一化 id 列表：去空、去重、限条数 */
function normIds(ids) {
  const list = (Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean);
  return [...new Set(list)].slice(0, LIMITS.batchMax);
}

function batchDelete(type, ids) {
  if (!CONTENT_TYPES.includes(type)) return fail(400, '未知内容类型');
  const list = normIds(ids);
  if (!list.length) return fail(400, '请选择要删除的内容');
  const done = []; const failed = [];
  for (const id of list) {
    const r = deleteContent(type, id);
    if (r && r.ok) done.push(id); else failed.push({ id, error: (r && r.error) || '删除失败' });
  }
  return { ok: true, deleted: done.length, ids: done, failed };
}

function batchMoveToGroup(type, ids, groupId) {
  if (!['workflow', 'skill', 'knowledge'].includes(type)) return fail(400, '只有工作流 / Skill / 知识库支持分组');
  const list = normIds(ids);
  if (!list.length) return fail(400, '请选择要移动的内容');
  const done = []; const failed = [];
  for (const id of list) {
    const r = moveToGroup(type, id, groupId);
    if (r && r.ok) done.push(id); else failed.push({ id, error: (r && r.error) || '移动失败' });
  }
  return { ok: true, moved: done.length, ids: done, failed };
}

/**
 * 批量分发：对每条内容做同一次 `assign`（**replace 语义** —— 目标集以本次传入的为准）。
 * 返回 `affected` = 受影响实例（**已去重**）→ 调用方据此统一推送，`config_version` 只 bump 一次。
 */
function batchAssign(type, ids, targets, opts = {}) {
  if (!CONTENT_TYPES.includes(type)) return fail(400, '未知内容类型');
  const list = normIds(ids);
  if (!list.length) return fail(400, '请选择要分发的内容');
  const want = normTargets(targets);
  if (!want.length) return fail(400, '请至少选择一个目标');
  // 2026-10-17 · 目标存在性校验（防「显示已分发、实例收不到」的分发黑洞）
  const bad = validateTargets(want);
  if (bad) return bad;
  const done = []; const failed = []; const affected = new Set();
  for (const id of list) {
    const r = assign(type, id, want, opts);
    if (r && r.ok) {
      done.push(id);
      for (const iid of affectedInstances(type, id)) affected.add(iid);
    } else {
      failed.push({ id, error: (r && r.error) || '分发失败' });
    }
  }
  return { ok: true, assigned: done.length, ids: done, failed, affected: [...affected] };
}

// ---------------------------------------------------------------------------
// 工作流市场 · 上架 / 下架（2026-10-17 定盘：**上传入库默认隐藏**，须显式上架才在市场展示）
//
// 语义：market_visible 只管「市场页面是否列出、能否被实例下载」，
// 与 `content_assignments`（是否下发给某实例）**完全正交** —— 上/下架不动任何分发关系。
// ⚠️ 仅工作流参与市场（首版）；skill / knowledge 仍走管理员分发。
// ---------------------------------------------------------------------------

/** 单条上架 / 下架 */
function setContentMarketVisible(type, id, visible) {
  if (type !== 'workflow') return fail(400, '首版市场仅支持工作流');
  const cur = db.findContentWorkflow(id);
  if (!cur) return fail(404, '内容不存在');
  return { ok: true, item: db.setContentWorkflowMarketVisible(id, !!visible) };
}

/** 批量上架 / 下架（沿用批量操作口径：逐条执行、允许部分成功、收集 failed 明细） */
function batchSetContentMarketVisible(type, ids, visible) {
  if (type !== 'workflow') return fail(400, '首版市场仅支持工作流');
  const list = normIds(ids);
  if (!list.length) return fail(400, `请选择要${visible ? '上架' : '下架'}的工作流`);
  const done = []; const failed = [];
  for (const id of list) {
    const r = setContentMarketVisible(type, id, visible);
    if (r && r.ok) done.push(id); else failed.push({ id, error: (r && r.error) || '操作失败' });
  }
  return { ok: true, changed: done.length, ids: done, failed };
}

// ---------------------------------------------------------------------------
// 分配（写 content_assignments；**推送**由 C5 展开到 instance_configs）
// ---------------------------------------------------------------------------

/** 归一化目标列表：[{targetType:'instance'|'group', targetId}] */
function normTargets(targets) {
  return (Array.isArray(targets) ? targets : [])
    .map((t) => ({
      targetType: String((t && t.targetType) || '').trim(),
      targetId: String((t && t.targetId) || '').trim(),
    }))
    .filter((t) => (t.targetType === 'instance' || t.targetType === 'group') && t.targetId);
}

/**
 * 校验分发目标的存在性（2026-10-17 补）。
 *
 * ⚠️ 此前 `assign` 不校验：传到不存在 / 已删的目标也会「成功」写库，
 *    但期望态展开时谁都收不到 —— 表现为「显示已分发，实例就是没有内容」的分发黑洞。
 *    软删实例（`deleted_at` 非空）同样拒绝：分发给它没有意义。
 */
function validateTargets(list) {
  for (const t of list) {
    if (t.targetType === 'group') {
      if (!db.findOrgGroup(t.targetId)) return fail(400, `分组不存在或已删除：${t.targetId}`);
    } else {
      const inst = db.findInstance(t.targetId);
      if (!inst || inst.deleted_at) return fail(400, `实例不存在或已删除：${t.targetId}`);
    }
  }
  return null;
}

/**
 * 写一条分发日志（**只增不改**的流水，供「分发记录」页审计）。
 * ⚠️ 日志写入失败**绝不能影响分发本身** → 整体 try/catch 兜住。
 * 目标名称与展开实例在**写入时快照**：内容 / 实例 / 分组之后被删也不影响回看。
 */
function logDispatch(action, type, id, target, operator) {
  try {
    const item = getContent(type, id);
    const tgt = target.targetType === 'instance'
      ? db.findInstance(target.targetId)
      : db.findOrgGroup(target.targetId);
    // 展开实例并**快照名称**（分组目标会有多个；实例改名/删除后日志仍可读）
    const instances = targetInstanceIds(target.targetType, target.targetId)
      .map((iid) => ({ id: iid, name: ((db.findInstance(iid) || {}).name) || iid }));
    db.saveContentDispatchLog({
      action,
      contentType: type,
      contentId: id,
      contentName: (item && item.name) || String(id),
      targetType: target.targetType,
      targetId: target.targetId,
      targetName: (tgt && tgt.name) || String(target.targetId),
      instances,
      operator,
    });
  } catch (e) {
    logger.warn('分发日志写入失败', { action, type, id, err: String((e && e.message) || e) });
  }
}

/**
 * 分配 / 撤回（replace 语义：传入的 targets 为**最终结果集**）。
 * 幂等由 `content_assignments` 的 UNIQUE 保证。
 * ⚠️ **只为真正新增 / 移除的目标写日志** —— 幂等重复提交不刷日志（否则每次点保存都灌一堆）。
 */
function assign(type, id, targets, opts = {}) {
  if (!CONTENT_TYPES.includes(type)) return fail(400, '未知内容类型');
  if (!getContent(type, id)) return fail(404, '内容不存在');
  const want = normTargets(targets);
  if (!want.length) return fail(400, '请至少选择一个目标');
  // 2026-10-17 · 目标存在性校验（防「显示已分发、实例收不到」的分发黑洞）
  const bad = validateTargets(want);
  if (bad) return bad;

  const cur = db.listContentAssignments(type, id);
  const key = (t) => `${t.targetType}:${t.targetId}`;
  const wantSet = new Set(want.map(key));
  const curSet = new Set(cur.map(key));

  let added = 0; let removed = 0;
  for (const t of want) {
    if (!curSet.has(key(t))) {
      db.addContentAssignment(type, id, t.targetType, t.targetId);
      added += 1;
      logDispatch('assign', type, id, t, opts.operator);
    }
  }
  for (const t of cur) {
    if (!wantSet.has(key(t))) {
      db.removeContentAssignment(type, id, t.targetType, t.targetId);
      removed += 1;
      logDispatch('revoke', type, id, t, opts.operator);
    }
  }
  return { ok: true, added, removed, assignments: db.listContentAssignments(type, id) };
}

/**
 * 撤回某内容的**全部**分配（**不删实例本地内容** —— 设计说明 §4.4）。
 *
 * ⚠️ 2026-10-17：**前端入口已彻底移除**（内容列表不再提供「撤回全部」，只能按分发记录逐条撤）。
 *    保留此函数仅用于 QA 回归与内部调用；请勿在 UI 上重新暴露。
 */
function revokeAll(type, id, opts = {}) {
  if (!CONTENT_TYPES.includes(type)) return fail(400, '未知内容类型');
  const cur = db.listContentAssignments(type, id);
  db.clearContentAssignments(type, id);
  for (const t of cur) logDispatch('revoke', type, id, t, opts.operator);
  return { ok: true, removed: cur.length };
}

/**
 * 撤回**单条分发记录**（2026-10-17；前端唯一入口）。
 *
 * 由日志行反查四元组（content × target）→ 删对应的**一条** assignment → 记 revoke 日志。
 * ⚠️ 先算 `affected` 再删 assignment：撤回后该内容可能已无分配，`affectedInstances` 会返回空。
 * ⚠️ **不删实例本地内容**（设计说明 §4.4）—— 只从实例期望配置里摘除。
 */
function revokeDispatchLog(logId, opts = {}) {
  const log = db.findContentDispatchLog(logId);
  if (!log) return fail(404, '分发记录不存在');
  // 2026-10-17 · 市场下载写的是 `download` 动作 —— 与 `assign` 同属「一次分发」（用户定盘取 A），同样可撤
  if (log.action !== 'assign' && log.action !== 'download') {
    return fail(400, '只能撤回「分发」或「下载」记录（撤回产生的记录不可再撤）');
  }
  const type = log.contentType;
  const id = log.contentId;
  if (!CONTENT_TYPES.includes(type)) return fail(400, '未知内容类型');
  const t = { targetType: log.targetType, targetId: log.targetId };
  const key = (x) => `${x.targetType}:${x.targetId}`;
  if (!db.listContentAssignments(type, id).some((x) => key(x) === key(t))) {
    return fail(400, '该分发已撤回，不能重复撤回');
  }
  const affected = affectedInstances(type, id);
  db.removeContentAssignment(type, id, t.targetType, t.targetId);
  logDispatch('revoke', type, id, t, opts.operator);
  return { ok: true, removed: 1, affected };
}

/** 分发操作日志（最近 N 条；只读流水，供「分发记录」页） */
function listDispatchLogs(limit = 500) {
  return { ok: true, items: db.listContentDispatchLogs(limit) };
}

/** 某内容的分配清单 */
function listContentAssignments(type, id) {
  return db.listContentAssignments(type, id);
}

/** 目标（实例 / 分组）已分配的内容清单 */
function assignmentsOfTarget(targetType, targetId) {
  return { ok: true, assignments: db.listAssignmentsForTarget(targetType, targetId) };
}

// ---------------------------------------------------------------------------
// C5 · 推送（期望态展开）
//
// 口径：**「分配」与「推送」不是两个动作** —— 分配 = 改终端台账；推送 = 把该实例应收的内容集
// 展开写进它的期望态 `instance_configs.payload.content` 并 bump 版本，送达由既有心跳对账完成（≤60s）。
// 因此这里只负责「算」，落库由 term-api.buildConfigPayload 统一负责（避免循环依赖）。
// ---------------------------------------------------------------------------

/**
 * 目标 → 实例 id 列表。
 * · instance：直接命中（软删除的不算）
 * · group：该分组下全部实例（**分组变更后的重算就靠这里**）
 */
function targetInstanceIds(targetType, targetId) {
  if (targetType === 'instance') {
    const inst = db.findInstance(String(targetId));
    return inst && inst.status !== 'deleted' ? [String(targetId)] : [];
  }
  if (targetType === 'group') {
    return db.listInstances()
      .filter((i) => String(i.group_id || '') === String(targetId) && i.status !== 'deleted')
      .map((i) => String(i.id));
  }
  return [];
}

/**
 * 终端统一下发用的 session_id：`zhong_YYYYMMDD_<工作流编码>`（2026-10-17 用户定稿）。
 *
 * 用途：终端把工作流推送到实例时，实例侧把它落成**一条普通 task**（与用户自建无差别），
 * session_id 即用它做归属标识。⚠️ **中台侧禁止生成该格式的工作流 id**（见 build-orchestrator 的校验），
 * 否则会与终端推送来的撞车。
 */
function terminalSessionId(contentId) {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `zhong_${ymd}_${String(contentId || '')}`;
}

/** 某条内容的**受影响实例**（把它全部分配目标展开去重）—— 分配/撤回后要重算这些实例的期望态 */
function affectedInstances(contentType, contentId) {
  const rows = db.listContentAssignments(String(contentType), String(contentId));
  const set = new Set();
  for (const a of rows) for (const id of targetInstanceIds(a.targetType, a.targetId)) set.add(id);
  return [...set];
}

/**
 * 某实例的**应收内容集** —— 期望态 `payload.content` 的取值（无分配 → 三个空数组）。
 *
 * 为什么「展开落库」而不是运行时动态解析：期望态是**版本号驱动**的，只有落库才可被实例感知；
 * 且实例离线期间的分组变化也能在下次心跳补齐。
 *
 * ⚠️ 每项带 `from`（`instance:<id>` / `group:<id>`）—— 便于溯源，也为将来「退出分组时精确摘除」留口。
 */
function contentOfInstance(instanceId) {
  const inst = db.findInstance(String(instanceId));
  if (!inst || inst.status === 'deleted') return { workflows: [], skills: [], knowledgeBases: [] };

  const targets = [{ targetType: 'instance', targetId: String(instanceId) }];
  const gid = String(inst.group_id || '');
  if (gid) targets.push({ targetType: 'group', targetId: gid });

  const out = { workflows: [], skills: [], knowledgeBases: [] };
  const seen = new Set();
  for (const t of targets) {
    const from = `${t.targetType}:${t.targetId}`;
    // ⚠️ 按**目标**查分配用 listAssignmentsForTarget，别与按内容查的 listContentAssignments 混用
    for (const a of db.listAssignmentsForTarget(t.targetType, t.targetId)) {
      const key = `${a.contentType}:${a.contentId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (a.contentType === 'workflow') {
        const w = db.findContentWorkflow(a.contentId);
        // ⚠️ 2026-10-17 · 下架**不影响已下载客户**：期望态只按 assignment 展开，**不按 market_visible 过滤**
        //    → 下架的语义是「市场不再列出、不可再下载」，已下发的实例本地那份**保留**（与删除内容一致，见设计 §3.2）
        //    → 要摘除某实例本地那份，走「撤回分发」（管理员显式动作）或「删除内容行」
        if (w) {
          // sessionId：终端统一格式 zhong_年月日_编码 —— 实例侧据此落成一条普通 task（与自建无差别）
          out.workflows.push({ id: w.id, name: w.name, mode: w.mode, data: w.data, hash: w.contentHash, from, sessionId: terminalSessionId(w.id) });
        }
      } else if (a.contentType === 'skill') {
        const s = db.findContentSkill(a.contentId);
        if (s) out.skills.push({ id: s.id, name: s.name, description: s.description, content: s.content, enabled: s.enabled, hash: s.contentHash, from });
      } else if (a.contentType === 'knowledge') {
        const k = db.findContentKb(a.contentId, true);
        if (k) out.knowledgeBases.push({ id: k.id, name: k.name, description: k.description, hash: k.contentHash, docs: k.docs || [], from });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 工作流市场 · 浏览 / 下载（2026-10-17）
//
// 链路：实例中台「工作流市场」→ 实例 server 代理 → 终端这两个接口（实例 Agent 鉴权）。
// 货架 = 终端内容库里 **market_visible = 1** 的工作流（上传默认隐藏，须管理员上架）。
// 下载 = 写一条 content_assignments（与管理员分发**同一条链路**）+ 记 `download` 动作日志，
//        送达由既有心跳对账完成（≤60s）。落地后即实例自建的普通工作流，**全量可改**。
// ---------------------------------------------------------------------------

/** 市场列表上限（内容量可控；超出截断，防接口被拖爆） */
const MARKET_LIMIT = 200;

/** 取工作流描述：与用户端卡片同源（中台保存时写入 cfg.meta.desc，随上传闭包抵达终端） */
function workflowDesc(wf) {
  return String((wf && wf.data && wf.data.meta && wf.data.meta.desc) || '').trim();
}

/**
 * 市场货架列表：已上架的全部工作流（id / name / desc）+ **本实例已下载的 id 集**。
 * ⚠️ 不返回 `data` 本体（列表不需要）与 icon（icon 是固定画法，前端本地渲染）。
 * @param {string} instanceId 发起请求的实例（用于算「已下载」标记）
 */
function listMarketWorkflows(instanceId) {
  const rows = db.listMarketContentWorkflows().slice(0, MARKET_LIMIT);
  const iid = instanceId ? String(instanceId) : '';
  // 已下载 = 该实例上的**有效**分发记录（目标为实例本身或它所属分组）
  const mine = new Set();
  if (iid) {
    const inst = db.findInstance(iid);
    const targets = [{ targetType: 'instance', targetId: iid }];
    if (inst && inst.group_id) targets.push({ targetType: 'group', targetId: String(inst.group_id) });
    for (const t of targets) {
      for (const a of db.listAssignmentsForTarget(t.targetType, t.targetId)) {
        if (a.contentType === 'workflow') mine.add(String(a.contentId));
      }
    }
  }
  return {
    ok: true,
    items: rows.map((w) => ({
      id: w.id,
      name: w.name,
      desc: workflowDesc(w),
      flow: (w.data && w.data.flow) || 'full',
      updatedAt: w.updatedAt,
      downloaded: mine.has(String(w.id)),
    })),
  };
}

/**
 * 从市场下载一份工作流到实例。
 * · 内容必须**仍在货架上**（已下架 / 已删 → 400）→ 这是「下架即时生效」的落点
 * · 幂等：`content_assignments` 有 UNIQUE 约束，重复下载不报错、不重复下发
 * · 记 `download` 动作日志（operator = 实例名）—— 与管理员 `assign` 在记录页可辨
 * @returns {{ok:boolean, downloadId?:string, already?:boolean, affected?:string[], error?:string, status?:number}}
 */
function downloadFromMarket(instanceId, contentId) {
  const iid = instanceId ? String(instanceId) : '';
  if (!iid) return fail(401, '缺少实例身份');
  const inst = db.findInstance(iid);
  if (!inst || inst.status === 'deleted') return fail(404, '实例不存在或已删除');
  const wf = db.findContentWorkflow(contentId);
  // ⚠️ 两种失败要分开：不存在 = 404（调用方 id 有误）；存在但未上架 = 400（业务态拒绝）
  if (!wf) return fail(404, '工作流不存在');
  if (!wf.marketVisible) return fail(400, '该工作流已下架，无法下载');

  const key = (x) => `${x.targetType}:${x.targetId}`;
  const want = { targetType: 'instance', targetId: iid };
  const already = db.listContentAssignments('workflow', wf.id).some((x) => key(x) === key(want));
  if (!already) {
    db.addContentAssignment('workflow', wf.id, 'instance', iid);
    logDispatch('download', 'workflow', wf.id, want, inst.name || iid);
  }
  return { ok: true, already, downloadId: wf.id, affected: affectedInstances('workflow', wf.id) };
}

module.exports = {
  LIMITS, CONTENT_TYPES, TYPE_LABEL,
  stableStringify, hashOf, byteLen,
  validateUpload, ingest,
  listContent, getContent, updateContent, deleteContent,
  listGroups, saveGroup, deleteGroup, moveToGroup,
  assign, revokeDispatchLog, assignmentsOfTarget, listContentAssignments,
  // ⚠️ 2026-10-17：UI 入口已移除（只能按分发记录逐条撤），此函数仅供 QA 回归 / 内部调用
  revokeAll,
  // 批量操作（删除 / 移动分组 / 分发）—— 对齐中台批量交互
  batchDelete, batchMoveToGroup, batchAssign,
  // 工作流市场（上架 / 下架 / 浏览 / 下载）
  setContentMarketVisible, batchSetContentMarketVisible,
  listMarketWorkflows, downloadFromMarket, workflowDesc,
  // 分发操作日志（只增不改的流水）
  listDispatchLogs,
  // C5 · 推送（期望态展开）
  targetInstanceIds, affectedInstances, contentOfInstance,
  // 供推送侧复用
  wfHash, skHash, kbHash,
};
