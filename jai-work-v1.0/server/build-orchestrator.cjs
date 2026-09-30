/**
 * JAI-work · S1.2 · 任务状态机 + 阶段编排器
 * 状态：DRAFTING → PRD_READY → BUILDING → TESTING → PACKAGING → READY_FOR_REVIEW → DELIVERED
 * 存储：db.cjs（SQLite）持久化 + Map 运行时缓存；重启后终态任务可查，中间态标 FAILED
 *
 * 关键设计：
 * 1. 阶段切换用 setTimeout（演示用 3-5s），不阻塞 build 真实执行
 * 2. 每个状态写日志 + 时间戳，前端轮询可见（logs 随任务 JSON 持久化，阶段粒度）
 * 3. FAILED 路径：任意阶段抛错 → 状态 = FAILED，存 error 详情
 * 4. STOPPED：用户主动停 → 杀沙箱进程
 */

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
const db = require('./db.cjs');
const testPlan = require('./test-plan.cjs'); // C9 验收测试计划（按 PRD 用例逐条检查）+ C11 产物内容合规
const { notifyTask } = require('./notify.cjs'); // A15 任务完成/失败通知（未配 SMTP 时静默跳过）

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
const CONFIG_VERSION = 2; // v2：模板 Skill 化；旧存档（无 v）在规范化时补内置模板 skill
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
 * 全部模式（内置 + 自定义），按 sortOrder 升序。
 * 用户端向导卡片顺序与中台工作流列表顺序的**唯一权威源**。
 * @returns {Array<{mode:string, builtin:boolean, sortOrder:number}>}
 */
function allModes() {
  const saved = new Map(db.listWorkflows().map((w) => [w.type, w.config || {}]));
  const list = BUILTIN_MODES.map((m) => ({ mode: m, builtin: true, sortOrder: sortOrderOf(m, saved.get(m)) }));
  for (const c of customModes()) list.push({ mode: c.mode, builtin: false, sortOrder: sortOrderOf(c.mode, c.cfg) });
  return list.sort((a, b) => a.sortOrder - b.sortOrder || String(a.mode).localeCompare(String(b.mode)));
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

/** 该模式生成的目标页面清单：存档里的 pages 优先，否则继承基础模式的内置清单 */
function modePages(mode) {
  const raw = db.loadWorkflow(String(mode || ''));
  const pages = Array.isArray(raw?.pages) ? raw.pages.filter((p) => typeof p === 'string' && PAGE_NAME_RE.test(p)) : [];
  if (pages.length) return pages.slice(0, 12);
  return MODE_PAGES[resolveBaseMode(mode)] || MODE_PAGES.site;
}

/** 该模式送 C2 的可生成类型（自定义模式跟随其基础模式） */
function c2TypeOf(mode) { return MODE_TO_C2_TYPE[resolveBaseMode(mode)] || 'site'; }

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
  };
  // 旧存档（v1：generator/fallback 时代，或更早的 content/form/booking 时代）：
  // generate 节点没有挂内置模板 skill → 迁移时补上（管理员显式保存过 v2 配置后不再补）
  const legacy = !input || typeof input !== 'object' || input.v !== CONFIG_VERSION;
  if (!input || typeof input !== 'object') {
    for (const k of NODE_KEYS) cfg.nodeSkills[k] = def.nodeSkills[k].slice();
    return cfg;
  }
  const n = parseInt(input.maxFixAttempts, 10);
  if (Number.isFinite(n) && n >= 1 && n <= 5) cfg.maxFixAttempts = n;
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
  // 旧存档迁移：generate 未挂任何 skill → 补该基础模式的内置模板 skill
  // （管理员显式把 generate 清空并保存 v2 后，不再回填）
  if (legacy && cfg.nodeSkills.generate.length === 0) {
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
    if (Object.keys(meta).length) cfg.meta = meta;
  }
  return cfg;
}

/** 读取某模式生效配置：库里有存档用存档（规范化合并），否则内置默认 */
function getWorkflowConfig(mode) {
  const key = normalizeModeKey(mode);
  return normalizeWorkflowConfig(key, db.loadWorkflow(key));
}

/** 拼 LLM 节点附加块：覆盖提示词 + 挂载 skill 内容（无则空串，调用方模板保持原样） */
function llmNodeExtras(nodeKey, workflow) {
  const wf = workflow || {};
  const override = String(wf.nodePrompts?.[nodeKey] || '').trim();
  const ids = Array.isArray(wf.nodeSkills?.[nodeKey]) ? wf.nodeSkills[nodeKey] : [];
  const blocks = [];
  for (const id of ids) {
    const content = db.loadSkill(id);
    if (content && content.trim()) blocks.push(content.trim());
  }
  return { override, skillText: blocks.join('\n\n---\n\n') };
}

// 状态常量
const STATUS = {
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
  { key: 'PACKAGING', label: '打包中', desc: '产物归档 + 部署文档生成', dur: 800 },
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
 * @returns {Promise<{taskId, status}>}
 */
async function startBuild({ sessionId, prd, answerJson, getSession }) {
  // 取 prd + answerJson（+ 登录用户名，LLM Key 解析用）
  let sessionUsername = null;
  if (!prd && getSession) {
    const session = getSession(sessionId);
    if (!session) return { ok: false, error: '会话不存在' };
    if (!session.prdResult || !session.prdResult.ok) return { ok: false, error: '需求书未生成' };
    prd = session.prdResult.prd;
    answerJson = session.answerJson;
    sessionUsername = session.meta?.username || null;
  }
  if (!prd) return { ok: false, error: '缺少 prd' };

  // 工作模式 = 用户端向导选的入口 key（回答字典保留原值）；无则回退产品类型
  const mode = answerJson?.meta?.type || prd.project?.type || 'site';

  // 同项目防互踩（B-112）：workdir 按 projectId 命名且 build 前会 rmSync 重建，
  // 同 projectId 重复构建会踩掉活跃任务的预览目录 → 有进行中/待验收任务时拒绝
  const projId = prd.meta?.from?.projectId;
  if (projId) {
    const ACTIVE_STATUSES = [STATUS.BUILDING, STATUS.TESTING, STATUS.PACKAGING, STATUS.READY_FOR_REVIEW];
    for (const t of tasks.values()) {
      if (t.projectId === projId && ACTIVE_STATUSES.includes(t.status)) {
        return { ok: false, error: `项目「${t.projectName}」已有进行中的构建（任务 ${t.taskId}，状态 ${t.status}），请先停止或验收后再构建` };
      }
    }
  }

  // 创建任务
  const taskId = `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const task = {
    taskId,
    sessionId,
    projectId: prd.meta?.from?.projectId || `p_${taskId}`,
    projectName: prd.project?.name || '未命名',
    status: STATUS.PRD_READY,
    stages: STAGES.map((s) => ({ ...s, status: 'pending', startedAt: null, finishedAt: null })),
    currentStage: 0,
    prd,
    answerJson,
    sessionUsername,
    mode, // 工作模式（site/portal/tool/doc/chat）——工作流配置与 prompt/skill 生效键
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

  // 异步推进（不 await）：先取构建槽位（生产多用户防打爆），再跑管线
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

  return { ok: true, taskId, status: task.status };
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
        // 打包：拷贝 workdir 产物 + 部署文档 + PowerShell Compress-Archive 生成真 zip
        const pkg = await runPackage({
          c3Result: task.c3Result,
          projectName: task.projectName,
          testReport: task.testReport,
          taskId: task.taskId,
          credentials: task.credentials, // 产物含账号体系时（admin + 随机密码）写入交付说明
        });
        task.packagePath = pkg.path;
        log(task, `   产物包: ${pkg.path}（${pkg.sizeKB} KB）${pkg.fileCount ? `，含 ${pkg.fileCount} 个文件` : ''}`);
        db.saveTask(task); // 打包产物落库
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
async function buildStage(task) {
  const mode = task.mode || task.answerJson?.meta?.type || task.prd?.project?.type || 'site';
  const wf = task.workflow || getWorkflowConfig(mode);
  const max = wf.maxFixAttempts || DEFAULT_MAX_ATTEMPTS;
  const caller = resolveLlmCaller(task);

  if (!caller) {
    const err = new Error('未检测到可用的 AI 模型 Key。JAI-work 的成品由 AI 现场生成，请先绑定你自己的 API Key 再开始构建');
    err.code = 'NO_LLM_KEY';
    throw err;
  }

  // 节点级提示词覆盖 + skill 挂载（生成节点 / 修复节点分别取）
  const genX = llmNodeExtras('generate', wf);
  const fixX = llmNodeExtras('fix', wf);
  const pages = modePages(mode);
  // 演示账号凭据（硬规则：「admin + 随机 8 位密码」，规范见 02-原型说明/流程内核 §3.3）
  // 同一任务全程复用一份（修复轮不换密码，避免产物里新旧密码并存）；密码由平台生成后下发，不让 LLM 自己编。
  if (!task.draftCredentials) task.draftCredentials = c5.makeCredentials();
  const cred = task.draftCredentials;
  log(task, `LLM 生成（模式 ${mode}，第 ${task.attempt}/${max} 轮，目标 ${pages.length} 页，Key 来源 ${caller.config?.source || '?'}${genX.override ? '，已用自定义提示词' : ''}${genX.skillText ? '，已挂载领域知识包' : ''}）`);
  const gen = await c5.generate({
    prd: task.prd,
    answerJson: task.answerJson,
    caller,
    mode,
    scaffoldMode: resolveBaseMode(mode), // 自定义模式取基础模式的脚手架做 few-shot 锚点
    pages,
    attempt: task.attempt,
    errors: task.lastErrors || [],
    prevFiles: task.prevFiles || [],
    prompts: { generate: genX.override, fix: fixX.override },
    skillTexts: { generate: genX.skillText, fix: fixX.skillText },
    credentials: cred, // 产物涉及账号时强制使用（账号 admin / 密码 cred.password）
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
  const PATH_RE = /^([a-z0-9][a-z0-9-]*\.html|assets\/[a-z0-9][a-z0-9-]*\.(css|js))$/;
  for (const f of files) {
    if (!PATH_RE.test(f.path) || f.path.includes('..')) throw new Error(`生成文件 path 非法: ${f.path}`);
  }

  const wdRoot = path.join(os.tmpdir(), 'jai-gen');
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
    '由 JAI-work AI 生成引擎（c5）自动生成。把 `src/pages` 目录部署到任意静态服务器即可，入口 `home.html`。',
    `生成时间：${new Date().toISOString()}`,
    '',
  ].join('\n'), 'utf8');

  const server = await startSandboxFor(pagesDir, task.projectId);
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
async function startSandboxFor(pagesDir, projectId) {
  try {
    if (await c4docker.isDockerAvailable()) {
      await c4docker.cleanupOrphans(); // 启动前清孤儿容器（对齐简式沙箱清孤儿思路）
      if (await c4docker.ensureImage()) {
        const c = await c4docker.startContainer({ workdir: pagesDir, projectId });
        if (c.ok) {
          return { port: c.port, pidHandle: c.pidHandle, sandboxType: 'docker' };
        }
        console.warn(`[build] 容器沙箱启动失败，回退简式沙箱: ${c.error}`);
      } else {
        console.warn('[build] 镜像不可用，回退简式沙箱');
      }
    }
  } catch (e) {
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
  return testPlan.runPlan(task);
}

/**
 * 打包：拷贝 workdir 产物到 pkgDir + 写 DEPLOY.md + PowerShell Compress-Archive 生成 zip
 * @param {Object} args
 * @param {Object} args.c3Result - C3 build 返回值（含 workdir/previewUrl/buildMs）
 * @param {string} args.projectName - 项目名（用于 DEPLOY.md 标题）
 * @param {Array}  args.testReport - 测试报告（嵌入 DEPLOY.md）
 * @param {string} args.taskId - 任务 ID（用于 zip 文件命名）
 * @param {{username:string, password:string}} [args.credentials] - 产物演示账号（含账号体系时才有）
 * @returns {Promise<{path: string, sizeKB: number, fileCount: number, pkgDir: string}>}
 */
async function runPackage({ c3Result, projectName, testReport, taskId, credentials = null }) {
  const workdir = c3Result.workdir;
  const previewUrl = c3Result.previewUrl;
  const buildMs = c3Result.buildMs;

  // 1) 准备解压目录（与 zip 同级，便于校验）
  const pkgDir = path.join(workdir, '..', `${taskId}_package`);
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

  // 4) 写 DEPLOY.md
  const tests = (testReport || []).map((t) => `- ${t.ok ? '✅' : '❌'} ${t.name}：${t.detail}`).join('\n');
  const deployDoc = `# ${projectName} · 交付说明

## 预览
- URL: ${previewUrl}
- 构建耗时: ${buildMs}ms

## 产物
- 工作目录: ${workdir}
- 入口: src/pages/home.html
- 资源: src/pages/assets/
${credentials ? `
## 演示账号（本项目含登录/账号体系）
- 用户名：\`${credentials.username}\`
- 密码：\`${credentials.password}\`
- 说明：由平台随机生成；上线后请立即在后台修改，不要把此说明文件一起发布到公网
` : ''}
## 部署
1. 解压 \`${taskId}_package.zip\` 到任意目录
2. 把 \`src/pages\` 目录部署到任意静态服务器（Nginx / Apache / CDN / 对象存储 / 宝塔均可）
3. 默认首页设为 \`home.html\`
4. 详情见 README.md

## 测试报告
${tests || '- 未运行测试'}

---
由 JAI-work 自动生成 · ${new Date().toISOString()}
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

  // 6) 生成真 zip —— 跨平台：Windows 用 PowerShell Compress-Archive（native），
  //    其余（Linux/macOS）用系统 zip 命令（Ubuntu 部署前需 `sudo apt install zip`）。
  //    B-114：Windows spawnSync 偶发 EBUSY（前面刚做完大量文件操作，句柄未释放即 spawn），
  //    实测稳定复现 → EBUSY 时退避重试，其他错误直接抛。
  const zipPath = pkgDir + '.zip';
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  let lastErr = null;
  if (process.platform === 'win32') {
    const psq = (s) => String(s).replace(/'/g, "''");
    const psArgs = [
      '-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -Path '${psq(pkgDir)}/*' -DestinationPath '${psq(zipPath)}' -Force`,
    ];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try { await execFileAsync('powershell', psArgs, 30000); lastErr = null; break; }
      catch (e) { lastErr = e; if (!/EBUSY/i.test(String(e.message))) break; await sleep(attempt * 400); }
    }
  } else {
    // Linux/macOS：在 pkgDir 内递归打包内容（zip 根为 src/、DEPLOY.md，不含顶层目录）
    try {
      await execFileAsync('zip', ['-r', '-q', zipPath, '.'], 30000, { cwd: pkgDir });
      lastErr = null;
    } catch (e) { lastErr = e; }
  }
  if (lastErr) {
    const tip = process.platform === 'win32'
      ? `PowerShell Compress-Archive 失败: ${lastErr.message}`
      : `zip 命令失败（Ubuntu 请先执行 \`sudo apt install zip\`）: ${lastErr.message}`;
    throw new Error(tip);
  }
  if (!fs.existsSync(zipPath)) {
    throw new Error(`zip 文件未生成: ${zipPath}`);
  }

  // 7) 清理解压目录（zip 已生成，源不需要保留）
  fs.rmSync(pkgDir, { recursive: true, force: true });

  const zipSizeKB = Math.round(fs.statSync(zipPath).size / 1024 * 100) / 100;
  return { path: zipPath, sizeKB: zipSizeKB, fileCount, pkgDir };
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

function log(task, msg) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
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
  const keep = t.status === 'DELIVERED' || t.status === 'FAILED' || t.status === 'STOPPED';
  if (keep) {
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

module.exports = { STATUS, STAGES, startBuild, stopBuild, acceptBuild, getTask, getTaskBySession, runPackage, tasks, WORKFLOW_MODES: BUILTIN_MODES, BUILTIN_MODES, WORKFLOW_DEFAULTS, NODE_KEYS, MODE_TO_C2_TYPE, MODE_PAGES, MODE_TEMPLATE_SKILL, CONFIG_VERSION, normalizeWorkflowConfig, getWorkflowConfig, llmNodeExtras, isBuiltinMode, isValidModeKey, normalizeModeKey, customModes, allModes, nextSortOrder, sortOrderOf, resolveBaseMode, modePages, c2TypeOf, __setLlmCallerResolver: (fn) => { llmCallerResolver = fn; } };
