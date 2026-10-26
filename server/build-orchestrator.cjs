/**
 * pickai.work · S1.2 · 任务状态机 + 阶段编排器
 * 状态：DRAFTING → PRD_READY → BUILDING → TESTING → PACKAGING → READY_FOR_REVIEW → DELIVERED
 * 存储：db.cjs（SQLite）持久化 + Map 运行时缓存；重启后终态任务可查，中间态标 FAILED
 *
 * 关键设计：
 * 1. 阶段切换用 setTimeout（演示用 3-5s），不阻塞 build 真实执行
 * 2. 每个状态写日志 + 时间戳，前端轮询可见（logs 随任务 JSON 持久化，阶段粒度）
 * 3. FAILED 路径：任意阶段抛错 → 状态 = FAILED，存 error 详情
 * 4. STOPPED：用户主动停 → 杀沙箱进程
 */

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
// B-122：此处原为 `const { execFileSync } = require('node:child_process');`（沙箱 pid 归属校验用）。
// 它在本机 node runtime 下稳定 EBUSY（见硬规范/B-114），异常被 catch 吞掉 → 沙箱从未真正停掉。
// 已统一改用本文件内的 execFileAsync（异步 spawn）；**不要再把 execFileSync 加回来**。
const c3 = require('../engines/c3-build/src/index');
const { startServer } = require('../engines/c3-build/src/sandbox');
const c5 = require('../engines/c5-generate/src/index');
const c4docker = require('../engines/c4-docker/src/index');
const llm = require('./llm.cjs');

/**
 * 语言要求行 —— 样本 = **用户原话**（项目名 + 已答自由文本）。
 *
 * 与「问答型」及 `c1-mock` **同源**（统一走 `llm.langRuleLine`，判定口径单一）：
 * 输出语言只由用户输入内容决定，账号语言仅在判不出时兜底。
 * ⚠️ 传进 C5 生成 prompt（`langLine`）：产物文案（页面标题 / 正文 / 按钮）要跟用户需求同语言 ——
 *    只靠 SYSTEM_PROMPT 里那句「与需求同语言」不够，模型会跟着**中文提示词**走。
 */
function langLineOf(answerJson) {
  const parts = [String((answerJson && answerJson.meta && answerJson.meta.project_name) || '')];
  for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
    for (const [, v] of Object.entries((answerJson && answerJson[sec]) || {})) {
      if (!v) continue;
      if (v.raw) parts.push(String(v.raw));
      if (Array.isArray(v.value)) parts.push(v.value.join(' '));
    }
  }
  return llm.langRuleLine(parts.filter(Boolean).join('\n'));
}
const db = require('./db.cjs');
const testPlan = require('./test-plan.cjs'); // C9 验收测试计划（按 PRD 用例逐条检查）+ C11 产物内容合规
const contentGuard = require('./content-guard.cjs'); // M-⑧：内容合规检查前移到落盘之前（同 test-plan 的词库）
const { notifyTask } = require('./notify.cjs'); // A15 任务完成/失败通知（未配 SMTP 时静默跳过）
const { formatVersion } = require('./version.cjs'); // 交付版本号唯一口径（与中台任务列表共用）
const { ITERATE_MODE } = require('./question-bank.cjs'); // 迭代模式标识（中台「继续迭代」工作流）
const CHAT_MODE = 'chat'; // 「随便聊聊」模式标识（用户端头脑风暴入口；系统内置不可删）
const projectRepo = require('./project-repo.cjs'); // 项目仓库层（2026-10-25 仓库化）：一项目 = 一仓库，多版本 = 多 tag
const { GEN_ROOT, DELIVER_ROOT } = require('./paths.cjs'); // 产物路径统一入口（多实例隔离靠 JAI_GEN_ROOT / JAI_DELIVER_ROOT）
const artifacts = require('../engines/artifacts/index'); // 产出物注册表（v3 可配置工作流框架）
// 需求澄清槽位全集（C2 必填字段的并集）：中台配置 `clarify.skip` 时的**合法值白名单**（2026-10-10 A 方案）
const { REQUIRED_FIELDS: C2_REQUIRED_FIELDS } = require('../engines/c2-prd/src/rules');
const CLARIFY_SLOT_IDS = new Set(Object.values(C2_REQUIRED_FIELDS).flat());
require('../engines/artifacts/builtin').install(); // 装配内置生成器 / 校验器（幂等，见 engines/artifacts/builtin.js）
// html 的校验器依赖 server 层的 test-plan（引擎层不反向依赖 server）→ 在此补注册，
// 保证「注册表声明的 validator」与「实际可解析到的实现」始终一致（见 workflow-v3 / artifact-text 测试）。
artifacts.registerValidator('html', (ctx) => testPlan.runPlan(ctx.task));

// 修复循环默认上限（质量+成本双兜底，已定盘；可被工作流配置按类型覆盖，1-5）
const DEFAULT_MAX_ATTEMPTS = 3;

// ---- 工作流配置（中台「工作流」模块：模式列表 + 节点提示词/skill）----
// 配置键 = 用户端 5 个工作模式（向导第 1 步选的那个 key），一模式一份配置。
// 固定管线不可编排；非法值一律回退内置默认（配置坏了不会挂站）。
//
// 唯一产物路径 = LLM 生成（2026-09-30 定案）：
//   旧的「模板平行路径」（拷脚手架 + 占位符注入）与「生成失败兜底模板」已全部移除，
//   模板下沉为内置 Skill（builtin-tpl-*，见 builtin-skills.cjs）挂在各模式 generate 节点上，
//   作为领域知识喂给 LLM，而不是绕过 LLM 的旁路。
//   无可用 Key → 抛 NO_LLM_KEY，用户端引导去绑定自有 Key（不消耗平台兜底）。
// nodePrompts: 4 个 LLM 节点的提示词覆盖（空串=用内置；D4 语义：整体替换 system 提示词）
// nodeSkills:  4 个 LLM 节点挂载的 skill id 数组（执行时拼接注入）
const CONFIG_VERSION = 4; // v4：+ flow 工作形态（截断位）；v3 = input 输入方式 / outputs 产出物形态 / status 生命周期 / audience 可见范围
// 内置 5 模式（用户端向导初始入口）。管理员可在中台「新建工作流」派生细分领域模式（自定义 key）。
const BUILTIN_MODES = ['site', 'portal', 'tool', 'doc', 'chat'];
// 兼容别名：旧的按产品类型存的配置（content/form/booking）映射到对应模式
const LEGACY_MODE_ALIAS = { content: 'portal', form: 'tool', booking: 'tool' };
// 自定义模式 key 规则：小写字母开头，可含数字与连字符，2~24 位
const MODE_KEY_RE = /^[a-z][a-z0-9-]{1,23}$/;
// 排序：内置模式固定占 10/20/30/40/50；新建自定义模式取当前最大值 + SORT_STEP（排到末尾）
const BUILTIN_SORT = { site: 10, portal: 20, tool: 30, doc: 40, chat: 50 };
const SORT_STEP = 10;
// 模式 → 送 C2 的可生成类型（与 index.cjs /api/prd 的边界映射对齐）
const MODE_TO_C2_TYPE = { site: 'site', portal: 'portal', tool: 'tool', doc: 'portal', chat: 'site' };

// 各内置模式 LLM 生成的目标页面清单（c5 逐页生成的页数与命名权威源）
// 自定义模式可在此之外用配置里的 pages 覆盖；缺省继承其 baseMode 的这份清单
const MODE_PAGES = {
  site: ['home.html', 'about.html', 'service.html', 'contact.html', 'activity.html'],
  portal: ['home.html', 'list.html', 'detail.html'],
  tool: ['home.html', 'form.html', 'thanks.html'],
  doc: ['home.html', 'list.html', 'detail.html'],
  chat: ['home.html'],
};
const PAGE_NAME_RE = /^[a-z0-9][a-z0-9-]*\.html$/;

// 各模式默认挂载的内置模板 Skill（id 见 builtin-skills.cjs，内容=该模式页面结构与文案风格）
const MODE_TEMPLATE_SKILL = {
  site: 'builtin-tpl-site',
  portal: 'builtin-tpl-portal',
  tool: 'builtin-tpl-tool',
  doc: 'builtin-tpl-doc',
  chat: 'builtin-tpl-chat',
};

const DEFAULT_CHECKS = { content: true, placeholder: true, assets: true };
const NODE_KEYS = ['chat', 'prd', 'generate', 'fix'];

// ---- 工作形态（v4 · 2026-10-05）：流程「截断位」----
// 骨架：输入 → [澄清] → 加工 → [校验] → [确认] → [留档]，截断位决定走到哪一步为止：
//   full   全流程  ：全部走完（项目型 / 现有行为 / 默认）
//   result 到出结果 ：输入 → 澄清 → 加工 → 校验，不做验收、不留档（单次任务型：上传或填表 → 出结果）
//   answer 到回答   ：输入 → 加工，不做澄清/校验/验收/留档（问答型：基于知识库持续问答）
// ⚠️ 刻意用「1 个枚举」而非「3 个独立布尔」：布尔有 8 种组合、多数画不出对应界面；
//    枚举天然保证流程是「连续前缀」，杜绝「跳过校验却保留确认」这类无法渲染的组合。
const WORKFLOW_FLOWS = ['full', 'result', 'answer'];
const DEFAULT_FLOW = 'full';
const TEMPLATE_SKILL_IDS = new Set(Object.values(MODE_TEMPLATE_SKILL));

/** 内置模板都是站点骨架：仅项目型且允许网页交付时适用；运行时再以实际交付格式为准。 */
function allowsTemplateSkills(workflow, artifact) {
  const wf = workflow || {};
  const flow = WORKFLOW_FLOWS.includes(wf.flow) ? wf.flow : DEFAULT_FLOW;
  if (flow !== 'full') return false;
  if (artifact != null && artifact !== '') return artifact === 'html';
  return artifacts.normalizeOutputs(wf.outputs).includes('html');
}

// 可关闭的环节（v4 · 2026-10-05）：节点级细粒度开关，存 disabledNodes 数组（默认空 = 全开）。
// 判准是「关掉它，这条流程还产得出东西吗」——只有 generate 过不了这一关：
//   chat     立项澄清（关掉 = 不做需求问答，直接拿用户提供的输入开工 → 单次任务型 / 问答型）
//   prd      需求生成（关掉 = 不产出结构化需求书，加工直接吃原始输入）
//   confirm  用户确认（关掉 = 跳过人工确认，生成完直接交付）
//   probe    试跑探测（关掉 = 不做质量探测 → 问答型这种非交付型不需要）
//   package  打包交付（关掉 = 不归档 zip，结果直接给用户 → 问答型 / 直出结果的场景）
// generate 需求锁定（加工）**唯一必需**，关掉就产不出东西，因此不开放关闭；
// fix 自动修复由 maxFixAttempts 控制（0 = 不修复），故不在此列，避免双开关冲突。
const NODE_TOGGLES = ['chat', 'prd', 'confirm', 'probe', 'package'];
const defCfg = (base) => ({
  v: CONFIG_VERSION,
  baseMode: base,
  sortOrder: BUILTIN_SORT[base] ?? 1000,
  maxFixAttempts: DEFAULT_MAX_ATTEMPTS,
  checks: { ...DEFAULT_CHECKS },
  nodePrompts: { chat: '', prd: '', generate: '', fix: '' },
  nodeSkills: {
    chat: [], prd: [], fix: [],
    generate: MODE_TEMPLATE_SKILL[base] ? [MODE_TEMPLATE_SKILL[base]] : [],
  },
});
const WORKFLOW_DEFAULTS = Object.fromEntries(BUILTIN_MODES.map((m) => [m, defCfg(m)]));

// ---- 模式集（内置 5 个 + 中台新建的自定义模式） ----

/** 是否内置模式 */
function isBuiltinMode(mode) { return BUILTIN_MODES.includes(String(mode || '')); }

/** 自定义模式 key 是否合法 */
function isValidModeKey(key) { return MODE_KEY_RE.test(String(key || '')); }

/** 模式 key 归一：内置保持；旧别名映射到内置；合法自定义 key 保持；其余回退 site */
function normalizeModeKey(mode) {
  const m = String(mode || '');
  if (isBuiltinMode(m)) return m;
  if (LEGACY_MODE_ALIAS[m]) return LEGACY_MODE_ALIAS[m];
  return isValidModeKey(m) ? m : 'site';
}

/** 库里的自定义模式（排除内置与旧别名存档） */
function customModes() {
  return db.listWorkflows()
    .filter((w) => !isBuiltinMode(w.type) && !LEGACY_MODE_ALIAS[w.type])
    .map((w) => ({ mode: w.type, cfg: w.config || {}, updatedAt: w.updatedAt || null }));
}

/** 排序序号：存档里有值优先（排序会落库）；否则内置用固定档、自定义排最后 */
function sortOrderOf(mode, cfg) {
  const n = parseInt(cfg?.sortOrder, 10);
  if (Number.isFinite(n)) return n;
  return isBuiltinMode(mode) ? BUILTIN_SORT[mode] : 1000;
}

/**
 * 全部模式 = **workflows 表全部行**（系统内置仅「继续迭代」不可删；其余行均可删——删除后不复活），按 sortOrder 升序。
 * 用户端向导卡片顺序与中台工作流列表顺序的**唯一权威源**。
 * @returns {Array<{mode:string, builtin:boolean, sortOrder:number}>}  builtin 标记系统内置工作流（不可删）
 */
function allModes() {
  const list = db.listWorkflows()
    .filter((w) => !LEGACY_MODE_ALIAS[w.type]) // 旧别名存档是历史遗留，不作为独立模式
    .map((w) => ({ mode: w.type, builtin: w.type === ITERATE_MODE, sortOrder: sortOrderOf(w.type, w.config || {}) }));
  return list.sort((a, b) => a.sortOrder - b.sortOrder || String(a.mode).localeCompare(String(b.mode)));
}

/**
 * 播种系统预置工作流：**仅首次**（kv 标记 seed_workflows_v1）——
 * 只预置「继续迭代」（iterate，项目详情触发，**系统内置不可删**）。
 * ⚠️ 2026-10-14 起**不再预置「随便聊聊」（chat）**：新建中台的工作流列表里不带它（用户要求）；
 * 需要时可在中台自行新建（题组与前端卡片逻辑均保留，建回即恢复用户端头脑风暴入口）。
 * 已存在的行不动（保留管理员的修改）；**存量实例里已有的 chat 不会被自动删除**。
 */
function seedBuiltinWorkflows() {
  if (db.kvGet('seed_workflows_v1')) return;
  if (!db.loadWorkflow(ITERATE_MODE)) {
    const cfg = defCfg('site');
    cfg.meta = { ...(cfg.meta || {}), name: '继续迭代', type_name: 'iterate', desc: '对已交付项目做增量修改：先理清本轮改什么，再产出下一版' };
    cfg.sortOrder = 60;
    db.saveWorkflow(ITERATE_MODE, cfg);
  }
  db.kvSet('seed_workflows_v1', new Date().toISOString());
}

/** 新建自定义模式应分配的排序号（当前最大值 + 步长 → 排到末尾） */
function nextSortOrder() {
  const max = allModes().reduce((mx, m) => Math.max(mx, m.sortOrder), 0);
  return max + SORT_STEP;
}

/** 解析模式的「派生基础模式」：内置=自身；自定义=存档里的 baseMode（缺失回退 site） */
function resolveBaseMode(mode) {
  const m = String(mode || '');
  if (isBuiltinMode(m)) return m;
  if (LEGACY_MODE_ALIAS[m]) return LEGACY_MODE_ALIAS[m];
  const b = db.loadWorkflow(m)?.baseMode;
  return isBuiltinMode(b) ? b : 'site';
}

/**
 * 生成用的「基础模式」：迭代模式（继续迭代工作流）跟随会话携带的**原项目类型**，
 * 其余走 resolveBaseMode（内置=自身；自定义=存档 baseMode）。
 *
 * 为什么需要这层：迭代是对**已交付项目**做增量修改，产物形态与页面清单必须跟原项目一致——
 * 否则一个 portal 项目迭代一次会被当成 5 页官网重做，等于把用户的东西改坏了。
 * @param {string} mode 任务模式
 * @param {string} [baseOverride] 会话携带的原项目类型（仅迭代模式会传）
 */
function baseModeOf(mode, baseOverride) {
  if (baseOverride && isBuiltinMode(baseOverride)) return baseOverride;
  return resolveBaseMode(mode);
}

/** 该模式生成的目标页面清单：存档里的 pages 优先，否则继承基础模式的内置清单 */
function modePages(mode, baseOverride) {
  const raw = db.loadWorkflow(String(mode || ''));
  const pages = Array.isArray(raw?.pages) ? raw.pages.filter((p) => typeof p === 'string' && PAGE_NAME_RE.test(p)) : [];
  if (pages.length) return pages.slice(0, 12);
  return MODE_PAGES[baseModeOf(mode, baseOverride)] || MODE_PAGES.site;
}

/** 该模式送 C2 的可生成类型（自定义 / 迭代模式跟随其基础模式） */
function c2TypeOf(mode, baseOverride) { return MODE_TO_C2_TYPE[baseModeOf(mode, baseOverride)] || 'site'; }

/** 规范化工作流配置：未知 key 回退默认；非法值一律回退该基础模式的内置默认（配置坏了不会挂站） */
function normalizeWorkflowConfig(mode, input) {
  const key = normalizeModeKey(mode); // 内置 / 旧别名 / 合法自定义 key
  const rawBase = (input && typeof input === 'object' && isBuiltinMode(input.baseMode)) ? input.baseMode : null;
  const base = isBuiltinMode(key) ? key : (rawBase || 'site'); // 自定义模式派生自哪个内置模式
  const def = WORKFLOW_DEFAULTS[base] || WORKFLOW_DEFAULTS.site;
  const cfg = {
    v: CONFIG_VERSION,
    baseMode: base,
    sortOrder: sortOrderOf(key, input),
    maxFixAttempts: def.maxFixAttempts,
    checks: { ...def.checks },
    nodePrompts: { ...def.nodePrompts },
    nodeSkills: { chat: [], prd: [], generate: [], fix: [] },
    // B13 知识库：节点挂载的业务资料集（与 Skill 并列；注入顺序在 Skill **之后**）
    nodeKnowledge: { chat: [], prd: [], generate: [], fix: [] },
    // ---- v3 新增：可配置工作流框架的配置面（见 docs/02-技术方案/13-可配置工作流框架）----
    status: 'active',                                      // 生命周期：draft | active | disabled
    audience: { scope: 'public', groupIds: [], userIds: [] }, // 可见范围：public | group | user（15-用户分组与工作流授权；role 已废弃）
    input: {                                               // 配置面 1：输入方式
      kind: 'ai', cardSkill: null,
      accept: ['.md', '.docx', '.pdf', '.xlsx', '.csv'], multiple: false, hint: '',
    },
    outputs: [artifacts.DEFAULT_ID],                       // 配置面 4：产出物形态（多选，用户端选一种交付）
    targetPlatform: null,                                  // 仅含编译型产出物时有效（本期暂缓）
    runtime: (input && input.runtime === 'node') ? 'node' : 'static', // T11：运行时（static 静态站 / node 带后端）
    // 工作形态（v4）：截断位；默认 full = 现有全流程行为
    flow: DEFAULT_FLOW,
    // 节点级开关（v4）：被关闭的环节（默认空 = 全部开启）
    disabledNodes: [],
    // 需求澄清（2026-10-10 语义定稿）：**required = 管理员指定「必问」的槽位**；未列出的由 AI 自行判断
    //（AI 认为必要仍可问，认为无关可跳过）。F1/F2 永远必问、不进配置。
    // minRounds = 需求对话**至少问答轮数**（默认 10；未达则即使槽位都答完也继续追问，深入挖掘），
    // maxRounds = **最多**轮数（默认 30）。**都建议 1~30，缺省 10/30。**
    clarify: { required: [], minRounds: 10, maxRounds: 30 },
  };
  // 旧存档（v1：generator/fallback 时代，或更早的 content/form/booking 时代）：
  // generate 节点没有挂内置模板 skill → 迁移时补上（管理员显式保存过 v2 配置后不再补）
  //
  // ⚠️ v3 起 CONFIG_VERSION 与「迁移基线」解耦：迁移只针对 v2 之前的存档。
  // 否则升级到 v3 会把所有 v2 存档误判为旧档 → generate 节点的 skill 被意外回填（行为变化，违反"等价重构"）。
  const LEGACY_BASELINE = 2;
  const legacy = !input || typeof input !== 'object' || !(Number(input.v) >= LEGACY_BASELINE);
  if (!input || typeof input !== 'object') {
    for (const k of NODE_KEYS) cfg.nodeSkills[k] = def.nodeSkills[k].slice();
    if (base === 'doc') cfg.input.kind = 'material'; // 旧行为：doc 模式 = 上传素材
    return cfg;
  }
  const n = parseInt(input.maxFixAttempts, 10);
  if (Number.isFinite(n) && n >= 1 && n <= 5) cfg.maxFixAttempts = n;
  // 需求澄清（2026-10-10）：只接受**合法槽位 id**（白名单）+ 去重。
  // ⚠️ F1（主要用途）/ F2（核心功能）**永远必问、不进配置**（中台列表也不展示它们），重复配置会被忽略。
  // 兼容：极早期存档里的 `clarify.skip`（旧语义「不问」）一律丢弃 —— 语义已反，沿用会静默问反。
  if (input.clarify && Array.isArray(input.clarify.required)) {
    cfg.clarify.required = [...new Set(input.clarify.required
      .map((x) => String(x || '').trim().toUpperCase())
      .filter((x) => CLARIFY_SLOT_IDS.has(x) && x !== 'F1' && x !== 'F2'))].slice(0, 30);
  }
  const mr = parseInt(input.clarify && input.clarify.maxRounds, 10);
  if (Number.isFinite(mr) && mr >= 1 && mr <= 30) cfg.clarify.maxRounds = mr;
  // minRounds：兼容旧存档（没有则回退 maxRounds，再回退 10）—— 用户反馈「设了 10 跑 3 轮就收」的根本原因
  const minSrc = input.clarify && (input.clarify.minRounds ?? input.clarify.maxRounds);
  const min = parseInt(minSrc, 10);
  if (Number.isFinite(min) && min >= 1 && min <= 30) cfg.clarify.minRounds = Math.min(min, cfg.clarify.maxRounds);
  if (input.checks && typeof input.checks === 'object') {
    for (const k of Object.keys(cfg.checks)) {
      if (typeof input.checks[k] === 'boolean') cfg.checks[k] = input.checks[k];
    }
  }
  if (input.nodePrompts && typeof input.nodePrompts === 'object') {
    for (const k of NODE_KEYS) {
      if (typeof input.nodePrompts[k] === 'string') cfg.nodePrompts[k] = input.nodePrompts[k].slice(0, 20000);
    }
  }
  if (input.nodeSkills && typeof input.nodeSkills === 'object') {
    for (const k of NODE_KEYS) {
      if (Array.isArray(input.nodeSkills[k])) {
        cfg.nodeSkills[k] = input.nodeSkills[k].filter((x) => typeof x === 'string' && x.trim()).slice(0, 10);
      }
    }
  }
  // B13：节点挂载的知识库（每节点上限 5 个，防 prompt 爆炸）
  if (input.nodeKnowledge && typeof input.nodeKnowledge === 'object') {
    for (const k of NODE_KEYS) {
      if (Array.isArray(input.nodeKnowledge[k])) {
        cfg.nodeKnowledge[k] = input.nodeKnowledge[k].filter((x) => typeof x === 'string' && x.trim()).slice(0, 5);
      }
    }
  }
  // 旧存档迁移：generate 未挂任何 skill → 补该基础模式的内置模板 skill
  // （管理员显式把 generate 清空并保存 v2 后，不再回填）
  if (legacy && allowsTemplateSkills(input) && cfg.nodeSkills.generate.length === 0) {
    cfg.nodeSkills.generate = def.nodeSkills.generate.slice();
  }
  // 页面清单覆盖（自定义模式可自定义生成页；缺省继承 baseMode 的内置清单）
  if (Array.isArray(input.pages)) {
    const ps = input.pages.filter((p) => typeof p === 'string' && PAGE_NAME_RE.test(p)).slice(0, 12);
    if (ps.length) cfg.pages = ps;
  }
  // 模式文案覆盖（同步用户端向导卡片；留空字段不写入 → 由下发层回退 APP_TYPES 内置文案）
  // 白名单只保留真正会下发的字段（examples / emoji 已废弃，历史存档里的这两个键会被自动剔除）
  if (input.meta && typeof input.meta === 'object') {
    const meta = {};
    for (const k of ['name', 'desc', 'type_name']) {
      if (typeof input.meta[k] === 'string' && input.meta[k].trim()) meta[k] = input.meta[k].trim().slice(0, 200);
    }
    // 封面（2026-10-05）：仅接受站内 uploads 相对 URL（防外链注入）；空/非法不写入 → 用户端回退默认文件夹图
    const cv = String(input.meta.cover || '').trim();
    if (/^\/api\/uploads\/[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp)$/i.test(cv)) meta.cover = cv.slice(0, 200);
    if (Object.keys(meta).length) cfg.meta = meta;
  }
  // ---- v3：配置面归一化（旧存档按 baseMode 推断，保证与 v2 行为一致）----
  // 输入方式：v2 时代只有 doc 能上传文件，迁移时按 baseMode 推断，避免行为变化
  if (legacy && base === 'doc') cfg.input.kind = 'material';
  if (input.input && typeof input.input === 'object') {
    const ik = String(input.input.kind || '').trim();
    // 'qa'（系统出题）已废弃：归一化为 'ai'（AI 出题，AI 不可用时自动回退系统题组，体验只升不降）
    if (ik === 'qa') { cfg.input.kind = 'ai'; }
    if (['ai', 'card', 'material'].includes(ik)) cfg.input.kind = ik;
    if (typeof input.input.cardSkill === 'string' && input.input.cardSkill.trim()) {
      cfg.input.cardSkill = input.input.cardSkill.trim().slice(0, 64);
    }
    if (Array.isArray(input.input.accept)) {
      const acc = input.input.accept
        .filter((x) => typeof x === 'string' && /^\.[a-z0-9]{1,8}$/i.test(x.trim()))
        .map((x) => x.trim().toLowerCase())
        .slice(0, 12);
      if (acc.length) cfg.input.accept = acc;
    }
    if (typeof input.input.multiple === 'boolean') cfg.input.multiple = input.input.multiple;
    if (typeof input.input.hint === 'string') cfg.input.hint = input.input.hint.trim().slice(0, 200);
  }
  // 产出物形态：只认注册表里的合法且未暂缓的 id（非法项剔除；全空回退 html）
  if (input.outputs !== undefined) cfg.outputs = artifacts.normalizeOutputs(input.outputs);
  // 生命周期
  const st = String(input.status || '');
  if (['draft', 'active', 'disabled'].includes(st)) cfg.status = st;
  // 工作形态（v4）：截断位枚举；非法值忽略（保持默认 full = 现有行为）
  const fl = String(input.flow || '');
  if (WORKFLOW_FLOWS.includes(fl)) cfg.flow = fl;
  // 节点级开关（v4）：只收可关闭白名单内的 key，去重；非法项忽略（不会把核心环节关掉）
  if (Array.isArray(input.disabledNodes)) {
    cfg.disabledNodes = [...new Set(input.disabledNodes.filter((k) => NODE_TOGGLES.includes(k)))];
  }
  // 可见范围（15-用户分组与工作流授权）：public | group（groupIds）| user（userIds）
  // 工作流分组归属（2026-10-12）：config.wfGroupId（空 = 未分组）。⚠️ 与 audience.groupIds（可见范围=用户分组）语义不同，勿混
  if (input.wfGroupId !== undefined) {
    const gid = String(input.wfGroupId || '').trim().slice(0, 40);
    if (gid) cfg.wfGroupId = gid;
  }
  // 存量 scope='role' 已废弃 → 归一化为 public（role 只有两值，实际无人配置过）
  if (input.audience && typeof input.audience === 'object') {
    const scope = String(input.audience.scope || '');
    if (scope === 'role') { cfg.audience.scope = 'public'; }
    if (['public', 'group', 'user'].includes(scope)) {
      cfg.audience.scope = scope;
      if (scope === 'group' && Array.isArray(input.audience.groupIds)) {
        cfg.audience.groupIds = input.audience.groupIds
          .map((x) => String(x || '').trim()).filter(Boolean).slice(0, 200);
      }
      if (scope === 'user' && Array.isArray(input.audience.userIds)) {
        // user.id 是 u_xxx 字符串（非整数），此处必须按字符串归一化 —— 曾用 Number.isInteger 过滤，
        // 导致 userIds 恒被清空、「按指定用户可见」实际失效（工单自动建工作流的可见性依赖此处）
        cfg.audience.userIds = input.audience.userIds
          .map((x) => String(x || '').trim()).filter(Boolean).slice(0, 200);
      }
    }
  }
  // 目标平台（仅编译型产出物有意义；本期暂缓）
  if (typeof input.targetPlatform === 'string' && input.targetPlatform.trim()) {
    cfg.targetPlatform = input.targetPlatform.trim().slice(0, 20);
  }
  // 修正存量误挂：非项目型网页交付不带任何内置站点模板；自定义业务 Skill / 知识库保持不变。
  if (!allowsTemplateSkills(cfg)) {
    for (const k of NODE_KEYS) cfg.nodeSkills[k] = cfg.nodeSkills[k].filter((id) => !TEMPLATE_SKILL_IDS.has(id));
  }
  return cfg;
}

/** 读取某模式生效配置：库里有存档用存档（规范化合并），否则内置默认 */
function getWorkflowConfig(mode) {
  const key = normalizeModeKey(mode);
  return normalizeWorkflowConfig(key, db.loadWorkflow(key));
}

/** 工作形态判定（v4）：mode → 截断位 key；老配置缺字段一律 full（现有行为） */
function flowOf(mode) {
  const f = String(getWorkflowConfig(mode).flow || '');
  return WORKFLOW_FLOWS.includes(f) ? f : DEFAULT_FLOW;
}

/**
 * 产出物形态推导（v3）：**用户选定 > 工作流配置 outputs[0] > html**
 * 用户端向导让用户从工作流声明的 outputs 里选一种交付（见 13-可配置工作流框架 §2.4）。
 * @param {string|null} want 用户端选定的产出物 id（session.meta.output）
 * @param {object} wf 该模式的工作流配置
 * @returns {string} 合法且未暂缓的产出物 id
 */
function pickArtifact(want, wf) {
  if (artifacts.isSelectable(want)) return want;
  const outs = Array.isArray(wf?.outputs) ? wf.outputs : [];
  return outs.find((id) => artifacts.isSelectable(id)) || artifacts.DEFAULT_ID;
}

/**
    // T11：运行时形态（static / node）——由工作流配置决定；继续迭代继承原项目（meta.inheritRuntime）
 * 来源：工作流配置的 `runtime`（归一化后可能落在顶层或 config 内），默认静态。
 */
function pickRuntime(wf) {
  const r = (wf && (wf.runtime || (wf.config && wf.config.runtime))) || 'static';
  return r === 'node' ? 'node' : 'static';
}

/** 拼 LLM 节点附加块：覆盖提示词 + 挂载 skill 内容（无则空串，调用方模板保持原样） */
function llmNodeExtras(nodeKey, workflow, artifact) {
  const wf = workflow || {};
  const override = String(wf.nodePrompts?.[nodeKey] || '').trim();
  const ids = (Array.isArray(wf.nodeSkills?.[nodeKey]) ? wf.nodeSkills[nodeKey] : [])
    .filter((id) => allowsTemplateSkills(wf, artifact) || !TEMPLATE_SKILL_IDS.has(id));
  const blocks = [];
  for (const id of ids) {
    const content = db.loadSkill(id);
    if (content && content.trim()) blocks.push(content.trim());
  }
  // B13 知识库：与 Skill 并列但**注入在其后**（Skill 定「怎么做」，知识库给「依据什么」）；
  // 停用的库由 db.loadKnowledgeText 静默跳过（设计 §3.2 决策）
  const kbIds = Array.isArray(wf.nodeKnowledge?.[nodeKey]) ? wf.nodeKnowledge[nodeKey] : [];
  const knowledgeText = db.loadKnowledgeText(kbIds).join('\n\n');
  return { override, skillText: blocks.join('\n\n---\n\n'), knowledgeText };
}

// 状态常量
const STATUS = {
  ACTIVE: 'ACTIVE', // 历史状态：问答型早期用（2026-10-07 起改为创建即 DELIVERED）；存量数据仍需可显示
  DRAFTING: 'DRAFTING',
  PRD_READY: 'PRD_READY',
  BUILDING: 'BUILDING',
  TESTING: 'TESTING',
  PACKAGING: 'PACKAGING',
  READY_FOR_REVIEW: 'READY_FOR_REVIEW',
  DELIVERED: 'DELIVERED',
  FAILED: 'FAILED',
  STOPPED: 'STOPPED',
};

// 阶段定义（顺序、显示名、模拟耗时 ms）
const STAGES = [
  { key: 'BUILDING', label: '开发中', desc: '脚手架注入 + 启动沙箱', dur: 1500 },
  { key: 'TESTING', label: '测试中', desc: '资源可达性 + 页面内容检查', dur: 1200 },
  { key: 'PACKAGING', label: '交付中', desc: '按产出物交付：单文件直出 / 多文件打包', dur: 800 },
  { key: 'READY_FOR_REVIEW', label: '待验收', desc: '可在线预览，等你确认', dur: 0 },
];

// 演示节奏开关：阶段间演示等待默认开启（前端进度更自然）；
// 测试 / CI / 真实交付设 JAI_DEMO_DELAY=0 关闭，全管线提速 ~2.7s
const DEMO_DELAY = process.env.JAI_DEMO_DELAY !== '0';

// 任务存储：Map 为运行时缓存，db 为持久层（重启恢复见文件底部）
const tasks = new Map();

// ---- 构建并发闸门（生产多用户：限制同时进行的构建数，超出的排队，防打爆 CPU/内存/LLM 配额）----
// 上限可用环境变量 JAI_MAX_CONCURRENT_BUILDS 覆盖（默认 2）。
function maxConcurrent() {
  const n = parseInt(process.env.JAI_MAX_CONCURRENT_BUILDS, 10);
  return Number.isFinite(n) && n >= 1 ? n : 2;
}
let activeBuilds = 0;
const buildQueue = []; // 等待槽位的 resolve 回调
function acquireBuildSlot() {
  if (activeBuilds < maxConcurrent()) { activeBuilds++; return Promise.resolve(); }
  return new Promise((resolve) => buildQueue.push(resolve));
}
function releaseBuildSlot() {
  const next = buildQueue.shift();
  if (next) next(); // 槽位直接移交，activeBuilds 不变
  else activeBuilds = Math.max(0, activeBuilds - 1);
}

/** 写库快照（Map 与 db 双向一致） */
function persist(task) {
  db.saveTask(task);
  tasks.set(task.taskId, task);
}

/** 取任务：缓存 miss → db 惰性加载回填 */
/**
 * 问答型工作流：创建项目（2026-10-05）。聊天即交付——不走 C2/构建链路，
 * 直接建一条 DELIVERED 任务（2026-10-07 起：创建即交付）。
 * 为什么直接是终态：问答型没有构建/验收环节，「打开就能问、答完即得」，
 * 让用户在「已交付」之外再点一次确认毫无意义；acceptedAt = 创建时间 = 交付时间。
 * 聊天记录逐条存 task.qaMessages（与版本评论同模式）。
 * iterateOf 传原任务 id = 「继续迭代」→ 版本号递增，对话内容按版本区分。
 */
function createQaTask({ user, mode, projectName, description, iterateOf, typeName }) {
  if (!user || !user.id) return { ok: false, error: '未登录' };
  if (!mode || !allModes().some((x) => x.mode === mode)) return { ok: false, error: '未知工作流' };
  if (flowOf(mode) !== 'answer') return { ok: false, error: '该工作流不是问答型' };
  const name = String(projectName || '未命名').trim().slice(0, 40) || '未命名';
  const taskId = `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // 创建时间即交付时间（问答型创建即交付，startedAt / acceptedAt 用同一个值，避免两者差几毫秒）
  const createdAt = new Date().toISOString();
  const task = {
    taskId,
    sessionId: null,
    projectId: null,
    projectName: name,
    description: String(description || '').trim().slice(0, 100),
    version: computeVersion(name, user.username),
    status: STATUS.DELIVERED, // 创建即交付（问答型无构建/验收环节）
    stages: [],
    currentStage: null,
    prd: null,
    answerJson: null,
    sessionUsername: user.username,
    userId: user.id,
    mode,
    typeName: String(typeName || mode).slice(0, 40),
    artifact: null,
    runtime: null,
    material: null,
    baseMode: null,
    attempt: 0,
    buildSource: 'qa',
    prevFiles: [],
    lastErrors: [],
    workflow: null,
    c3Result: null,
    previewUrl: null,
    testReport: [],
    packagePath: null,
    packageName: null,
    error: null,
    startedAt: createdAt,
    logs: [],
    genFiles: [],
    acceptedAt: createdAt, // 创建即交付：交付时间 = 创建时间
    flow: 'answer',
    iterateOf: iterateOf || null,
    qaMessages: [],
  };
  db.saveTask(task);
  tasks.set(taskId, task);
  return { ok: true, task };
}

/**
 * 解析稳定的 projectId（2026-10-25 仓库化改造）
 *
 * 「一个仓库多个版本」的落点：projectId 必须**跨版本恒定**。
 * 改造前 projectId = `p_${taskId}`，每版都不同 → 各版本互不相干。
 *
 * 优先级：
 *   ① PRD 显式携带的 projectId（历史任务 / 中台直传，保持原行为）
 *   ② 继续迭代的原任务 projectId —— 「继续迭代」天然属于原项目，必须落回同一仓库
 *   ③ projects 表按 (owner, name) 取或建 —— 首次构建时定下，之后所有同名同用户版本复用
 *
 * @param {object} o
 * @param {object} [o.prd]
 * @param {string} o.projectName
 * @param {string} [o.owner] 归属用户名
 * @param {string} [o.iterateOf] 原任务 id（继续迭代）
 * @returns {string}
 */
function resolveProjectId({ prd, projectName, owner, iterateOf }) {
  const explicit = prd?.meta?.from?.projectId;
  if (explicit) return String(explicit);
  if (iterateOf) {
    const orig = getTaskRaw(iterateOf);
    if (orig && orig.projectId) return String(orig.projectId);
  }
  const project = db.ensureProject(projectName, owner || '');
  return project.id;
}

function getTaskRaw(taskId) {
  if (tasks.has(taskId)) return tasks.get(taskId);
  const t = db.loadTask(taskId);
  if (t) tasks.set(t.taskId, t);
  return t || null;
}

/**
 * 启动 build 任务
 * @param {Object} args
 * @param {string} args.sessionId - 前端会话 ID（用于从 server 端拿 prd + answerJson）
 * @param {Object} [args.prd] - 直接传 PRD（绕过 session 查询）
 * @param {Object} [args.answerJson] - 直接传 answerJson
 * @param {string} [args.getSession] - 取会话的函数（注入式，便于解耦）
 * @param {string} [args.sessionUsername] - 归属用户名（中台重试等「直接传 prd」的场景显式带上，
 *   否则任务无归属 → 用户端「我的项目」看不到、版本号分组错误）
 * @param {string} [args.sessionUserId] - 归属用户 id（C-2：鉴权/归属校验的权威依据，优先于用户名）
 * @returns {Promise<{taskId, status}>}
 */
async function startBuild({ sessionId, prd, answerJson, getSession, sessionUsername: ownerHint = null, sessionUserId: ownerIdHint = null }) {
  // 取 prd + answerJson（+ 登录用户名，LLM Key 解析用）
  let sessionUsername = ownerHint || null;
  let sessionUserId = ownerIdHint || null;
  let sessionOutput = null; // v3：用户在向导选定的产出物（交付格式）；继续迭代时为原项目形态
  let sessionInheritRuntime = null; // 继续迭代：继承原项目运行时（static / node）
  let sessionMaterial = null; // v3：用户上传的素材（输入方式 = 上传素材时）
  let sessionFlow = null; // 工作形态快照（full / result / answer）——写入任务，供列表按形态分流
  let sessionIterateOf = null; // 继续迭代：原任务 id → 用于把本版落回原项目的同一个仓库
  if (!prd && getSession) {
    const session = getSession(sessionId);
    if (!session) return { ok: false, error: '会话不存在' };
    // 单次任务型（result）：不产出需求书（跳过 C2），直接用收敛的 answerJson（含素材）开工
    const sFlow = flowOf(session.meta?.type || '');
    if (sFlow === 'result') {
      answerJson = answerJson || session.answerJson;
      prd = prd || null;
    } else {
      if (!session.prdResult || !session.prdResult.ok) return { ok: false, error: '需求书未生成' };
      prd = session.prdResult.prd;
    }
    answerJson = session.answerJson;
    sessionUsername = session.meta?.username || null;
    sessionUserId = session.meta?.userId || null; // C-2：归属权威依据（服务端写入）
    sessionOutput = session.meta?.output || null; // v3：产出物形态（向导选的交付格式 / 迭代继承的原项目形态）
    sessionInheritRuntime = session.meta?.inheritRuntime || null; // 迭代继承的运行时
    sessionMaterial = session.meta?.doc_text
      ? { text: session.meta.doc_text, name: session.meta.doc_name || '' }
      : null;
    sessionFlow = session.meta?.flow || null;
    sessionIterateOf = session.meta?.iterateOf || null; // 继续迭代 → 复用原项目仓库
  }
  if (!prd && flowOf(answerJson?.meta?.type || '') !== 'result') return { ok: false, error: '缺少 prd' };

  // 工作模式 = 用户端向导选的入口 key（回答字典保留原值）；无则回退产品类型
  const mode = answerJson?.meta?.type || prd?.project?.type || 'site';

  // 创建任务
  // C-2（安全 P0）：随机位从 4 位（36⁴≈168 万，可枚举）提到 12 位 hex（16¹²），
  // 与「加鉴权 + 归属校验」构成纵深防御，不替代鉴权。
  const taskId = `t_${Date.now().toString(36)}${crypto.randomBytes(6).toString('hex')}`;
  const projectName = prd?.project?.name || answerJson?.meta?.project_name || '未命名';

  // 稳定 projectId（2026-10-25 仓库化改造）——
  // 改造前这里写死 `p_${taskId}`：每版一个全新 id → 同一项目的各版本互不相干，
  //   既无法共享源码树（真增量无从谈起），也无法在磁盘上形成「一个仓库」。
  // 现在 projectId 由 projects 表决定，(归属用户 + 项目名) 唯一 → 跨版本恒定。
  // 优先级：① PRD 显式带的 projectId（历史兼容）→ ② 继续迭代的原任务 projectId
  //        → ③ 按 (owner, name) 取或建项目。
  const projectId = resolveProjectId({ prd, projectName, owner: sessionUsername, iterateOf: sessionIterateOf });

  // 同项目防互踩（B-112）：workdir 按 projectId 命名且 build 前会 rmSync 重建，
  // 同 projectId 重复构建会踩掉活跃任务的预览目录 → 有进行中/待验收任务时拒绝
  //
  // ⚠️ 仓库化后 projectId 跨版本恒定 → 这个检查必须**排除本任务自己**与「上一版已交付」的情况，
  // 否则「继续迭代」会被上一版的 READY_FOR_REVIEW 状态挡住（同项目的上一版永远处于待验收态）。
  // 真正要防的是「同一项目同时有两个构建在跑」——那才会互踩 workdir。
  const projId = projectId;
  if (projId) {
    const ACTIVE_STATUSES = [STATUS.BUILDING, STATUS.TESTING, STATUS.PACKAGING];
    for (const t of tasks.values()) {
      if (t.taskId === taskId) continue;
      if (t.projectId === projId && ACTIVE_STATUSES.includes(t.status)) {
        return { ok: false, error: `项目「${t.projectName}」已有进行中的构建（任务 ${t.taskId}，状态 ${t.status}），请先停止或验收后再构建` };
      }
    }
  }

  const task = {
    taskId,
    sessionId,
    projectId,
    projectName,
    // 交付版本号：同一 idea 名字的首版 v1.0.0，之后每版 +0.1（用于压缩包命名）
    version: computeVersion(projectName, sessionUsername),
    status: STATUS.PRD_READY,
    stages: STAGES.map((s) => ({ ...s, status: 'pending', startedAt: null, finishedAt: null })),
    currentStage: 0,
    prd,
    answerJson,
    sessionUsername,
    userId: sessionUserId || null, // C-2：任务归属用户 id（鉴权与归属校验的权威依据）
    mode, // 工作模式（site/portal/tool/doc/chat/iterate）——工作流配置与 prompt/skill 生效键
    // 工作形态快照（full / result / answer，T27）：任务落库时必须带上 ——
    // 用户端「我的项目」按它分流（单次任务型 result 的「增加版本」要走单次任务型流程，
    // 而不是「继续迭代」）。此前漏写 → 列表一律回退 'full' → 单次任务型被当成项目型。
    flow: sessionFlow || flowOf(mode),
    // 产出物形态（v3）：用户选定 > 工作流 outputs[0] > html。继续迭代时由 /api/session 注入原项目形态（meta.output）
    artifact: pickArtifact(sessionOutput, getWorkflowConfig(mode)),
    // T11：运行时形态（static 静态站 / node 带后端）——由工作流配置决定，默认静态
    runtime: (sessionInheritRuntime === 'node' || sessionInheritRuntime === 'static')
      ? sessionInheritRuntime
      : pickRuntime(getWorkflowConfig(mode)),
    // 生成用的基础模式：迭代模式跟随原项目类型（决定页面清单与送 C2 的类型），其余同 mode
    baseMode: answerJson?.meta?.baseMode || null,
    // T6：LLM 生成闭环状态（attempt=生成轮次；buildSource='llm'|'template'；prevFiles=上轮文件树）
    attempt: 1,
    buildSource: null,
    prevFiles: null,
    lastErrors: null,
    // 工作流快照：构建开始时定格，中途改配置不影响进行中的任务
    // 模式 = 用户端向导选的入口 key（answerJson.meta.type 保留原值）；未带则回退产品类型
    workflow: getWorkflowConfig(mode),
    c3Result: null,
    previewUrl: null,
    testReport: null,
    packagePath: null,
    packageName: null, // 压缩包文件名（如「我的咖啡店 v1.0.0.zip」），前端「项目文件」展示用
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    logs: [],
  };
  tasks.set(taskId, task);
  log(task, `任务创建: ${task.projectName} (${task.projectId})`);
  const wf = task.workflow;
  log(task, `工作流: 模式 ${mode}，LLM 生成，修复上限 ${wf.maxFixAttempts} 轮，领域知识包 ${(wf.nodeSkills.generate || []).length} 个`);
  db.saveTask(task); // 创建即落库

  kickPipeline(task); // 异步推进（不 await）

  return { ok: true, taskId, status: task.status };
}

/**
 * 异步推进管线（取构建槽位 → runPipeline；异常落 FAILED + 失败通知）。
 * startBuild / restartTask 共用，保证两条入口的排队与失败处理完全一致。
 */
function kickPipeline(task) {
  if (activeBuilds >= maxConcurrent() || buildQueue.length > 0) {
    log(task, `⏳ 已排队（前方 ${buildQueue.length} 个构建等待，并发上限 ${maxConcurrent()}）`);
    db.saveTask(task);
  }
  acquireBuildSlot()
    .then(() => runPipeline(task))
    .catch(async (e) => {
      log(task, `❌ 管线异常: ${e.message}`);
      task.status = STATUS.FAILED;
      task.error = e.message;
      task.errorCode = e.code || null; // NO_LLM_KEY / GEN_FAILED / TEST_FAILED / CONTENT_BLOCKED → 前端按码给引导
      task.finishedAt = new Date().toISOString();
      db.saveTask(task);
      // A15 通知：任务失败（同样尽力而为，通知本身出问题不能影响状态落库）
      try {
        const n = await notifyTask(task, 'failed');
        if (n.ok) {
          log(task, `   📧 失败通知已发送至 ${n.to}`);
          db.saveTask(task);
        }
      } catch { /* 通知是旁路，忽略 */ }
    })
    .finally(() => releaseBuildSlot());
}

/**
 * 重新发起（重试）：**就地重启同一个任务** —— 沿用同 taskId / 同版本号 / 同项目名 / 同归属，
 * 用任务自带的**原始需求**（prd / answerJson）重跑管线。
 *
 * ⚠️ 与「继续迭代」的本质区别（2026-10-11 用户明确）：
 *   · 重试 = 同一个任务重跑（**不新增版本**、不继承上一版文件）；
 *   · 继续迭代 = 新增一个版本（v+0.1）并在上一版基础上做增量修改。
 * 原先的重试走 startBuild → 每次生成**新 taskId/新版本**，看起来与继续迭代无异 → 已改为本实现。
 *
 * @param {string} taskId
 * @returns {Promise<{ok:boolean, taskId?:string, status?:string, error?:string}>}
 */
async function restartTask(taskId) {
  const id = String(taskId || '');
  const task = tasks.get(id) || db.loadTask(id);
  if (!task) return { ok: false, error: '任务不存在' };
  const isResult = flowOf(task.flow || task.answerJson?.meta?.type || '') === 'result';
  if (!task.answerJson && !task.prd) return { ok: false, error: '任务缺少需求数据（prd/answerJson），无法重试' };
  if (!task.prd && !isResult) return { ok: false, error: '任务缺少需求书（prd），无法重试' };
  // 同项目防互踩（与 startBuild 同口径 B-112）：workdir 按 projectId 共享，别的版本正在构建时不得重跑
  // ⚠️ 仓库化后 projectId 跨版本恒定 → 只拦「同时在跑」的构建（BUILDING/TESTING/PACKAGING），
  //    不再把「上一版待验收（READY_FOR_REVIEW）」算进来 —— 否则任何项目都无法重试自己的上一版。
  const projId = task.projectId;
  if (projId) {
    const ACTIVE_STATUSES = [STATUS.BUILDING, STATUS.TESTING, STATUS.PACKAGING];
    for (const t of tasks.values()) {
      if (t.taskId !== id && t.projectId === projId && ACTIVE_STATUSES.includes(t.status)) {
        return { ok: false, error: `项目「${t.projectName}」已有进行中的构建（任务 ${t.taskId}，状态 ${t.status}），请先停止或验收后再重试` };
      }
    }
  }
  // 停掉可能还活着的旧沙箱
  if (task.c3Result && task.c3Result.pidHandle) stopBuild(id);

  // 复位到初始态（保留 taskId / 版本号 / 项目名 / 归属 / 需求数据 / 工作流快照）
  task.status = STATUS.PRD_READY;
  task.currentStage = 0;
  task.stages = STAGES.map((s) => ({ ...s, status: 'pending', startedAt: null, finishedAt: null }));
  task.error = null;
  task.errorCode = null;
  task.finishedAt = null;
  task.startedAt = new Date().toISOString();
  task.attempt = 1;
  task.buildSource = null;
  task.prevFiles = null;
  task.lastErrors = null;
  task.c3Result = null;
  task.previewUrl = null;
  task.testReport = null;
  task.packagePath = null;
  task.packageName = null;
  task.logs = [];
  tasks.set(id, task);
  log(task, '🔁 重新发起（重试）：沿用原需求重跑，不新增版本');
  db.saveTask(task);

  kickPipeline(task);
  return { ok: true, taskId: id, status: task.status };
}

/** 主管线（T6：while 循环支持修复回跳 BUILDING） */
async function runPipeline(task) {
  const BUILDING_IDX = STAGES.findIndex((s) => s.key === 'BUILDING');
  let i = 0;
  while (i < STAGES.length) {
    const stage = STAGES[i];
    if (task.status === STATUS.STOPPED) return; // 用户停了
    task.status = stage.key;
    task.currentStage = i;
    if (task.stages[i].status !== 'done') {
      task.stages[i].status = 'running';
      task.stages[i].startedAt = task.stages[i].startedAt || new Date().toISOString();
    }
    log(task, `▶ 阶段 ${i + 1}/${STAGES.length}：${stage.label}（${stage.desc}）`);
    db.saveTask(task); // 阶段进入即落库（前端轮询可见 running）

    try {
      if (stage.key === 'BUILDING') {
        // T6：LLM 生成优先，失败按方案分流（修复循环 / 模板兜底）
        const built = await buildStage(task);
        task.buildSource = built.source;
        task.c3Result = built.c3Result;
        task.previewUrl = built.c3Result.previewUrl;
        log(task, `   产物: ${built.c3Result.pages.length} 个页面（来源: AI 生成），工作目录 ${built.c3Result.workdir}`);
        log(task, `   预览: ${built.c3Result.previewUrl}（build 耗时 ${built.c3Result.buildMs}ms）`);
        db.saveTask(task); // previewUrl 就绪即落库
      } else if (stage.key === 'TESTING') {
        // C9：按 PRD 用例逐条检查 + 通用质量项 + 产物内容合规（实现见 test-plan.cjs）
        const tests = await runTests(task);
        task.testReport = tests;
        // 标注为「未验证」的项（如需要后端的用例）不计入判定，只在报告里如实展示
        const ran = tests.filter((t) => !t.skipped);
        const skipped = tests.length - ran.length;
        const passed = ran.filter((t) => t.ok).length;
        log(task, `   测试 ${passed}/${ran.length} 通过${skipped ? `，另有 ${skipped} 项本版无法验证（已标注）` : ''}`);
        db.saveTask(task); // 测试报告落库

        if (passed < ran.length) {
          const fails = ran.filter((t) => !t.ok);
          const max = task.workflow?.maxFixAttempts || DEFAULT_MAX_ATTEMPTS;

          if (task.attempt < max) {
            // 修复循环：带错误上下文回 BUILDING 重新生成
            task.attempt += 1;
            task.lastErrors = collectErrors(fails);
            log(task, `   测试未全过 → 修复循环（第 ${task.attempt}/${max} 轮生成）：${fails.map((f) => f.name).join('、')}`);
            db.saveTask(task);
            await safeStopSandbox(task); // 停旧沙箱（等真的停掉，避免与新的抢端口），BUILDING 会起新的
            task.previewUrl = null;
            i = BUILDING_IDX;
            continue;
          }
          // 已无模板兜底：修复超限 = 任务失败（用户可一键重试）
          const err = new Error(`测试失败（已修复 ${max} 轮）：${fails.map((f) => f.name).join('、')}`);
          // 命中合规词库单独给错误码，前端可给更准确的引导文案
          err.code = fails.some((f) => /内容合规/.test(f.name)) ? 'CONTENT_BLOCKED' : 'TEST_FAILED';
          throw err;
        }
      } else if (stage.key === 'PACKAGING') {
        // 交付阶段（语义 = DELIVERY）：按「交付物文件数」决定形态 —— 1 个直接给，≥2 个打包
        const pkg = await deliverStage(task);
        task.packagePath = pkg.path;
        task.packageName = pkg.fileName;
        log(task, `   ${pkg.fileCount > 1 ? '产物包' : '交付物'}: ${pkg.fileName}（${pkg.sizeKB} KB）${pkg.fileCount > 1 ? `，含 ${pkg.fileCount} 个文件` : ''}`);
        db.saveTask(task); // 交付产物落库
      }
      // 阶段完成
      task.stages[i].status = 'done';
      task.stages[i].finishedAt = new Date().toISOString();
      db.saveTask(task); // 阶段完成落库
      // 阶段演示耗时（让前端进度可视化更自然；JAI_DEMO_DELAY=0 可关）
      if (DEMO_DELAY && stage.dur > 0) await sleep(stage.dur);
    } catch (e) {
      task.stages[i].status = 'failed';
      task.stages[i].finishedAt = new Date().toISOString();
      db.saveTask(task); // 阶段失败落库
      throw e;
    }
    i += 1; // while 前进（修复回跳时由 TESTING 分支显式改写 i）
  }

  task.status = STATUS.READY_FOR_REVIEW;
  task.finishedAt = new Date().toISOString();
  log(task, `✅ 全部完成，进入待验收`);
  db.saveTask(task); // 待验收终态落库

  // A15 通知：任务完成（待验收）。未配 SMTP → 静默跳过，不影响主流程
  const n = await notifyTask(task, 'ready');
  if (n.ok) {
    log(task, `   📧 完成通知已发送至 ${n.to}`);
    db.saveTask(task);
  } else if (n.error) {
    log(task, `   通知邮件发送失败：${n.error}`);
    db.saveTask(task);
  }
}

/**
 * BUILDING 阶段编排（唯一产物路径 = LLM 生成，2026-09-30 定案）
 * - 无可用 Key → 抛 NO_LLM_KEY（用户端引导绑定自有 Key，绝不消耗平台兜底）
 * - 生成期 validate 失败且未超限 → 修复循环（attempt++ 带错误上下文重试生成）
 * - 调用/解析失败、或修复超限 → 抛 GEN_FAILED（任务失败，用户可一键重试）
 * 目标页面清单由「模式」决定（MODE_PAGES），模式差异由各模式挂载的领域知识包（模板 Skill）承载。
 * @returns {Promise<{source: 'llm', c3Result: Object}>}
 */
/**
 * 交付阶段（原 PACKAGING，语义 = DELIVERY）—— 见设计文档 §7.4
 *
 * **是否打包由一条规则决定，不按产出物类型枚举**：
 *   最终交付物文件数 = 1 → 直接给该文件；≥ 2 → 打成一个 zip。
 * 好处：加新产出物时无需再判断"该不该打包"，规则自动覆盖所有形态。
 *
 * 当前（T0）：唯一产出物是 html（多文件）→ 恒走 runPackage，与改造前行为完全一致。
 */
async function deliverStage(task) {
  const art = artifacts.get(task.artifact);
  const files = Array.isArray(task.genFiles) ? task.genFiles : [];
  // 单文件产出物：直接给文件，不打包
  if (!art.multiFile && files.length === 1) {
    return singleFileDeliver({
      file: files[0], projectName: task.projectName, version: task.version, taskId: task.taskId,
    });
  }
  // 多文件产出物：打包（拷贝产物 + 写部署说明 + 提交仓库 + 纯 JS 生成真 zip）
  return runPackage({
    c3Result: task.c3Result,
    projectName: task.projectName,
    version: task.version,
    testReport: task.testReport,
    taskId: task.taskId,
    credentials: task.credentials,
    projectId: task.projectId, // 仓库化：提交到项目仓库，交付包附历史版本快照
  });
}

/**
 * 单文件交付（不打 zip）：产物直接落盘为交付物，另写一份人类可读的交付说明。
 * T2 起使用（md / json / csv / xlsx / docx / pptx 等单文件产出物）。
 */
async function singleFileDeliver({ file, projectName, version = null, taskId }) {
  const outDir = path.join(DELIVER_ROOT, String(taskId));
  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const buf = Buffer.isBuffer(file?.buffer) ? file.buffer : Buffer.from(String(file?.content || ''), 'utf8');
  const rawName = path.basename(String(file?.path || file?.name || 'output'));
  const safeName = sanitizeFileName(rawName.replace(/\.[^.]+$/, '')) + (path.extname(rawName) || '');
  const outPath = path.join(outDir, safeName);
  fs.writeFileSync(outPath, buf);

  // 交付说明是旁路（不计入交付物文件数，交付物始终只有 1 个）
  const note = [
    `# ${projectName || '交付物'} · 交付说明`, '',
    `- 交付文件：${safeName}`,
    `- 大小：${Math.max(1, Math.round(buf.length / 1024))} KB`,
    version ? `- 版本：${version}` : '',
    '', '本文件由 pickai.work 自动生成，直接使用上方交付文件即可。',
  ].filter(Boolean).join('\n');
  try { fs.writeFileSync(path.join(outDir, '交付说明.md'), note, 'utf8'); } catch { /* 旁路，忽略 */ }

  return {
    path: outPath, fileName: safeName,
    sizeKB: Math.max(1, Math.round(buf.length / 1024)), fileCount: 1,
  };
}

/**
 * 文件类产出物落盘（v3）：写到 `workdir/src`，**不起沙箱、无 previewUrl**。
 * 与 html 的 materializeLlmFiles 分开 —— 后者有 `.html` / `assets` 路径白名单与沙箱预览。
 */
function materializeFiles(task, files) {
  const t0 = Date.now();
  const wdRoot = GEN_ROOT;
  if (!fs.existsSync(wdRoot)) fs.mkdirSync(wdRoot, { recursive: true });
  const workdir = path.join(wdRoot, task.projectId);
  if (fs.existsSync(workdir)) fs.rmSync(workdir, { recursive: true, force: true });
  const srcDir = path.join(workdir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });

  for (const f of files) {
    const rel = String(f.path || '').replace(/\\/g, '/');
    // path 双保险（生成器已校验，这里防编排器直接调用时绕过）
    if (!rel || rel.includes('..') || rel.startsWith('/')) throw new Error(`生成文件 path 非法: ${rel}`);
    const dst = path.join(srcDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    // 文本类产出物给 content；二进制类（xlsx / docx / pptx）给 buffer
    fs.writeFileSync(dst, Buffer.isBuffer(f.buffer) ? f.buffer : String(f.content || ''));
  }
  return { workdir, previewUrl: null, pages: files.map((f) => f.path), buildMs: Date.now() - t0 };
}

/**
 * 文件类产出物的生成阶段（v3）：走注册表里的生成器。
 * 与 site 路径**共用同一套修复循环语义** —— 生成器返回 errors 即回炉重试，≤ maxFixAttempts 轮。
 * @param {object} task
 * @param {object} art 产出物定义（artifacts.get(task.artifact)）
 * @param {{caller:Function, wf:object, max:number}} env
 */
async function buildFileStage(task, art, { caller, wf, max, iterateCtx = '' }) {
  const gen = artifacts.getGenerator(art.generator);
  if (!gen) {
    const err = new Error(`未注册的产出物生成器：${art.generator}`);
    err.code = 'GEN_FAILED';
    throw err;
  }
  const genX = llmNodeExtras('generate', wf, art.id);
  log(task, `LLM 生成（产出物 ${art.id}，第 ${task.attempt}/${max} 轮，Key 来源 ${caller.config?.source || '?'}${genX.override ? '，已用自定义提示词' : ''}${genX.skillText ? '，已挂载领域知识包' : ''}）`);

  const r = await gen({
    artifact: art,
    // 单次任务型（result）：不注入 C2 的「站点式 PRD」（页面/数据表）——它只该按素材 + Skill 出结果，
    // 否则文档产物里会混进「站点结构与功能定义/数据表」等源文件没有的内容。
    prd: task.flow === 'result' ? null : task.prd,
    flow: task.flow || 'full',
    answerJson: task.answerJson,
    caller,
    config: wf,
    skillText: genX.skillText + (iterateCtx || ''),
    errors: task.lastErrors || [],
    attempt: task.attempt,
    prevFiles: task.prevFiles || [],
    material: task.material || null,
  });

  if (r.ok) {
    const c3Result = materializeFiles(task, r.files);
    task.genFiles = r.files;   // 交付阶段据此判断"单文件直给 / 多文件打包"
    task.prevFiles = r.files;  // 留给下一轮修复合并
    task.lastErrors = null;
    log(task, `   生成完成: ${r.files.length} 个文件${r.summary ? `（${r.summary}）` : ''}`);
    return { source: 'llm', c3Result };
  }

  task.lastErrors = r.errors || null;
  log(task, `   生成未通过（${r.stage || 'gen'}）：${r.error}`);
  // 解析 / 校验类失败可修复（与 c5 的 stage 语义一致）→ 回炉重试
  if ((r.stage === 'validate' || r.stage === 'parse') && task.attempt < max) {
    task.attempt += 1;
    return buildFileStage(task, art, { caller, wf, max, iterateCtx });
  }
  const err = new Error(`AI 生成失败（${r.stage || 'gen'}）：${r.error}`);
  err.code = 'GEN_FAILED';
  throw err;
}

/**
 * 取增量生成的基线文件树（2026-10-25 仓库化改造）
 *
 * 真增量的前提是「模型看得到上一版的真实代码」。
 * 基线来源：
 *   ① 项目仓库的最新一版（跨版本共享的源码树 → 上一版的完整文件）
 *   ② 本任务的上一轮产物（修复循环内，attempt>1 时用）
 *
 * 只在「继续迭代」时启用 —— 首次构建没有上一版，走标准生成路径。
 *
 * @param {object} task
 * @returns {Promise<Array<{path:string, content:string}>>}
 */
async function loadIncrementBase(task) {
  const isIterate = (task.mode || task.answerJson?.meta?.type) === ITERATE_MODE;
  if (!isIterate) return [];
  // 修复轮优先用本任务上一轮的结果（更贴近当前上下文）
  if (task.attempt > 1 && Array.isArray(task.prevFiles) && task.prevFiles.length) {
    return task.prevFiles;
  }
  if (!task.projectId) return [];
  try {
    const files = await projectRepo.latestFiles(task.projectId);
    if (!files.length) return [];
    // 仓库里存的是完整工程树（含 src/pages/** 布局），转成生成引擎认的相对路径
    return files
      .filter((f) => f.path.startsWith('src/pages/'))
      .map((f) => ({
        path: f.path.slice('src/pages/'.length),
        content: f.content.toString('utf8'),
      }));
  } catch {
    return [];
  }
}

/**
 * 取本轮改动说明（用户原话）
 *
 * I2「具体怎么改」是自由文本，被 c1-mock 合并进 answerJson.func.F2.raw（带「（本轮迭代 — …）」前缀）。
 * 这里优先取该前缀里的原始描述；取不到就退回整个 F2.raw。
 *
 * @param {object} task
 * @returns {string}
 */
function iterateChangeNote(task) {
  const aj = task.answerJson || {};
  const f2 = aj.func && aj.func.F2;
  const raw = String((f2 && f2.raw) || '').trim();
  if (!raw) return '';
  const m = raw.match(/（本轮迭代\s*—\s*([^）]*)）/);
  if (m && m[1]) return m[1].trim();
  return raw;
}

async function buildStage(task) {
  const mode = task.mode || task.answerJson?.meta?.type || task.prd?.project?.type || 'site';
  // 产出物（v3）：任务创建时按工作流 outputs 快照；缺省 html（保持改造前行为不变）
  if (!task.artifact) task.artifact = artifacts.DEFAULT_ID;
  const wf = task.workflow || getWorkflowConfig(mode);
  // 继续迭代（内容层）：交付格式已由 meta.output 继承（工程层）；这里把「原项目现状」注入生成上下文，
  // 让模型知道原项目长什么样、本轮只改用户指定的部分，其余保持与原项目一致。
  const iterateNote = mode === ITERATE_MODE ? String((task.answerJson && task.answerJson.meta && task.answerJson.meta.iterateNote) || '').trim() : '';
  const iterateCtx = iterateNote
    ? [
      '',
      '## 原项目现状（本轮交付格式与原项目一致；只修改用户本轮指定的部分，其余保持与原项目相同）',
      iterateNote,
    ].join('\n')
    : '';
  const max = wf.maxFixAttempts || DEFAULT_MAX_ATTEMPTS;
  const caller = resolveLlmCaller(task);

  if (!caller) {
    const err = new Error('未检测到可用的 AI 模型 Key。pickai.work 的成品由 AI 现场生成，请先绑定你自己的 API Key 再开始构建');
    err.code = 'NO_LLM_KEY';
    throw err;
  }

  // ---- 真增量基线（2026-10-25 仓库化改造）----
  // 改造前「继续迭代」是照 PRD 摘要**重新生成一遍** → 每版都是全量重写，版本之间没有真实差异。
  // 现在从项目仓库取**上一版的完整文件树**作为基线，让模型在原代码上做增量修改。
  // 基线来源优先级：① 仓库最新一版（跨版本共享的源码树）→ ② 本任务上一轮产物（修复循环内）。
  const baseFiles = await loadIncrementBase(task);
  const changeNote = iterateChangeNote(task);
  const incremental = baseFiles.length > 0;

  // ---- v3 产出物分流：非 html 的产出物走注册表生成器（文件类，不起沙箱）----
  const art = artifacts.get(task.artifact);
  if (art.generator !== 'site') {
    return buildFileStage(task, art, { caller, wf, max, iterateCtx });
  }

  // 节点级提示词覆盖 + skill 挂载（生成节点 / 修复节点分别取）
  const genX = llmNodeExtras('generate', wf, art.id);
  const fixX = llmNodeExtras('fix', wf, art.id);
  const pages = modePages(mode, task.baseMode);
  // 演示账号凭据（硬规则：「admin + 随机 8 位密码」，规范见 02-原型说明/流程内核 §3.3）
  // 同一任务全程复用一份（修复轮不换密码，避免产物里新旧密码并存）；密码由平台生成后下发，不让 LLM 自己编。
  if (!task.draftCredentials) task.draftCredentials = c5.makeCredentials();
  const cred = task.draftCredentials;

  // ---- 真增量分支（2026-10-25 仓库化改造）----
  // 有基线（上版真实代码）→ 走增量生成：模型在原代码上改，而不是照 PRD 重写一遍。
  if (incremental) {
    log(task, `增量生成（模式 ${mode}，第 ${task.attempt}/${max} 轮，基线 ${baseFiles.length} 个文件 / ${baseFiles.reduce((n, f) => n + f.content.length, 0)} 字符）`);
    const inc = await c5.generateIncrement({
      prd: task.flow === 'result' ? null : task.prd,
      answerJson: task.answerJson,
      caller,
      mode,
      baseFiles,
      changeNote,
      pages,
      attempt: task.attempt,
      errors: task.lastErrors || [],
      prompts: { generate: genX.override, fix: fixX.override },
      skillTexts: { generate: genX.skillText, fix: fixX.skillText },
      knowledgeTexts: { generate: genX.knowledgeText, fix: fixX.knowledgeText },
      credentials: cred,
      runtime: task.runtime || 'static',
      langLine: langLineOf(task.answerJson),
    });
    if (inc.ok) {
      const c3Result = await materializeLlmFiles(task, inc.files);
      task.prevFiles = inc.files; // 留给下一轮修复合并
      task.lastErrors = null;
      if (c5.detectCredentialUse(inc.files, cred)) {
        task.credentials = { username: cred.username, password: cred.password };
      }
      log(task, `   增量完成: ${inc.files.length} 个文件${inc.summary ? `（${inc.summary}）` : ''}`);
      return { source: 'llm-increment', c3Result };
    }
    task.lastErrors = inc.errors || null;
    log(task, `   增量生成未通过（${inc.stage}）：${inc.error}`);
    if (inc.stage === 'validate' && task.attempt < max) {
      task.attempt += 1;
      return buildStage(task);
    }
    const err = new Error(`AI 增量生成失败（${inc.stage}）：${inc.error}`);
    err.code = 'GEN_FAILED';
    throw err;
  }

  log(task, `LLM 生成（模式 ${mode}，第 ${task.attempt}/${max} 轮，目标 ${pages.length} 页，Key 来源 ${caller.config?.source || '?'}${genX.override ? '，已用自定义提示词' : ''}${genX.skillText ? '，已挂载领域知识包' : ''}）`);
  const gen = await c5.generate({
    prd: task.flow === 'result' ? null : task.prd,
    answerJson: task.answerJson,
    caller,
    mode,
    // 语言要求：产物文案必须与**用户输入语言**一致（判定口径同问答型）
    langLine: langLineOf(task.answerJson),
    // 注（2026-10-02）：原 scaffoldMode（取基础模式脚手架做 few-shot 锚点）已随脚手架机制移除
    pages,
    attempt: task.attempt,
    errors: task.lastErrors || [],
    prevFiles: task.prevFiles || [],
    prompts: { generate: genX.override, fix: fixX.override },
    skillTexts: { generate: genX.skillText, fix: fixX.skillText },
    knowledgeTexts: { generate: genX.knowledgeText + iterateCtx, fix: fixX.knowledgeText + iterateCtx }, // B13：知识库注入 + 继续迭代的原项目现状
    credentials: cred, // 产物涉及账号时强制使用（账号 admin / 密码 cred.password）
    runtime: task.runtime || 'static', // T11：带后端产物时生成 package.json + server.js
  });
  if (gen.ok) {
    const c3Result = await materializeLlmFiles(task, gen.files);
    task.prevFiles = gen.files; // 留给下一轮修复合并
    task.lastErrors = null;
    // 产物真的用到了下发密码 → 记入任务（供交付包与界面展示）；没用到则不展示，避免噪声
    if (c5.detectCredentialUse(gen.files, cred)) {
      task.credentials = { username: cred.username, password: cred.password };
      log(task, `   产物含账号体系 → 演示账号：${cred.username} / ${cred.password}（已记入交付说明）`);
    }
    log(task, `   LLM 生成完成: ${gen.files.length} 个文件${gen.summary ? `（${gen.summary}）` : ''}`);
    return { source: 'llm', c3Result };
  }
  task.lastErrors = gen.errors || null;
  log(task, `   LLM 生成未通过（${gen.stage}）：${gen.error}`);
  if (gen.stage === 'validate' && task.attempt < max) {
    // 生成期校验失败 → 立即修复重试（不用等试跑）
    task.attempt += 1;
    return buildStage(task);
  }
  // 已无模板兜底 → 生成失败即任务失败
  const err = new Error(`AI 生成失败（${gen.stage}）：${gen.error}`);
  err.code = 'GEN_FAILED';
  throw err;
}

/**
 * LLM caller 解析（D5 定盘）：
 * - 用户端构建：仅用该用户自己的 BYOK（byokOnly），无 Key → null → 走模板路径，绝不消耗平台兜底 Key
 * - 中台试跑（task.viaConsole）：caller=null + allowPlatform → 用平台 model_configs 兜底模型
 */
let llmCallerResolver = null; // 测试注入点（QA 闭环测试用 mock；生产恒为 null）
function resolveLlmCaller(task) {
  if (llmCallerResolver) return llmCallerResolver(task);
  try {
    if (task && task.viaConsole) return llm.makeCaller(null); // 中台试跑：平台兜底
    const u = task.sessionUsername ? db.findUserByUsername(task.sessionUsername) : null;
    return llm.makeCaller(u ? u.id : null, { byokOnly: true });
  } catch {
    return null;
  }
}

/** LLM 生成文件树 → 落盘 workdir + 起 C4 沙箱（产物结构对齐 c3Result，供 runTests/runPackage/stopBuild 复用） */
async function materializeLlmFiles(task, files) {
  const t0 = Date.now();
  // path 双保险（c5 validateFileTree 已校验，这里防编排器直接调用时的绕过）
  // T11：node 运行时额外放行 package.json / server.js（与 c5 围栏保持一致）
  const PATH_RE = task.runtime === 'node'
    ? /^([a-z0-9][a-z0-9-]*\.html|assets\/[a-z0-9][a-z0-9-]*\.(css|js)|package\.json|server\.js)$/
    : /^([a-z0-9][a-z0-9-]*\.html|assets\/[a-z0-9][a-z0-9-]*\.(css|js))$/;
  for (const f of files) {
    if (!PATH_RE.test(f.path) || f.path.includes('..')) throw new Error(`生成文件 path 非法: ${f.path}`);
  }

  // M-⑧（2026-10-07）：内容合规检查**前移到写盘之前**。
  // 原先由 test-plan 在「产物已落盘 + 已起沙箱」之后扫描 → 命中 block 级词时文件已躺在磁盘上，
  // 违背「违规内容不落盘」的合规要求。这里先扫，命中直接抛错（不落盘、不起沙箱），
  // 由上层按生成失败处理（触发自修复重生成）。
  const guardText = files.map((f) => String(f.content || '')).join('\n');
  const guard = contentGuard.scanText(guardText);
  if (guard.level === 'block') {
    const hit = guard.hits.find((h) => h.level === 'block') || guard.hits[0];
    throw new Error(`生成内容未通过合规检查：出现违规词「${hit.word}」（${hit.category || '未分类'}）`);
  }

  const wdRoot = GEN_ROOT;
  if (!fs.existsSync(wdRoot)) fs.mkdirSync(wdRoot, { recursive: true });
  const workdir = path.join(wdRoot, task.projectId);
  if (fs.existsSync(workdir)) fs.rmSync(workdir, { recursive: true, force: true });
  const pagesDir = path.join(workdir, 'src', 'pages');
  fs.mkdirSync(path.join(pagesDir, 'assets'), { recursive: true });

  for (const f of files) {
    const dst = path.join(pagesDir, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, f.content, 'utf8');
  }
  // 极简 README（runPackage 会拷贝）
  fs.writeFileSync(path.join(workdir, 'README.md'), [
    `# ${task.projectName}`,
    '',
    task.runtime === 'node'
      ? '由 pickai.work AI 生成引擎（c5）自动生成。带后端应用：进入 `src/pages` 执行 `npm install && npm start` 即可启动（默认端口 3000，可用环境变量 PORT 覆盖）。'
      : '由 pickai.work AI 生成引擎（c5）自动生成。把 `src/pages` 目录部署到任意静态服务器即可，入口 `home.html`。',
    `生成时间：${new Date().toISOString()}`,
    '',
  ].join('\n'), 'utf8');

  const server = await startSandboxFor(pagesDir, task.projectId, task.runtime || 'static');
  const pageFiles = files.filter((f) => f.path.endsWith('.html')).map((f) => path.join(pagesDir, f.path));
  return {
    ok: true,
    projectId: task.projectId,
    workdir,
    previewUrl: `http://localhost:${server.port}`,
    port: server.port,
    pages: pageFiles,
    files: files.length,
    pidHandle: server.pidHandle,
    startedAt: new Date().toISOString(),
    buildMs: Date.now() - t0,
  };
}

/**
 * T10：LLM 产物沙箱自动选型（不可信代码优先容器隔离）
 * Docker daemon 就绪 → c4 容器（nginx:alpine 只读挂载 + 资源限制 + 超时回收）；
 * 不可用/启动失败 → 回退简式沙箱（c4 spawn 静态 server）。
 * 模板路径不受影响（受信任产物，永远走简式沙箱，快）。
 */
async function startSandboxFor(pagesDir, projectId, runtime = 'static') {
  const isNode = runtime === 'node';
  try {
    if (await c4docker.isDockerAvailable()) {
      await c4docker.cleanupOrphans(); // 启动前清孤儿容器（对齐简式沙箱清孤儿思路）
      if (await c4docker.ensureImage(isNode ? c4docker.NODE_IMAGE : undefined)) {
        const c = await c4docker.startContainer({ workdir: pagesDir, projectId, runtime });
        if (c.ok) {
          return { port: c.port, pidHandle: c.pidHandle, sandboxType: 'docker' };
        }
        if (isNode) throw new Error(`带后端产物需要容器沙箱：${c.error}`);
        console.warn(`[build] 容器沙箱启动失败，回退简式沙箱: ${c.error}`);
      } else {
        if (isNode) throw new Error('带后端产物需要容器沙箱：node 镜像不可用');
        console.warn('[build] 镜像不可用，回退简式沙箱');
      }
    } else if (isNode) {
      throw new Error('带后端产物需要 Docker 容器沙箱（当前 Docker 不可用）');
    }
  } catch (e) {
    // T11：node 模式不降级 —— 简式沙箱是静态 http server，跑不了 server.js
    if (isNode) throw e;
    console.warn(`[build] Docker 探测异常，回退简式沙箱: ${e.message}`);
  }
  const server = await startServer({ workdir: pagesDir });
  return { port: server.port, pidHandle: server.pid, sandboxType: 'simple' };
}

/** 测试报告 → 错误对象（修复 prompt 消费格式：{type,file,message}） */
function collectErrors(tests) {
  return tests.filter((t) => !t.ok).map((t) => {
    const m = /^(.+?\.html) (.+)$/.exec(t.name); // "home.html HTTP 200" → file=home.html
    const file = m ? m[1] : '-';
    let type = 'HTTP';
    if (/占位符/.test(t.name)) type = 'PLACEHOLDER';
    else if (/非空|白屏/.test(t.name)) type = 'EMPTY';
    else if (/assets|资源/.test(t.name)) type = 'REFERENCE';
    return { type, file, message: `${t.name}：${t.detail || '未通过'}` };
  });
}

/**
 * 验收测试（C9）：按 PRD 用例逐条检查 + 通用质量项 + 产物内容合规
 * 实现见 test-plan.cjs（本函数只做委托，便于测试注入替换）
 */
async function runTests(task) {
  const art = artifacts.get(task.artifact);
  // 按产出物分派到注册表里的校验器（html → test-plan，其余 → 结构校验器）
  const fn = artifacts.getValidator(art.validator);
  if (!fn) return testPlan.runPlan(task); // 兜底（不应发生：注册表与实现成对）
  const checks = await fn({ files: task.genFiles || [], artifact: art, prd: task.prd, task });
  // 与 test-plan 返回形状对齐：{ name, ok, detail, skipped?, level?, source? }
  // ⚠️ level/source 必须一起带上，否则前端拿不到分级（此前被这里丢掉，报告一律显示 undefined）
  return (checks || []).map((c) => ({
    name: c.name,
    ok: !!c.ok,
    detail: c.detail || '',
    skipped: !!c.skipped,
    ...(c.level ? { level: c.level } : {}),
    ...(c.source ? { source: c.source } : {}),
  }));
}

/**
 * 交付版本号推导（用户需求 2026-10-01）：
 * 同一「idea 名字」的**每次任务** = 一个版本 —— 首版 v1.0.0，此后每版 +0.1（v1.1.0 / v1.2.0 …），
 * 按十进制进位（v1.9.0 之后是 v2.0.0）。版本按「名字 + 归属用户」计数，同名不同用户互不干扰。
 * 口径实现见 server/version.cjs（中台任务列表补算历史任务时共用，避免两处漂移）。
 * @param {string} projectName idea 名字
 * @param {string} [username] 归属用户
 * @returns {string} 形如 v1.0.0
 */
function computeVersion(projectName, username) {
  const seq = db.countTasksByName(projectName || '未命名', username) + 1; // 本次是第几版
  return formatVersion(seq);
}

/** 文件名安全化：替换 Windows/Unix 非法字符、压缩空白、去掉结尾点/空格（供 zip 命名） */
function sanitizeFileName(name) {
  const cleaned = String(name || '未命名')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return (cleaned || '未命名').slice(0, 80);
}

/**
 * 打包：拷贝 workdir 产物到 pkgDir + 写 DEPLOY.md + 纯 JS（jszip）生成 zip
 *
 * 仓库化改造（2026-10-25）：交付包结构从「扁平的一版源码」升级为**仓库多版本形态**：
 *   <项目名>/
 *     ├── src/            ← 当前版本（工作区）
 *     ├── DEPLOY.md       ← 当前版本部署说明
 *     ├── RELEASES.md     ← 版本清单（版本号 / 时间 / commit / 变更摘要）
 *     ├── README.md
 *     └── versions/       ← 历史版本快照（每版一个目录，不含 .git）
 *         ├── v1.0.0/
 *         └── v1.1.0/
 * 服务器端仍保留完整 git 历史（可 diff / 可回滚），但**交付包不带 .git**（用户要的是干净源码）。
 *
 * @param {Object} args
 * @param {Object} args.c3Result - C3 build 返回值（含 workdir/previewUrl/buildMs）
 * @param {string} args.projectName - 项目名（用于 DEPLOY.md 标题 + zip 命名）
 * @param {string} [args.version] - 交付版本号（如 v1.0.0）；缺省则不加版本后缀（兼容旧调用）
 * @param {Array}  args.testReport - 测试报告（嵌入 DEPLOY.md）
 * @param {string} args.taskId - 任务 ID（用于内部工作目录命名）
 * @param {{username:string, password:string}} [args.credentials] - 产物演示账号（含账号体系时才有）
 * @param {string} [args.projectId] - 项目 ID（仓库化：有则提交到仓库并附历史版本快照）
 * @returns {Promise<{path: string, fileName: string, sizeKB: number, fileCount: number, pkgDir: string}>}
 */
async function runPackage({ c3Result, projectName, version = null, testReport, taskId, credentials = null, projectId = null }) {
  const workdir = c3Result.workdir;
  const previewUrl = c3Result.previewUrl;
  const buildMs = c3Result.buildMs;

  // 交付压缩包命名：<idea 名字> <版本号>.zip（如「我的咖啡店 v1.0.0.zip」）；
  // 无版本时退回旧命名 <taskId>_package.zip（兼容 QA / 旧调用）
  const fileName = version
    ? `${sanitizeFileName(projectName)} ${version}.zip`
    : `${taskId}_package.zip`;

  // 0) 仓库化：先把本版产物提交进项目仓库（commit + tag）——
  //    交付包里的「历史版本快照」与 RELEASES.md 都从这里取，git 历史是唯一真源。
  let repoInfo = null;
  if (projectId && version) {
    repoInfo = await commitToRepo({ projectId, workdir, version, projectName });
  }

  // 1) 准备解压目录（内部用 taskId 命名，与对外的 zip 文件名解耦）
  //    ⚠️ 必须落在 DELIVER_ROOT 下 —— GC 只扫 <deliverRoot>/<taskId>/，
  //    放别处（如 GEN_ROOT）就永远不会被回收，磁盘只涨不落。
  const pkgDir = path.join(DELIVER_ROOT, String(taskId), '_package');
  // 旧的可能残留先清掉
  if (fs.existsSync(pkgDir)) fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(pkgDir, { recursive: true });

  // 2) 拷贝 workdir/src（整个静态站点）
  copyDir(path.join(workdir, 'src'), path.join(pkgDir, 'src'));

  // 3) 拷贝脚手架的 package.json（如果有）+ README（如果有）
  for (const f of ['package.json', 'README.md']) {
    const src = path.join(workdir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(pkgDir, f));
  }

  // 3.5) 仓库化：历史版本快照（versions/<tag>/）+ 版本清单（RELEASES.md）
  if (repoInfo) {
    await writeVersionSnapshots(pkgDir, projectId, version);
    fs.writeFileSync(path.join(pkgDir, 'RELEASES.md'), buildReleasesMd(projectName, repoInfo), 'utf8');
  }

  // 4) 写 DEPLOY.md
  const tests = (testReport || []).map((t) => `- ${t.ok ? '✅' : '❌'} ${t.name}：${t.detail}`).join('\n');
  const deployDoc = `# ${projectName} · 交付说明

## 预览
- URL: ${previewUrl}
- 构建耗时: ${buildMs}ms

## 产物
- 入口: src/pages/home.html
- 资源: src/pages/assets/
${repoInfo ? `- 版本: ${version}（commit ${String(repoInfo.oid || '').slice(0, 8)}）
- 历史版本: versions/ 目录下每版一个目录（不含 .git，服务器端保留完整 git 历史）` : ''}
${credentials ? `
## 演示账号（本项目含登录/账号体系）
- 用户名：\`${credentials.username}\`
- 密码：\`${credentials.password}\`
- 说明：由平台随机生成；上线后请立即在后台修改，不要把此说明文件一起发布到公网
` : ''}
## 部署
1. 解压 \`${fileName}\` 到任意目录
2. 把 \`src/pages\` 目录部署到任意静态服务器（Nginx / Apache / CDN / 对象存储 / 宝塔均可）
3. 默认首页设为 \`home.html\`
4. 详情见 README.md
${repoInfo ? '5. 需要回退到历史版本时，把 \`versions/<版本号>\` 目录下的内容覆盖到 \`src/\` 即可' : ''}

## 测试报告
${tests || '- 未运行测试'}

---
由 pickai.work 自动生成 · ${new Date().toISOString()}
`;
  fs.writeFileSync(path.join(pkgDir, 'DEPLOY.md'), deployDoc, 'utf8');

  // 5) 统计解压目录文件数 + 总大小
  let fileCount = 0;
  let totalBytes = 0;
  for (const fp of walkAllFiles(pkgDir)) {
    fileCount += 1;
    totalBytes += fs.statSync(fp).size;
  }
  const sizeKB = Math.round(totalBytes / 1024 * 100) / 100;

  // 6) 生成真 zip —— **纯 JS（jszip），三平台同一条路径**，不 spawn 任何外部进程。
  //    历史实现：Windows 走 PowerShell Compress-Archive、Linux/macOS 走系统 `zip` 命令，两个坑：
  //    ① 容器基镜像（node:22-alpine）与最小化 Ubuntu **不带 zip 二进制** → `spawn zip ENOENT`
  //       （2026-10-17 实测）；补 `apt install zip` 治不了容器（alpine 连 apt 都没有）；
  //    ② PowerShell 分支在本机 runtime 下偶发 EBUSY（B-114），得靠退避重试兜。
  //    jszip 是 pptxgenjs 的传递依赖（随 server 依赖一起装好），解析口径与
  //    engines/artifacts/validators/pptx.js 的 loadDep 一致 —— 不新增依赖、不改安装步骤。
  //    ⚠️ 别再退回外部命令（含 Compress-Archive）——「产物交付」是最不该依赖宿主环境的环节。
  const zipPath = path.join(DELIVER_ROOT, String(taskId), fileName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const entryCount = await writeZipFromDir(pkgDir, zipPath);
  if (entryCount !== fileCount) {
    throw new Error(`zip 条目数与文件数不一致（${entryCount} ≠ ${fileCount}）: ${zipPath}`);
  }
  if (!fs.existsSync(zipPath)) {
    throw new Error(`zip 文件未生成: ${zipPath}`);
  }

  // 7) 清理解压目录（zip 已生成，源不需要保留）
  fs.rmSync(pkgDir, { recursive: true, force: true });

  const zipSizeKB = Math.round(fs.statSync(zipPath).size / 1024 * 100) / 100;
  return { path: zipPath, fileName, sizeKB: zipSizeKB, fileCount, pkgDir, repo: repoInfo };
}

/**
 * 把本版产物提交进项目仓库（commit + tag）
 *
 * 仓库工作区 = 本版的完整产物（src/ + package.json + README.md）。
 * 与 GitHub 上的「一仓库多 tag」同构 —— 每个版本一个 commit + 一个 tag。
 *
 * @param {object} o
 * @param {string} o.projectId
 * @param {string} o.workdir 产物工作目录
 * @param {string} o.version 版本号（tag 名）
 * @param {string} o.projectName
 * @returns {Promise<{oid:string, tag:string, versions:Array}|null>}
 */
async function commitToRepo({ projectId, workdir, version, projectName }) {
  try {
    // 收集产物文件（相对仓库根：src/** 与根级配置）
    const files = [];
    for (const rel of ['src', 'package.json', 'README.md']) {
      const abs = path.join(workdir, rel);
      if (!fs.existsSync(abs)) continue;
      const st = fs.statSync(abs);
      if (st.isDirectory()) {
        for (const fp of walkAllFiles(abs)) {
          files.push({
            path: path.relative(workdir, fp).split(path.sep).join('/'),
            content: fs.readFileSync(fp),
          });
        }
      } else {
        files.push({ path: rel, content: fs.readFileSync(abs) });
      }
    }
    if (!files.length) return null;

    // 清掉上一版遗留的、不在本版产物里的文件（避免仓库里堆积已删文件）
    const repoDir = projectRepo.repoDirOf(projectId);
    await projectRepo.ensureRepo(projectId);
    pruneRepoWorktree(repoDir, files);

    await projectRepo.writeFiles(projectId, files);
    const c = await projectRepo.commitVersion(projectId, {
      version,
      message: `发布 ${version} · ${projectName}`,
    });
    const versions = await projectRepo.listVersions(projectId);
    return { oid: c.oid, tag: c.tag, versions };
  } catch (e) {
    // 仓库提交失败不应阻断交付（用户仍要拿到 zip）——如实记日志，不吞错
    console.warn(`[build] 仓库提交失败（${projectId} / ${version}）：${e.message}`);
    return null;
  }
}

/** 清掉仓库工作区里本版已不存在的文件（git add 前的必要清理） */
function pruneRepoWorktree(repoDir, files) {
  try {
    const keep = new Set(files.map((f) => f.path));
    const srcDir = path.join(repoDir, 'src');
    if (!fs.existsSync(srcDir)) return;
    for (const fp of walkAllFiles(srcDir)) {
      const rel = path.relative(repoDir, fp).split(path.sep).join('/');
      if (!keep.has(rel)) {
        try { fs.unlinkSync(fp); } catch { /* 忽略 */ }
      }
    }
  } catch { /* 清理失败不阻断 */ }
}

/**
 * 写历史版本快照到交付包（versions/<tag>/）
 * 不含 .git —— 用户拿到的应该是可直接部署的源码，不是仓库内部结构。
 */
async function writeVersionSnapshots(pkgDir, projectId, currentVersion) {
  const versionsDir = path.join(pkgDir, 'versions');
  let versions = [];
  try { versions = await projectRepo.listVersions(projectId); } catch { versions = []; }
  // 当前版本不在快照里（它就是工作区）——其余版本各存一份
  for (const v of versions) {
    if (v.tag === currentVersion) continue;
    let files = [];
    try { files = await projectRepo.filesAtTag(projectId, v.tag); } catch { continue; }
    if (!files.length) continue;
    const dst = path.join(versionsDir, v.tag);
    for (const f of files) {
      // 只快照源码（跳过 .gitignore 等辅助文件）
      if (!f.path.startsWith('src/') && f.path !== 'package.json' && f.path !== 'README.md') continue;
      const out = path.join(dst, ...f.path.split('/'));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, f.content);
    }
  }
}

/** 版本清单（RELEASES.md）—— 与服务器端 git tag 一一对应 */
function buildReleasesMd(projectName, repoInfo) {
  const lines = [
    `# ${projectName} · 版本清单`,
    '',
    '本目录的 `src/` 是当前版本；`versions/<版本号>/` 是各历史版本的完整源码快照。',
    '',
    '| 版本 | 提交时间 | commit | 说明 |',
    '|---|---|---|---|',
  ];
  for (const v of repoInfo.versions || []) {
    const when = v.timestamp ? new Date(v.timestamp).toISOString().replace('T', ' ').slice(0, 19) : '—';
    const msg = String(v.message || '').replace(/\|/g, '\\|');
    lines.push(`| ${v.tag} | ${when} | \`${String(v.oid || '').slice(0, 8)}\` | ${msg} |`);
  }
  lines.push('', '---', `由 pickai.work 自动生成 · ${new Date().toISOString()}`, '');
  return lines.join('\n');
}

/** 递归拷贝目录（与 c3 引擎同款，但放在这里给 runPackage 用） */
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const sp = path.join(src, name);
    const dp = path.join(dst, name);
    const stat = fs.statSync(sp);
    if (stat.isDirectory()) copyDir(sp, dp);
    else fs.copyFileSync(sp, dp);
  }
}

/** 递归收集所有文件路径（用于统计 fileCount/总大小） */
function walkAllFiles(dir) {
  const out = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) out.push(...walkAllFiles(p));
    else out.push(p);
  }
  return out;
}

/**
 * 懒加载 jszip —— 与 `engines/artifacts/validators/pptx.js` 的 loadDep 同款解析口径
 * （server/node_modules → 仓库根 node_modules → 裸 require）。
 * 依赖来源：pptxgenjs → jszip（server 包已声明 pptxgenjs），故**无需在 package.json 里重复声明**、
 * 部署侧也无需改安装步骤。
 */
let _JSZip = null;
function loadZipDep() {
  if (_JSZip) return _JSZip;
  // ① server/node_modules → ② 仓库根 node_modules（workspaces 默认提升到这里）→ ③ 裸 require
  for (const r of [path.join(__dirname, 'node_modules'), path.join(__dirname, '..', 'node_modules')]) {
    try { _JSZip = require(path.join(r, 'jszip')); return _JSZip; } catch { /* 试下一个 */ }
  }
  try { _JSZip = require('jszip'); return _JSZip; } catch { /* 试下一个 */ }
  // ④ 兜底：版本冲突时 npm 会把 jszip **嵌套**进 pptxgenjs/node_modules（前三级都找不到）→ 从 pptxgenjs 解析
  try {
    const pptxDir = path.dirname(require.resolve('pptxgenjs', { paths: [__dirname, path.join(__dirname, '..')] }));
    _JSZip = require(require.resolve('jszip', { paths: [pptxDir] }));
    return _JSZip;
  } catch { /* 落到下面统一报错 */ }
  throw new Error('缺少 jszip 依赖，无法生成交付 zip —— 请在仓库根执行 npm install（jszip 随 pptxgenjs 装入）');
}

/**
 * 把目录打包成 zip（纯 JS，Windows / Linux / macOS 完全同构）。
 * 语义等价于旧的 `zip -r -q out.zip .`（cwd = dir）：条目名为**相对路径**（POSIX 分隔符）、
 * zip 根即目录内容（src/…、DEPLOY.md 等），不含顶层目录名。
 * ⚠️ 只写文件条目：空目录不产生条目（解压时按需自动建目录，不影响交付结构）。
 * @returns {number} 写入的条目数（= 目录内文件数，供调用方做一致性校验）
 */
async function writeZipFromDir(dir, zipPath) {
  const JSZip = loadZipDep();
  const zip = new JSZip();
  const files = walkAllFiles(dir);
  for (const fp of files) {
    const rel = path.relative(dir, fp).split(path.sep).join('/');
    const st = fs.statSync(fp);
    // 读 Buffer 传入（避免文本模式转码）；date 保留 mtime，与 zip 命令行为一致
    zip.file(rel, fs.readFileSync(fp), { date: st.mtime });
  }
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    platform: 'UNIX', // 外部属性按 unix 0644 写，与 `zip` 命令产出的包同语义
  });
  fs.writeFileSync(zipPath, buf);
  return files.length;
}

/**
 * 按需重建交付 zip（2026-10-27）
 *
 * 场景：交付包带 72h TTL（gc.cjs），过期后点「下载」会 404；
 * 而新主流程是「先预览运行 → 满意再打包下载」→ 下载随时可能发生在 TTL 之后，
 * 所以下载入口必须在 zip 缺失时**现场重建**。
 *
 * 数据源与预览服务同口径：项目仓库里的 tag（纯 JS 读 blob），不依赖会被覆盖的磁盘 workdir。
 * @param {Object} task 任务对象（需 projectId / version）
 * @returns {Promise<{ok:boolean, path?:string, fileName?:string, rebuilt?:boolean, sizeKB?:number, error?:string}>}
 */
async function rebuildPackage(task) {
  if (!task) return { ok: false, error: '任务不存在' };
  if (task.packagePath && fs.existsSync(task.packagePath)) {
    return {
      ok: true,
      path: task.packagePath,
      fileName: task.packageName || path.basename(task.packagePath),
      rebuilt: false,
    };
  }
  if (!task.projectId || !task.version) {
    return { ok: false, error: '该任务早于仓库化改造，产物无法重建，请重新生成一次' };
  }
  const files = await projectRepo.filesAtTag(task.projectId, task.version).catch(() => []);
  if (!files.length) return { ok: false, error: '仓库中找不到该版本的产物，请重新生成一次' };

  const root = path.join(DELIVER_ROOT, String(task.taskId));
  fs.mkdirSync(root, { recursive: true });
  const tmp = path.join(root, '_rebuild');
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const f of files) {
    const rel = String(f.path || '').replace(/\\/g, '/');
    if (rel === '.gitignore' || rel.startsWith('.git/')) continue; // 仓库内部文件不进交付包
    const out = path.join(tmp, ...rel.split('/'));
    const chk = path.relative(tmp, out);
    if (chk.startsWith('..') || path.isAbsolute(chk)) continue; // 防御：不许逃出目录
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, f.content);
  }
  // 补齐部署说明与版本清单：这两份不在 git 仓库里（打包时才生成），
  // 但用户拿到 zip 需要它们 —— 否则只有一份 src/ 不知道从哪部署。
  try {
    fs.writeFileSync(path.join(tmp, 'DEPLOY.md'), [
      `# ${task.projectName} · 交付说明`,
      '',
      `## 版本`,
      `- ${task.version}`,
      '',
      '## 产物',
      '- 入口: src/pages/home.html',
      '- 资源: src/pages/assets/',
      '',
      '## 部署',
      '1. 解压本包到任意目录',
      '2. 把 `src/pages` 目录部署到任意静态服务器（Nginx / Apache / CDN / 对象存储 / 宝塔均可）',
      '3. 默认首页设为 `home.html`',
      '4. 详情见 README.md',
      '',
      '---',
      `由 pickai.work 自动生成 · ${new Date().toISOString()}`,
      '',
    ].join('\n'), 'utf8');
    const versions = await projectRepo.listVersions(task.projectId).catch(() => []);
    if (versions.length) {
      const rows = versions.map((v) => {
        const when = v.timestamp ? new Date(v.timestamp).toISOString().replace('T', ' ').slice(0, 19) : '—';
        return `| ${v.tag} | ${when} | \`${String(v.oid || '').slice(0, 8)}\` | ${String(v.message || '').replace(/\|/g, '\\|')} |`;
      });
      fs.writeFileSync(path.join(tmp, 'RELEASES.md'), [
        `# ${task.projectName} · 版本清单`,
        '',
        '本包内的 `src/` 是本次交付的版本；历史版本可在平台「版本详情」里在线运行或按需下载。',
        '',
        '| 版本 | 提交时间 | commit | 说明 |',
        '|---|---|---|---|',
        ...rows,
        '',
        '---',
        `由 pickai.work 自动生成 · ${new Date().toISOString()}`,
        '',
      ].join('\n'), 'utf8');
    }
  } catch { /* 附属文件写失败不影响交付主体 */ }

  const fileName = task.packageName || `${sanitizeFileName(task.projectName)} ${task.version}.zip`;
  const zipPath = path.join(root, fileName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const n = await writeZipFromDir(tmp, zipPath);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!n || !fs.existsSync(zipPath)) return { ok: false, error: '重建交付包失败' };

  task.packagePath = zipPath;
  task.packageName = fileName;
  db.saveTask(task);
  log(task, `📦 交付包已按需重建：${fileName}（${n} 个文件）`);
  return { ok: true, path: zipPath, fileName, rebuilt: true, sizeKB: Math.round(fs.statSync(zipPath).size / 1024 * 100) / 100 };
}

/** 主动停止 build（含沙箱） */
function stopBuild(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return { ok: false, error: '任务不存在' };
  void safeStopSandbox(task).catch(() => {}); // 异步停沙箱（不阻塞状态返回；B-122）
  task.status = STATUS.STOPPED;
  task.finishedAt = new Date().toISOString();
  log(task, '⏹ 用户停止');
  db.saveTask(task);
  return { ok: true, taskId, status: task.status };
}

/**
 * 安全停沙箱（B-111 + B-122）：pid 是持久化在 db 里的历史值，进程退出后 pid 可能被系统
 * 重用给无关进程，直接 kill 会误杀。kill 前校验该进程命令行含 jai-c4 标识。
 * 沙箱脚本路径固定在 tmp/jai-c4/server-*.cjs，命令行必然带 "jai-c4"。
 *
 * ⚠️ 必须走异步（execFileAsync）：本机 node runtime 下 execFileSync 对任意 exe 稳定 EBUSY
 * （硬规范 / B-114）→ 旧实现里异常被 catch 吞掉后恒返回 false，**沙箱从未被真正停掉**，
 * 进程与端口（3001-3999）持续累积直至报「没有可用端口」（B-122）。
 */
async function isJaiSandboxProc(pid) {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ], 8000);
      return /jai-c4/i.test(stdout);
    }
    // Linux：直接读 /proc/<pid>/cmdline（最稳，无需 spawn 子进程）；macOS 无 /proc 回退 ps
    if (process.platform === 'linux' && fs.existsSync(`/proc/${pid}`)) {
      const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
      return /jai-c4/i.test(cmdline);
    }
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'args='], 8000);
    return /jai-c4/i.test(stdout);
  } catch { return false; } // 进程已死 / 查询失败 → 视为无需处理（fail-safe）
}

async function safeStopSandbox(task) {
  const h = task.c3Result && task.c3Result.pidHandle;
  if (!h) return false;
  // T10：容器沙箱句柄（对象）→ docker rm -f
  if (typeof h === 'object' && h.type === 'docker') {
    return c4docker.stopContainer(h);
  }
  // 简式沙箱：先校验 pid 归属再 kill（B-111），校验本身是异步子进程调用（B-122）
  if (!(await isJaiSandboxProc(h))) return false;
  return c3.stopServer(h);
}

/** 验收通过 → DELIVERED */
function acceptBuild(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return { ok: false, error: '任务不存在' };
  if (task.status !== STATUS.READY_FOR_REVIEW) return { ok: false, error: `当前状态 ${task.status} 不可验收` };
  task.status = STATUS.DELIVERED;
  task.acceptedAt = new Date().toISOString();
  log(task, '🎉 用户验收通过');
  db.saveTask(task);
  return { ok: true, taskId, status: task.status };
}

/**
 * 落库任务并**同步进程内缓存**（2026-10-06）。
 * ⚠️ getTask() 返回浅拷贝副本：直接改副本再 db.saveTask 只更新库，缓存 Map 仍旧对象 ——
 * 同一进程后续读取（回读历史/列表）命中旧缓存 → 表现为「改完不生效 / 聊天记录丢失」，
 * 而重启服务后又"恢复"（缓存清空）。凡「读任务→改字段→落库」一律用本函数。
 * @returns {boolean} 是否已落库
 */
function saveTask(task) {
  if (!task || !task.taskId) return false;
  tasks.set(String(task.taskId), task); // 用最新副本替换缓存条目 → 缓存与库一致
  db.saveTask(task);
  return true;
}

/** 查任务（对外；轻量：剥离 prd/answerJson/prevFiles 大对象） */
function getTask(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return null;
  // 大对象与内部中间态不外发（credentials 要保留：前端要展示演示账号）
  const { prd, answerJson, prevFiles, draftCredentials, ...rest } = task;
  return rest;
}

function getTaskBySession(sessionId) {
  // 先查缓存，再查库（B-115：db 侧只取 id，避免 JSON.parse 全部大对象只为拿第一条）
  for (const t of tasks.values()) if (t.sessionId === sessionId) return getTask(t.taskId);
  const id = db.firstTaskIdBySession(sessionId);
  return id ? getTask(id) : null;
}

/**
 * 物理删除项目（用户端「我的项目」删除功能）：
 * 删运行时缓存 + tasks 行 + 交付包 zip 文件；会话仅在该 session 下再无其他任务（迭代版本）时一并删。
 * 进行中（BUILDING/TESTING/PACKAGING）拒绝，须先停止 —— 运行态删行会留下失控的异步管线。
 */
function deleteProject(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return { ok: false, status: 404, error: '项目不存在' };
  if (['BUILDING', 'TESTING', 'PACKAGING'].includes(task.status)) {
    return { ok: false, status: 400, error: '项目正在构建中，请先停止后再删除' };
  }
  // 交付包文件：删除失败不阻断（文件可能已被清理），仅提示
  // 仓库化：交付包落在 <DELIVER_ROOT>/<taskId>/ 下 → 删文件后连目录一起清掉（否则空目录堆积）
  let pkgWarn = false;
  if (task.packagePath) {
    try { if (fs.existsSync(task.packagePath)) fs.unlinkSync(task.packagePath); } catch { pkgWarn = true; }
    try {
      const pkgDir = path.dirname(task.packagePath);
      // 只清交付根下的本任务目录（防误删其他路径）
      if (path.dirname(pkgDir) === DELIVER_ROOT && fs.existsSync(pkgDir)) {
        fs.rmSync(pkgDir, { recursive: true, force: true });
      }
    } catch { pkgWarn = true; }
  }
  tasks.delete(String(taskId));
  db.deleteTask(taskId);
  // 会话：同 session 下还有别的任务（迭代产生的多版本）则保留
  let sessionDeleted = false;
  if (task.sessionId && db.loadTasksBySession(task.sessionId).length === 0) {
    db.deleteSession(task.sessionId);
    sessionDeleted = true;
  }
  // 仓库化（2026-10-25）：删掉的是**一个版本**，不是整个项目 ——
  //   同项目还有别的版本时，仓库与 projects 行都要留着（版本历史不能被误删）；
  //   只有当这个项目已无任何版本时，才物理清掉仓库目录 + projects 行。
  if (task.projectId) {
    try {
      const siblings = db.loadTasks().filter((t) => t.projectId === task.projectId && t.taskId !== task.taskId);
      if (!siblings.length) {
        projectRepo.removeRepo(task.projectId);
        db.deleteProjectRow(task.projectId);
      }
    } catch { /* 清理失败不阻断删除 */ }
  }
  return { ok: true, sessionDeleted, pkgWarn };
}

function log(task, msg) {
  // 本地时区时间戳（原用 toISOString = UTC；用户端「查看日志」与页面其它时间口径保持一致，2026-10-11 修）
  const d = new Date();
  const hhmmss = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  const line = `[${hhmmss}] ${msg}`;
  task.logs.push(line);
  if (task.logs.length > 200) task.logs.splice(0, task.logs.length - 200);
  // console.log(`[build:${task.taskId}] ${msg}`); // 调试用
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * async 包装 spawn（B-114）：部分 Node runtime（如 WorkBuddy 托管版）spawnSync 稳定
 * 报 EBUSY 而异步 spawn 正常，统一走异步；失败时错误信息带 stderr 便于排查。
 */
function execFileAsync(cmd, args, timeoutMs = 30000, opts = {}) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('node:child_process');
    const proc = spawn(cmd, args, { stdio: 'pipe', ...opts });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch { /* 已退出 */ }
      reject(new Error(`${cmd} 执行超时（${timeoutMs}ms）`));
    }, timeoutMs);
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} 退出码 ${code}：${stderr.slice(0, 500) || stdout.slice(0, 500)}`));
    });
  });
}

// ---- 启动恢复（B-101）----
// DELIVERED / FAILED / STOPPED 原样回填缓存（历史档案）；
// READY_FOR_REVIEW 与中间态任务的服务进程已随重启消亡（预览不可靠）→
// 停掉可能残留的沙箱子进程 + 标 FAILED，避免僵尸预览任务
for (const t of db.loadTasks()) {
  // 问答型状态对齐（幂等）：问答型「创建即交付」，早期创建时落的 ACTIVE 一次性迁移为 DELIVERED。
  // 必须在 keep 判定之前：迁移后 status=DELIVERED 即命中 keep → 连带新状态一起回填缓存。
  if (t.flow === 'answer' && t.status === STATUS.ACTIVE) {
    t.status = STATUS.DELIVERED;
    if (!t.acceptedAt) t.acceptedAt = t.startedAt || t.createdAt || new Date().toISOString();
    db.saveTask(t);
  }
  // 自愈：曾被「服务重启」误标失败、但产物已落盘的文件类任务（无沙箱预览）→ 恢复待验收
  if (t.status === STATUS.FAILED && !t.previewUrl && String(t.error || '').includes('服务重启')) {
    t.status = STATUS.READY_FOR_REVIEW;
    t.error = null;
    delete t.finishedAt;
    db.saveTask(t);
    tasks.set(t.taskId, t);
    continue;
  }
  const keep = t.status === 'DELIVERED' || t.status === 'FAILED' || t.status === 'STOPPED';
  if (keep) {
    tasks.set(t.taskId, t);
    continue;
  }
  // 文件类产物（md/docx/xlsx/zip 等，无 previewUrl）不依赖沙箱 → 重启不影响，原状态回填
  if (!t.previewUrl) {
    tasks.set(t.taskId, t);
    continue;
  }
  const wasReady = t.status === 'READY_FOR_REVIEW';
  // B-111 校验 + B-122 异步：kill 前校验 pid 归属，防重用误杀；不阻塞启动（顶层同步循环不能 await）
  void safeStopSandbox(t).catch(() => { /* 进程可能已死 */ });
  t.status = STATUS.FAILED;
  t.error = t.error || (wasReady ? '服务重启，预览已失效，请重新构建' : '服务重启中断，任务未完成');
  t.finishedAt = new Date().toISOString();
  db.saveTask(t);
  tasks.set(t.taskId, t);
}

// 播种系统预置工作流（仅首次；须在 db 与 defCfg/WORKFLOW_DEFAULTS 就绪后执行）
seedBuiltinWorkflows();

// qa 废弃迁移（幂等）：存量 kind='qa' 的工作流一次性升级为 'ai'（AI 出题 + 模板题组兜底）
for (const w of db.listWorkflows()) {
  if (w.config?.input?.kind === 'qa') {
    db.saveWorkflow(w.type, { ...w.config, input: { ...w.config.input, kind: 'ai' } });
  }
}

// ---- T62（2026-10-11）：僵尸任务自检 ----
// 背景：3101 被重启（清理测试组 / 跑回归脚本 / 部署）后，正在跑的异步管线随进程一起死掉，
//       但 tasks 表里的状态仍停在 BUILDING/TESTING/PACKAGING，永远不再推进 ——
//       用户端「删不掉」（后端 `deleteProject` 的运行态拦截）、中台「不能重试」（重试仅 FAILED 显示）
//       = 死锁（2026-10-11 用户反馈：某任务卡 10+ 小时既不能删也不能重试）。
// 做法：服务启动时把「超过阈值仍无进展」的运行态任务标为 **FAILED + errorCode 'STALLED'**，
//       让用户能重试 / 删除。
// ⚠️ 判据**只看时间**，不看「内存里有没有管线」：启动瞬间内存本来就是空的，
//    若用内存判断会把「重启前刚发起、其实很正常」的任务一并误杀。
// 阈值：`JAI_STALLED_HOURS`（默认 2 小时，是构建超时 30 分钟的 4 倍）；设 0 = 关闭自检。
// 运行态 = BUILDING/TESTING/PACKAGING。**不含 READY_FOR_REVIEW**（待验收，用户可能几小时后才验收）。
const STALLED_HOURS = (() => {
  const n = Number(process.env.JAI_STALLED_HOURS);
  return Number.isFinite(n) && n > 0 ? n : 2;
})();
const RUNNING_STATUS = [STATUS.BUILDING, STATUS.TESTING, STATUS.PACKAGING];

/**
 * 僵尸任务自检（服务启动时调用一次；也可由外部按周期调用做运行时巡检）。
 * @param {object}  [opts]
 * @param {number}  [opts.hours]      无进展阈值（小时）；缺省取 JAI_STALLED_HOURS（默认 2）
 * @param {boolean} [opts.onlyOrphan] true = 只处理「内存里没有对应管线」的（运行时巡检用；
 *                                    启动自检**不要**用，否则内存为空时等于不筛）
 * @param {object}  [opts.logger]     logger 实例（有 warn 时写一条日志）
 * @returns {Promise<{ok:boolean, swept:number, items:Array}>}
 */
async function sweepStalledTasks({ hours = STALLED_HOURS, onlyOrphan = false, logger = null } = {}) {
  const h = Number(hours);
  if (!(h > 0)) return { ok: true, swept: 0, skipped: 'disabled' };
  const cutoff = Date.now() - h * 3600 * 1000;
  let rows = [];
  try { rows = db.db.prepare('SELECT data FROM tasks').all(); } catch { return { ok: false, swept: 0, error: '读取 tasks 失败' }; }
  const items = [];
  for (const row of rows) {
    let t = null;
    try { t = JSON.parse(row.data); } catch { continue; }
    if (!t || !RUNNING_STATUS.includes(t.status)) continue;
    if (onlyOrphan && tasks.has(String(t.taskId))) continue; // 内存里还有管线在跑 → 不动
    // 无有效时间戳 = 完全无从判断「最后一次进展」。服务刚启动时，**任何运行态任务都不可能有活管线**
    //（异步管线随旧进程一起死了），故按「最陈旧」处理（at = 0）—— 否则这类最典型的僵尸任务
    //（2026-10-11 用户那个卡 10+ 小时、连 updatedAt 都没有的 BUILDING 任务）反而会被跳过。
    const parsed = Date.parse(t.updatedAt || t.finishedAt || t.startedAt || t.createdAt || '');
    const at = Number.isFinite(parsed) ? parsed : 0;
    if (at > cutoff) continue; // 仍在阈值内 → 不动（防误杀重启前刚发起的正常任务）
    try { await safeStopSandbox(t); } catch { /* 沙箱多半已随进程死掉，忽略 */ }
    t.status = STATUS.FAILED;
    t.error = `构建长时间无进展（超过 ${h} 小时未更新），已自动标记为失败`;
    t.errorCode = 'STALLED';
    t.finishedAt = new Date().toISOString();
    db.saveTask(t);
    items.push({ taskId: t.taskId, projectName: t.projectName, version: t.version });
  }
  if (items.length) {
    const line = `[sweepStalled] 已把 ${items.length} 个僵尸任务标记为 FAILED(STALLED)：`
      + items.map((x) => `${x.projectName}${x.version ? ` ${x.version}` : ''}`).join('、');
    console.log(line);
    if (logger && typeof logger.warn === 'function') logger.warn('stalled tasks swept', { count: items.length, items });
  }
  return { ok: true, swept: items.length, items };
}

module.exports = { langLineOf, createQaTask, STATUS, STAGES, startBuild, restartTask, stopBuild, acceptBuild, getTask, saveTask, getTaskBySession, deleteProject, sweepStalledTasks, runPackage, rebuildPackage, computeVersion, sanitizeFileName, ITERATE_MODE, CHAT_MODE, baseModeOf, tasks, WORKFLOW_MODES: BUILTIN_MODES, BUILTIN_MODES, WORKFLOW_DEFAULTS, NODE_KEYS, WORKFLOW_FLOWS, DEFAULT_FLOW, flowOf, NODE_TOGGLES, MODE_TO_C2_TYPE, MODE_PAGES, MODE_TEMPLATE_SKILL, CONFIG_VERSION, normalizeWorkflowConfig, getWorkflowConfig, llmNodeExtras, allowsTemplateSkills, isBuiltinMode, isValidModeKey, normalizeModeKey, customModes, allModes, nextSortOrder, sortOrderOf, resolveBaseMode, modePages, c2TypeOf, pickRuntime,
  __setLlmCallerResolver: (fn) => { llmCallerResolver = fn; } };
