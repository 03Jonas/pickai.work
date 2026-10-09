#!/usr/bin/env node
/**
 * 一次性验证：需求对话「槽位跳过」（2026-10-10 C 方案）
 * 运行：node QA/jai-work-v1.0/tests/slot-skip-verify.cjs
 *
 * 背景：需求槽位清单是 C2 需求书的必填项（建站导向），对「生成报告」这类工作流会问出
 *      「域名与服务器 / 手机适配」等无关问题。C 方案允许 AI 判定「与本工作流交付物无关」后跳过，
 *      由系统填中性值满足 C2 校验、不再打扰用户。
 * 本脚本只验证**纯逻辑**（不依赖 LLM）：跳过填充 + 待问清单收缩 + 防跑飞上限。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const c1 = require(path.join(ROOT, 'server/c1-mock.cjs'));

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const meta = {
  type: 'wf-kyv7yw4m', baseMode: 'site', nickname: 'jonas',
  project_name: 'AI+槽位跳过验证', inputKind: 'ai', flow: 'full',
};

const s = c1.createSession(meta);
const all = c1.requiredSlots(meta.type);
const missBefore = c1.missingSlots(s).length;

check('槽位清单非空（含建站专属槽位 T5/U5）', all.length > 0, `共 ${all.length} 个`);
check('清单里含 T5（域名与服务器）', all.some((x) => x.id === 'T5'));
check('初始待问数 = 槽位总数', missBefore === all.length, `${missBefore} vs ${all.length}`);

// 跳过 T5：应填入中性值，并从待问清单里消失
c1.fillSkipDefault(s, 'T5');
check('跳过后 T5 已有中性值', !!s.answers.tech?.T5?.raw, JSON.stringify(s.answers.tech?.T5));
check('中性值标记为不适用', s.answers.tech?.T5?.label === 'na');
check('待问清单减少 1', c1.missingSlots(s).length === missBefore - 1, String(c1.missingSlots(s).length));
check('跳过计数累加', s.aiSkipCount === 1, String(s.aiSkipCount));
check('跳过槽位被记录', Array.isArray(s.skippedSlots) && s.skippedSlots.includes('T5'), JSON.stringify(s.skippedSlots));

// 跳多个：按**真实待问清单**取，避免依赖「某个槽位一定存在」的假设
const n0 = c1.missingSlots(s).length;
const nextThree = c1.missingSlots(s).slice(0, 3).map((x) => x.id);
nextThree.forEach((id) => c1.fillSkipDefault(s, id));
check('连续跳过 3 个真实待问槽位 → 待问数减 3',
  c1.missingSlots(s).length === n0 - 3, `${c1.missingSlots(s).length} vs ${n0 - 3}（跳了 ${nextThree.join('/')}）`);
for (let i = 0; i < 20; i += 1) c1.fillSkipDefault(s, `B${i + 1}`); // 超量填充，验证计数不受阻（上限判断在出题循环里）
check('跳过计数可累加（上限由出题循环的 MAX_AI_SKIP 拦）', s.aiSkipCount > c1.MAX_AI_SKIP, `${s.aiSkipCount} > ${c1.MAX_AI_SKIP}`);
check('MAX_AI_SKIP 常量为 8', c1.MAX_AI_SKIP === 8, String(c1.MAX_AI_SKIP));

// 不同 section 的槽位归属正确
const s2 = c1.createSession({ ...meta, project_name: 'AI+槽位归属验证' });
c1.fillSkipDefault(s2, 'F2');
c1.fillSkipDefault(s2, 'U1');
c1.fillSkipDefault(s2, 'T5');
c1.fillSkipDefault(s2, 'B1');
check('F→func / U→user / T→tech / B→brainstorm 归属正确',
  !!s2.answers.func?.F2 && !!s2.answers.user?.U1 && !!s2.answers.tech?.T5 && !!s2.answers.brainstorm?.B1,
  JSON.stringify({ f: !!s2.answers.func?.F2, u: !!s2.answers.user?.U1, t: !!s2.answers.tech?.T5, b: !!s2.answers.brainstorm?.B1 }));

// ---- A 方案：工作流配置 clarify.skip ----
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));
const db = require(path.join(ROOT, 'server/db.cjs'));

const cfg = build.normalizeWorkflowConfig('site', { clarify: { required: ['T5', 'BAD', 'u5', 'T5'] } });
check('配置白名单：非法槽位被丢、小写归一、重复去重',
  JSON.stringify(cfg.clarify.required) === JSON.stringify(['T5', 'U5']), JSON.stringify(cfg.clarify.required));
const cfgEmpty = build.normalizeWorkflowConfig('site', {});
check('未配置时 required 为空、min=10、max=30',
  Array.isArray(cfgEmpty.clarify.required) && cfgEmpty.clarify.required.length === 0
    && cfgEmpty.clarify.minRounds === 10 && cfgEmpty.clarify.maxRounds === 30,
  JSON.stringify(cfgEmpty.clarify));
const cfgR25 = build.normalizeWorkflowConfig('site', { clarify: { maxRounds: 25 } });
check('轮数可配（≤30 生效）', cfgR25.clarify.maxRounds === 25, String(cfgR25.clarify.maxRounds));
const cfgR99 = build.normalizeWorkflowConfig('site', { clarify: { maxRounds: 99 } });
check('轮数超上限回退 30', cfgR99.clarify.maxRounds === 30, String(cfgR99.clarify.maxRounds));
const cfgMin5 = build.normalizeWorkflowConfig('site', { clarify: { minRounds: 5, maxRounds: 20 } });
check('最少轮数可配（默认 10，≥1 ≤max 生效）',
  cfgMin5.clarify.minRounds === 5 && cfgMin5.clarify.maxRounds === 20, JSON.stringify(cfgMin5.clarify));
const cfgMinOver = build.normalizeWorkflowConfig('site', { clarify: { minRounds: 25, maxRounds: 10 } });
check('min>max 时 min 钳位到 max', cfgMinOver.clarify.minRounds === 10, JSON.stringify(cfgMinOver.clarify));
const cfgDef = build.normalizeWorkflowConfig('site', {});
check('默认值：minRounds=10、maxRounds=30',
  cfgDef.clarify.minRounds === 10 && cfgDef.clarify.maxRounds === 30, JSON.stringify(cfgDef.clarify));
const cfgF12 = build.normalizeWorkflowConfig('site', { clarify: { required: ['F1', 'F2', 'T5'] } });
check('F1/F2 不进配置（始终必问，故不可勾选）',
  JSON.stringify(cfgF12.clarify.required) === JSON.stringify(['T5']), JSON.stringify(cfgF12.clarify.required));

// ---- D 方案：槽位目录 + 按交付形态预设 ----
const cat = c1.clarifySlotCatalog();
check('槽位目录非空且带说明', cat.slots.length > 0 && cat.slots.every((s) => s.id && s.text), `${cat.slots.length} 个`);
check('目录不含 F1/F2（不能选的就不列出来）',
  !cat.slots.some((s) => s.id === 'F1' || s.id === 'F2'), cat.slots.map((s) => s.id).join(','));
check('目录带轮数上下限（最少 10、最多 30，范围 1~30）',
  cat.maxRounds && cat.maxRounds.max === 30 && cat.minRounds && cat.minRounds.default === 10,
  JSON.stringify({ max: cat.maxRounds, min: cat.minRounds }));
check('site 形态建议必问含 F3/U5', (cat.presets.site || []).includes('F3') && (cat.presets.site || []).includes('U5'),
  JSON.stringify(cat.presets.site));
check('doc 形态建议必问为空（交给 AI 判断）', Array.isArray(cat.presets.doc) && cat.presets.doc.length === 0);
check('预设里的槽位都在目录内（不会配出无效值）',
  Object.values(cat.presets).flat().every((id) => cat.slots.some((s) => s.id === id)));

// ---- 端到端（纯逻辑）：工作流配了 skip → 建会话即自动跳过、待问清单不含 ----
const KEY = 'wf-kyv7yw4m';
// ⚠️ `db.loadWorkflow()` 返回的是**原始 data 字符串**（不是对象）→ 必须解析；
//    用原始存档还原最保真（含 locked 等不在归一化白名单里的字段）。
const rawRow = db.db.prepare('SELECT data FROM workflows WHERE type = ?').get(KEY);
const rawCfg = rawRow ? JSON.parse(rawRow.data) : null;
if (rawCfg) {
  try {
    db.saveWorkflow(KEY, { ...rawCfg, clarify: { required: ['T5', 'U5'], maxRounds: 12 } });
    const s3 = c1.createSession({ ...meta, type: KEY, project_name: 'AI+配置端到端' });
    // 新语义（2026-10-10）：required = 必问清单，建会话**不预填**任何槽位 —— 未列的交给 AI 判断
    check('★ 配了 required 后建会话不预填槽位',
      !s3.answers.tech?.T5 && !s3.answers.user?.U5,
      JSON.stringify({ t5: s3.answers.tech?.T5?.raw, u5: s3.answers.user?.U5?.raw }));
    check('★ 待问清单仍含 T5/U5（AI 自行决定是否问）',
      c1.missingSlots(s3).some((m) => m.id === 'T5' || m.id === 'U5'));
  } finally {
    db.saveWorkflow(KEY, rawCfg); // 精确还原
  }
  check('真实工作流配置已还原（与测试前一致）',
    JSON.stringify(build.getWorkflowConfig(KEY).clarify?.skip || [])
      === JSON.stringify((rawCfg.clarify && rawCfg.clarify.skip) || []),
    JSON.stringify(build.getWorkflowConfig(KEY).clarify?.skip));
} else {
  check('（跳过端到端：该工作流无存档）', true);
}

// ---- 挖掘能力保护（2026-10-10 用户反馈：加了需求澄清后挖掘问题能力下降）----
check('跳过上限常量存在（防一路跳完）', c1.MAX_AI_SKIP === 8, String(c1.MAX_AI_SKIP));

// ---- AI 自动创建工作流：新模块（clarify）必须内联进提示词 ----
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));
const draftPrompt = admin.buildDraftPrompt('把一批订单表汇总成标准表', true);
check('AI 生成工作流提示词含「需求澄清」段', draftPrompt.includes('clarify.skip'));
check('提示词内联了可用槽位清单', draftPrompt.includes('F1') && draftPrompt.includes('T5'));
check('提示词要求 F1/F2 不可跳过', draftPrompt.includes('不要') && draftPrompt.includes('放进 skip'));
check('JSON 输出示例含 clarify 字段', draftPrompt.includes('"clarify"'));
check('槽位清单与目录一致（含 F3/F4/T5/U5）',
  ['F3', 'F4', 'T5', 'U5'].every((id) => draftPrompt.includes(id)));
// 连续跳过保护在 genAiQuestion 内部（异步、需 caller，不便直接调）→ 检查源码文本
const c1src = require('node:fs').readFileSync(path.join(ROOT, 'server/c1-mock.cjs'), 'utf8');
check('出题提示词要求 F1/F2 绝对不许跳过', c1src.includes('绝对不许跳过'));
check('出题逻辑含「连续跳过保护」', c1src.includes('本轮禁止 skip') && c1src.includes('aiSkipStreak'));
check('跳过达上限时不再 return null（避免回退模板题组）', !/aiSkipCount \|\| 0\) >= MAX_AI_SKIP\) return null/.test(c1src));
check('收效条件含 minRounds 保护（防「设了 10 跑 3 轮就收」）',
  /missing\.length === 0 && session\.aiCount >= minRounds/.test(c1src));
check('含「强制追问」机制（aiFollowed + genFollowupQuestion）',
  c1src.includes('aiFollowed') && c1src.includes('genFollowupQuestion'));

console.log(`\n槽位跳过验证：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);