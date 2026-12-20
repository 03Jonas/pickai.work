/**
 * pickai.work · S1.1 前端 · C1 对话引擎（规则版 Mock，供前端界面跑通）
 * 说明：S1.1 用规则驱动替代 LLM（确定性优先），输出与 C2 引擎完全兼容的 answer_json（见 QA/fixtures/c2-answers.js）
 *       规则来源：对话脚本 v1.2（问题模板 + R2 角色追加 / R3 类型跳过 / R4 前置覆盖 / A23 拦截 / C8 冲突）
 *       演进：接真 LLM 时保留本文件的会话骨架，替换"出题/判答"为 LLM 调用即可
 */

const {
  QUESTION_MAP, buildQuestionQueue, PAY_DEMOTE_NOTICE, ITERATE_MODE,
} = require('./question-bank.cjs');
const contentGuard = require('./content-guard.cjs'); // A23 输入侧检测（统一词库：中台敏感词库 + 内置兜底）
const llm = require('./llm.cjs');
const db = require('./db.cjs'); // AI 出题：加载工作流挂载的 Skill / 知识库文本（15/13 号方案）
const build = require('./build-orchestrator.cjs'); // 与构建节点共用模板适用性过滤，防旧会话快照绕过
// C2 必填槽位（AI 出题的「填槽」目标——答案必须落到固定槽位，PRD 管线才认）
const { REQUIRED_FIELDS, REQUIRED_BY_TYPE } = require('../engines/c2-prd/src/rules');

// ---- AI 出题模式（input.kind='ai'）----
// 题目由 LLM 按工作流挂载的 Skill（出题规范）+ 知识库（业务依据）动态生成，问法个性化；
// 但每题必须对应一个 C2 必填槽位（F1-F4/U1-U5/T…），答案落回原槽位 → PRD 管线零改动。
// 兜底：LLM 失败 / 无 Key → 静默回退模板题组（question-bank），会话永不卡死。
/**
 * 项目型工作流的**语言要求行** —— 与「问答型」**同源**（都走 `llm.langRuleLine`，单一口径）。
 *
 * 样本 = 用户**自己输入的原始内容**（项目名 + 已作答的自由文本）——这就是「按输入语言」的口径。
 * ⚠️ 不是账号语言：账号语言（`session.meta.lang`）**仅在完全判不出**时作回退。
 * ⚠️ 实战教训（见 `llm.langRuleLine` 注释）：只说「跟随输入」不够 —— 提示词主体是中文时
 *    模型会跟着**提示词的语言**走（英文指令照样产出中文），故必须把判定结论写死。
 *
 * 2026-10-16：项目型此前完全没接这条规则（问答型接了）→ 用户反馈「项目型不按输入语言提问/输出」。
 */
function langRuleOf(session) {
  const parts = [String((session.meta && session.meta.project_name) || '')];
  for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
    for (const [, v] of Object.entries((session.answers && session.answers[sec]) || {})) {
      if (!v) continue;
      if (v.raw) parts.push(String(v.raw));
      if (Array.isArray(v.value)) parts.push(v.value.join(' '));
    }
  }
  const fallback = (llm.LANG_NAME && session.meta && session.meta.lang)
    ? llm.LANG_NAME[session.meta.lang] : undefined;
  return llm.langRuleLine(parts.filter(Boolean).join('\n'), fallback);
}

/**
 * C2 口径的必填槽位清单（AI 出题的「填槽」目标）。
 *
 * ⚠️ 类型一律走 `build.c2TypeOf`（自定义工作流 key → 其基础形态 site/portal/tool），
 *    **不能**直接拿 `meta.type` 查 REQUIRED_BY_TYPE：自定义工作流（如 html-tool-builder）
 *    在表里查不到 → 追加必填（tool → F10「核心动作」）**永远不会被问**，
 *    对话按 C1 口径「槽位已满」正常收敛，但 C2 按 tool 口径校验缺 F10 → 直接拒生成，
 *    表现为「需求书未生成或生成失败，请先返回确认」（2026-10-27 修，实测三条测试任务同因）。
 */
function requiredSlots(type, baseMode) {
  const slots = [];
  for (const [sec, ids] of Object.entries(REQUIRED_FIELDS)) {
    if (sec === 'meta') continue;
    for (const id of ids) slots.push({ id, section: sec });
  }
  // 追加必填按 C2 归一后的类型取（C2 侧 index.cjs 送 PRD 前同样做过这层映射）
  for (const id of (REQUIRED_BY_TYPE[build.c2TypeOf(type, baseMode)] || [])) slots.push({ id, section: 'func' });
  return slots;
}
function missingSlots(session) {
  return requiredSlots(session.meta.type, session.meta.baseMode).filter(({ id, section }) => {
    const v = (session.answers[section] || {})[id];
    return !v || (!v.raw && !Array.isArray(v.value));
  });
}

// ---- 槽位跳过（2026-10-10，C 方案）----
// 背景：槽位清单是 C2 需求书的必填项（建站导向），对「生成报告」这类工作流会问出
//      「域名与服务器 / 手机适配」等无关问题。允许 AI 判定「与本工作流交付物无关」后直接跳过，
//      由系统填一个**中性值**满足 C2 校验（渲染时按「未提及」处理），不再打扰用户。
const SKIP_RAW = '（该工作流不涉及此方面，已自动跳过）';
const MAX_AI_SKIP = 8; // 单会话最多自动跳过 8 个槽位，防跑飞

/**
 * D 方案（2026-10-10）：按**交付形态**给出「建议不问」的槽位预设。
 * 中台新建 / 编辑工作流时按 baseMode 带出默认值，管理员可在此基础上增删（A 方案的可配置项）。
 * 依据：下列槽位都是「网站 / 内容门户」专属 —— 交付文档、报告、工具时问它们没有意义。
 */
const CLARIFY_PRESETS = {
  site: ['F3', 'U5'], // 网站：建议必问「页面清单」「手机还是电脑看」
  portal: ['F3'],     // 内容门户：建议必问「页面清单」
  tool: [],           // 工具/应用：交给 AI 判断
  doc: [],            // 文档/报告：交给 AI 判断
  chat: [],           // 问答：交给 AI 判断
};

/** 槽位目录（中台「AI 出题 → 需求澄清」配置用）：可选槽位 + 题库说明 + 按形态的建议必问 */
function clarifySlotCatalog() {
  const slots = [];
  for (const [section, ids] of Object.entries(REQUIRED_FIELDS)) {
    if (section === 'meta') continue;
    for (const id of ids) {
      // F1（主要用途）/ F2（核心功能）**永远必问、不可配置** → 不进目录（用户要求：不能选的就不要列出来）
      if (id === 'F1' || id === 'F2') continue;
      const ref = QUESTION_MAP[id];
      slots.push({ id, section, text: ref ? ref.text : id, label: ref ? ref.label : id });
    }
  }
  return { slots, presets: CLARIFY_PRESETS,
    minRounds: { default: 10, min: 1, max: 30 },
    maxRounds: { default: 30, min: 1, max: 30 } };
}
function fillSkipDefault(session, slot) {
  const section = slot.startsWith('F') ? 'func' : slot.startsWith('U') ? 'user' : slot.startsWith('T') ? 'tech' : 'brainstorm';
  if (!session.answers[section]) session.answers[section] = {};
  session.answers[section][slot] = { label: 'na', raw: SKIP_RAW };
  session.aiSkipCount = (session.aiSkipCount || 0) + 1;
  session.skippedSlots = [...(session.skippedSlots || []), slot];
  return true;
}

// AI 动态出题：根据已答上下文 + Skill/知识库，为下一个空槽生成一道题
// 内部自动重试 1 次（LLM 偶发超时/格式漂移）；两次都失败才由调用方回退模板题组
async function genAiQuestion(session, caller) {
  const missing = missingSlots(session);
  if (!missing.length || !caller) return null;
  // 槽位参考：模板题的 text 作为「这个槽要弄清楚什么」的说明喂给 AI（模板原文不直接问用户）
  const slotDesc = missing.map(({ id, section }) => {
    const ref = QUESTION_MAP[id];
    return `- ${id}（${section}）：${ref ? ref.text : id}`;
  }).join('\n');
  const raws = [];
  const answeredDesc = [];
  for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
    for (const [k, v] of Object.entries(session.answers[sec] || {})) {
      if (v && (v.raw || (Array.isArray(v.value) && v.value.length))) {
        raws.push(`${k}: ${Array.isArray(v.value) ? v.value.join('、') : ''}${v.raw ? ` ${v.raw}` : ''}`.trim());
        if (/^[FUT]\d+$/.test(k)) answeredDesc.push(k);
      }
    }
  }
  // Skill（出题规范）+ 知识库（业务依据）：与构建节点同机制（llmNodeExtras 口径），超长截断防 prompt 爆炸
  let skillText = '';
  let knowledgeText = '';
  try {
    const ids1 = Array.isArray(session.meta.chatSkills) ? session.meta.chatSkills : [];
    const ids2 = Array.isArray(session.meta.chatKnowledge) ? session.meta.chatKnowledge : [];
    const wf = build.getWorkflowConfig(session.meta.type);
    const extras = build.llmNodeExtras('chat', {
      ...wf, nodeSkills: { chat: ids1 }, nodeKnowledge: { chat: ids2 },
    }, session.meta.output);
    skillText = extras.skillText.slice(0, 3000);
    knowledgeText = extras.knowledgeText.slice(0, 3000);
  } catch { /* 加载失败 = 不注入，照常出题 */ }
  // 工作流职责与交付物（B 方案）：出题必须紧扣它，避免问出与交付物无关的方面
  let wfDesc = '';
  try {
    const wfCfg = build.getWorkflowConfig(session.meta.type);
    const outs = Array.isArray(wfCfg?.outputs) ? wfCfg.outputs.join('、') : '';
    wfDesc = [wfCfg?.meta?.desc, outs ? `交付物：${outs}` : ''].filter(Boolean).join('；');
  } catch { /* 取不到就不注入，照常出题 */ }
  // 连续跳过保护（2026-10-10）：跳过 1 个槽位后，下一轮**禁止再跳、必须出题**。
  // 原因：skip 通道一开，模型倾向图省事连续跳过 → 用户反馈「挖掘问题的能力被削弱」。
  const skipStreak = session.aiSkipStreak || 0;
  const skipExhausted = skipStreak >= 1 || (session.aiSkipCount || 0) >= MAX_AI_SKIP;
  const noSkipLine = skipExhausted
    ? '7. ⚠️ **本轮禁止 skip**：上一轮已经跳过（或已达跳过上限），这一轮必须为某个槽位出一道有价值的题。'
    : '';
  // 必问槽位（管理员在中台「AI 出题」节点勾选）→ 优先问完
  const requiredSlotsCfg = clarifyRequired(session.meta.type);
  const requiredLine = requiredSlotsCfg.length
    ? `以下是管理员指定**必须问到**的槽位（优先为它们出题，问完之前先不要转向其它方面）：${requiredSlotsCfg.join('、')}`
    : '';
  const prompt = [
    langRuleOf(session),
    '',
    `用户${session.meta.nickname}正在 pickai.work 上做一个「${session.meta.type_name || session.meta.type}」类型的项目，项目名「${session.meta.project_name || '未命名'}」。`,
    wfDesc ? `这个工作流的职责与交付物：${wfDesc}。出题必须紧扣它的交付物，不要问与交付物无关的方面。` : '',
    skillText ? `以下是这个工作流的出题规范（Skill），出题风格与重点必须遵循它：\n${skillText}` : '',
    knowledgeText ? `以下是业务参考资料（知识库），出题要贴合这些业务：\n${knowledgeText}` : '',
    requiredLine,
    '已收集到的信息：',
    raws.join('\n') || '（还没有任何信息）',
    answeredDesc.length ? `以下槽位已经问过并有了答案，绝对禁止再出：${answeredDesc.join('、')}` : '',
    '',
    '以下是还需要弄清楚的槽位（每条 = 编号 + 要弄清楚什么）：',
    slotDesc,
    '',
    '请为其中「最能帮助明确需求」的一个槽位出下一道题。要求：',
    '1. 只出 1 道题，slot 必须填上面列出的编号（如 F1）；',
    '2. 问法要口语、亲切、贴合业务（结合 Skill 与知识库的内容个性化提问），不要照抄槽位说明；',
    '3. type 填 "free"（自由回答）或 "single"（单选）；选 single 时必须给 options（3-6 个选项，每项不超过 20 字）；',
    '4. 只输出 JSON，格式：{"slot":"F1","question":"题目内容","type":"free","options":[]}',
    // C 方案（2026-10-10）：与交付物无关的槽位允许跳过；但**默认必须出题**、且不允许连续跳
    '5. 【例外通道·慎用】只有当某个槽位与这个工作流的**交付物确实无关**时（例如交付「报告文档」却要问「域名与服务器」），'
      + '才可以跳过它：只输出 {"slot":"T5","skip":true}（不要给 question），系统会自动为它填默认值、不再打扰用户。',
    '6. **默认必须出题**：宁可问一个宽泛但有价值的问题，也不要跳过 —— 跳过会**永久丢失**该方面的需求信息。'
      + '尤其 F1/F2（用途与核心功能）**绝对不许跳过**。',
    noSkipLine,
  ].filter(Boolean).join('\n');
  // 两次尝试：LLM 偶发超时/格式漂移/重复出已答槽位 → 重试一次，连续失败才回退模板
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await caller(prompt, { maxTokens: 400, temperature: attempt === 0 ? 0.7 : 0.9, timeout: 25000, json: true });
      const obj = llm.parseJson(raw);
      // ① 跳过：仅当「未达上限 且 上一轮没跳过」时接受；否则忽略 skip 指令逼它出题。
      //    ⚠️ 绝不 return null —— 那会让外层回退模板题组，用户端体验断裂（问到一半突然变题库题）。
      const skipAllowed = (session.aiSkipCount || 0) < MAX_AI_SKIP && (session.aiSkipStreak || 0) < 1;
      if (skipAllowed && obj && obj.skip === true && /^[FUTB]\d+$/.test(String(obj.slot || ''))) {
        const skipSlot = String(obj.slot);
        if (missing.some((m) => m.id === skipSlot)) {
          fillSkipDefault(session, skipSlot);
          session.aiSkipStreak = (session.aiSkipStreak || 0) + 1; // 连续跳过计数（下一轮禁止再跳）
          return await genAiQuestion(session, caller); // 递归取下一题（槽位已减少）
        }
        continue; // 跳的是已答/不存在的槽位 → 视为无效输出，重试
      }
      if (obj && obj.skip === true) continue; // 不允许跳时收到 skip → 视为无效输出，重试（prompt 已要求出题）
      if (!obj || !/^[FUTB]\d+$/.test(String(obj.slot || ''))) continue;
      const slot = String(obj.slot);
      if (!missing.some((m) => m.id === slot)) continue; // 槽位不在待填清单（重复出已答槽）→ 重试
      const text = String(obj.question || '').trim();
      if (!text || text.length > 120) continue;
      // AI 生成的题目文本也过敏感词（输出侧合规）
      const hit = contentGuard.checkInput(text);
      if (hit && hit.type === 'blocked') continue;
      const qType = ['free', 'single', 'multi'].includes(obj.type) ? obj.type : 'free';
      // 选项必须是 {key, label} 对象（与题库一致，前端按 o.key 选中、o.label 展示）
      const options = qType === 'free' ? [] : (Array.isArray(obj.options) ? obj.options.map((o) => String(o).trim().slice(0, 30)).filter(Boolean).slice(0, 6).map((label, i) => ({ key: `opt${i + 1}`, label })) : []);
      if (qType !== 'free' && options.length < 2) continue;
      const section = slot.startsWith('F') ? 'func' : slot.startsWith('U') ? 'user' : slot.startsWith('T') ? 'tech' : 'brainstorm';
      session.aiSkipStreak = 0; // 成功出题 → 连续跳过计数归零（下一轮恢复「允许跳过 1 个」的额度）
      return {
        id: `AIQ_${slot}`, section, label: 'AI 出题', text,
        value: qType, options, optional: false, isExtra: true, aiSlot: slot,
      };
    } catch { continue; }
  }
  return null;
}

// ---- 补充追问（2026-10-10） ----
// 用户反馈：minRounds 没达到时，即使所有 C2 必填槽位都答完了也不该收效 —— 应再追问。
// 这里让 LLM 出 1 道**自由问**（不映射到任何槽位），针对已答的模糊点深入挖掘。
// ⚠️ 一次性（session.aiFollowed 标志）—— 防止追问跑飞；若 LLM 失败/无 Key，直接 finalize 收效。
async function genFollowupQuestion(session, caller) {
  if (!caller) return null;
  const raws = [];
  for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
    for (const [k, v] of Object.entries(session.answers[sec] || {})) {
      if (v && (v.raw || (Array.isArray(v.value) && v.value.length))) {
        raws.push(`${k}: ${Array.isArray(v.value) ? v.value.join('、') : ''}${v.raw ? ` ${v.raw}` : ''}`.trim());
      }
    }
  }
  const prompt = [
    langRuleOf(session),
    '',
    `用户${session.meta.nickname || '朋友'}已完成所有 C2 必填槽位的信息收集。`,
    '现在请出一道**补充追问**（自由问，不要求新槽位），目的是**深入挖掘 / 确认细节 / 启发用户**。',
    `已收集的信息：\n${raws.join('\n') || '（无）'}`,
    '',
    '要求：',
    '1. 只输出 1 道题，type="free"（自由回答），不要给 options；',
    '2. 问法要紧贴用户已经说过的内容，**针对模糊点追问**或**确认隐含假设**；',
    '3. 口语、亲切，不要照搬原题；',
    '4. 只输出 JSON，格式：{"question":"题目内容","type":"free"}',
  ].join('\n');
  try {
    const raw = await caller(prompt, { maxTokens: 300, temperature: 0.7, timeout: 25000, json: true });
    const obj = llm.parseJson(raw);
    const text = String(obj && obj.question || '').trim();
    if (!text || text.length > 200) return null;
    return {
      id: 'AI_DD', section: 'followup', label: 'AI 追问', text,
      value: 'free', options: [], optional: false, isExtra: true, isFollowup: true,
    };
  } catch { return null; }
}

// ---- 会话创建 ----
function createSession(meta) {
  // 继续迭代会话：以**原项目的答案字典为基线**起步，本轮只问「改什么」。
  // 这样收敛出来的 answerJson 仍是完整需求（C2 的 func/user/tech 白名单字段一个不少），
  // 否则 C2 的必填校验会直接拒掉（见 engines/c2-prd/src/m1-normalize.js 的 REQUIRED_FIELDS）。
  const base = (meta.iterateBase && typeof meta.iterateBase === 'object') ? meta.iterateBase : null;
  const { iterateBase, ...rest } = meta; // 基线不进 meta，避免随 answerJson 反复落库膨胀
  const answers = base
    ? { func: { ...(base.func || {}) }, user: { ...(base.user || {}) }, tech: { ...(base.tech || {}) }, brainstorm: {} }
    : { func: {}, user: {}, tech: {}, brainstorm: {} };
  // AI 出题模式（input.kind='ai'）：不预置模板队列，逐题由 LLM 按挂载的 Skill/知识库生成；
  // 迭代模式有自己的 I 题组，不走 AI 出题
  const aiMode = rest.inputKind === 'ai' && rest.type !== ITERATE_MODE;
  const queue = aiMode ? [] : buildQuestionQueue(rest.type, rest.baseMode);
  // 继续迭代：用户在入口处已经「撰写 / 上传」了本轮需求（走 doc_text 通道带进来）→
  // 直接当作 I2（具体怎么改）的答案，并把 I2 从队列摘掉，不让他把同样的话说第二遍。
  if (rest.type === ITERATE_MODE && rest.doc_text && queue.includes('I2')) {
    answers.func.I2 = { label: 'custom', raw: String(rest.doc_text) };
    queue.splice(queue.indexOf('I2'), 1);
  }
  const session = {
    id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    meta: {
      nickname: rest.nickname || '朋友',
      project_name: rest.project_name || '',
      // B-1xx：description 原先在这里被丢掉 → 首页项目卡片永远显示「还没有描述」。
      // 向导第 3 步「一句话描述」必填语义，这里如实落库，供 /api/my/tasks 回显。
      description: String(rest.description || '').trim().slice(0, 100),
      type: rest.type,
      template_id: rest.template_id || null,
      type_name: rest.type_name || '',
      baseMode: rest.baseMode || null, // 自定义模式（中台新建）派生的基础模式；决定出题队列
      username: rest.username || null, // S1.4：登录用户归属（/api/my/tasks 按此过滤）
      // AI 出题模式（input.kind='ai'）：三个字段必须进 meta 落库——
      // 否则 /api/prd 的「按 Skill 生成需求书」读 session.meta.inputKind 拿不到 → 永远不触发
      inputKind: rest.inputKind || null,
      chatSkills: Array.isArray(rest.chatSkills) ? rest.chatSkills : [],
      chatKnowledge: Array.isArray(rest.chatKnowledge) ? rest.chatKnowledge : [],
      // 安全 P0 · C-1：归属权威依据。由 /api/session 从登录 token 写入（忽略客户端传值），
      // 后续所有归属校验与 LLM Key 解析都以它为准，不再按客户端 username 反查。
      userId: rest.userId || null,
      doc_text: rest.doc_text || null, // 「上传文档」入口抽取的文本（随会话携带）
      doc_name: rest.doc_name || null,
      // v3：用户选定的产出物形态（交付格式）。build 时快照到 task.artifact；
      // null = 未选，由工作流配置的 outputs[0] 兜底（见 build-orchestrator 的 buildStage）
      output: rest.output || null,
      // 继续迭代上下文：原任务 ID + 原项目摘要（供提示词理解「现在是什么样」）
      iterateOf: rest.iterateOf || null,
      iterateNote: rest.iterateNote || null,
    },
    answers,
    defaults: [],
    conflicts_resolved: [],
    undoStack: [],       // 回答前快照栈（A2 回退上一步）
    queue,
    extraQueue: [],      // 追加问题（R2 员工权限 / COLOR 主色调）
    idx: 0,
    done: false,
    aiAsked: false,      // AI 补充追问只问一次（P2：题库为主 + AI 追问）
    aiQuestion: null,    // AI 生成的追问题对象（undo 重出用）
    aiMode,              // AI 出题模式（input.kind='ai'）：逐题 LLM 生成，失败回退模板题组
    aiCount: 0,          // AI 已出题数（硬上限防死循环）
    aiCache: {},         // AI 动态题缓存（id → 题对象；undo 重出用，不进 undo 快照）
    answerJson: null,
    history: [],         // 对话历史（前端渲染用）
  };
  return session;
}
// 注（2026-10-10 语义定稿）：不再于建会话时预填任何槽位 —— 未勾选的槽位交给 AI 自行判断是否要问。

/** 工作流配置的「必问槽位」（管理员在中台 AI 出题节点里勾选的）；取不到配置 → 空数组 */
function clarifyRequired(type) {
  try {
    const r = build.getWorkflowConfig(type)?.clarify?.required;
    return Array.isArray(r) ? r : [];
  } catch { return []; }
}

/** 需求对话最少问答轮数（默认 10，上限 30）—— 用户反馈：设了 10 跑 3 轮就收的根本原因 */
function clarifyMinRounds(type) {
  try {
    const n = parseInt(build.getWorkflowConfig(type)?.clarify?.minRounds, 10);
    return Number.isFinite(n) && n >= 1 && n <= 30 ? n : 10;
  } catch { return 10; }
}

/** 需求对话最多问答轮数（默认 30，上限 30）；min 必须 ≤ max —— 钳位时取 min */
function clarifyMaxRounds(type) {
  try {
    const cfg = build.getWorkflowConfig(type)?.clarify;
    const max = parseInt(cfg?.maxRounds, 10);
    const m = Number.isFinite(max) && max >= 1 && max <= 30 ? max : 30;
    const min = parseInt(cfg?.minRounds, 10);
    if (Number.isFinite(min) && min > 0) return Math.max(m, min); // min 优先（min ≤ max 的钳位）
    return m;
  } catch { return 30; }
}

// ---- 题目解析：题库 + AI 追问动态题（AI1 不在 QUESTION_MAP，存 session 上） ----
function resolveQ(session, id) {
  return QUESTION_MAP[id] || (id === 'AI1' ? session.aiQuestion : null)
    || (String(id).startsWith('AIQ_') ? (session.aiCache || {})[id] : null);
}

// ---- 取下一题（处理 extraQueue + askIf 跳过 + 自动引用） ----
function nextQuestion(session, notices) {
  // 追加问题优先
  if (session.extraQueue.length > 0) {
    const id = session.extraQueue.shift();
    const q = resolveQ(session, id);
    if (!q) return nextQuestion(session, notices);
    return wrapQuestion(session, q, notices);
  }
  // 主队列推进（askIf 不满足 → 自动引用跳过）
  while (session.idx < session.queue.length) {
    const id = session.queue[session.idx];
    session.idx += 1;
    const q = QUESTION_MAP[id];
    if (!q) continue;
    const ctx = { type: session.meta.type, ...session.answers };
    if (q.askIf && !q.askIf(ctx)) {
      autoReference(session, id);
      continue;
    }
    return wrapQuestion(session, q, notices);
  }
  // 队列走完 → 收敛
  session.done = true;
  session.answerJson = buildAnswerJson(session);
  return { kind: 'done', notices, answerJson: session.answerJson, progress: progressOf(session) };
}

// 自动引用跳过（R4）：F12 依赖 F1/F3；T3 依赖 F11
function autoReference(session, id) {
  const { func, tech } = session.answers;
  if (id === 'F12') {
    const f1 = func.F1?.label;
    const f3 = func.F3?.labels || [];
    if (f1 === 'both') {
      func.F12 = { label: 'both', raw: '两边都能看（沿用主要用途的选择）' };
    } else if (f3.includes('record')) {
      func.F12 = { label: 'user', raw: '使用者自己也能看（沿用页面清单的选择）' };
    }
    session.conflicts_resolved.push(`F12 前置覆盖：已选${f1 === 'both' ? '主要用途两边都用' : '记录页'}，直接引用不重复问`);
  }
  if (id === 'T3' && func.F11) {
    const yes = func.F11.label === 'yes';
    tech.T3 = yes
      ? { label: 'yes', raw: '需要登录（沿用注册账号的选择）' }
      : { label: 'no', raw: '无需登录（沿用注册账号的选择）' };
  }
}

function wrapQuestion(session, q, notices) {
  const isExtra = q.id === 'R2' || q.id === 'COLOR' || q.id === 'AI1' || String(q.id).startsWith('AIQ_');
  // 按模式取选项集；自定义模式取 baseMode 的，仍未配则回退 portal（避免选项为空）
  const options = q.optionsByType
    ? (q.optionsByType[session.meta.type] || q.optionsByType[session.meta.baseMode] || q.optionsByType.portal || [])
    : (q.options || []);
  return {
    kind: 'question',
    notices,
    question: {
      id: q.id,
      section: q.section,
      label: q.label,
      text: q.text,
      value: q.value,           // single / multi / free
      optional: !!q.optional,   // 可跳过（主色调）
      options: options || [],
      isExtra,
    },
    progress: progressOf(session),
  };
}

function progressOf(session) {
  // AI 出题模式：total = 必填槽总数，done = 已填槽数（题目数动态，进度按槽位算）
  if (session.aiMode) {
    const slots = requiredSlots(session.meta.type, session.meta.baseMode);
    const total = slots.length;
    let done = 0;
    for (const { id, section } of slots) {
      const v = (session.answers[section] || {})[id];
      if (v && (v.raw || Array.isArray(v.value))) done += 1;
    }
    const lastId = Object.keys(session.aiCache || {}).pop() || '';
    const section = lastId.startsWith('AIQ_U') ? 'user' : lastId.startsWith('AIQ_T') ? 'tech' : 'func';
    return { total, done, section };
  }
  const total = session.queue.length;
  const doneCount = Math.min(session.idx, total);
  const prev = session.queue[session.idx - 1];
  const section = session.idx <= 0
    ? (session.queue[0]?.startsWith('B') ? 'brainstorm' : 'func')
    : prev?.startsWith('U') ? 'user'
      : prev?.startsWith('T') ? 'tech'
        : prev?.startsWith('B') ? 'brainstorm' : 'func';
  return { total, done: doneCount, section };
}

// ---- 回答处理（P3：接入 LLM caller，异步；caller 为 null 时全部走规则版，行为与旧版一致） ----
async function handleAnswer(session, payload, caller) {
  const { questionId, value, raw } = payload || {};
  const notices = [];

  // A23 合规拦截：自由输入先过词库
  if (questionId === 'FREE' && raw) {
    const hit = contentGuard.checkInput(raw);
    if (hit) {
      if (hit.type === 'blocked') {
        return {
          kind: 'blocked',
          text: `抱歉，${session.meta.nickname}，涉及「${hit.word}」的内容 pickai.work 不能帮忙制作，这是平台规定，请理解。\n\n不过，如果你实际需要的是正常的网站 / 工具，我可以帮你做。`,
        };
      }
      notices.push(`提醒：医疗健康类需求可以做健康科普 / 信息展示类，但不能做诊断、开药、治疗建议类功能（这是平台合规红线）。`);
    }
  }

  const q = resolveQ(session, questionId);
  if (!q) return nextStep(session, notices, caller);

  // A23 合规拦截：所有自由输入题（free）先过词库（头脑风暴 B 组 / 主色调等同样生效）
  if (raw && q.value === 'free' && questionId !== 'FREE') {
    const hit = contentGuard.checkInput(raw);
    if (hit) {
      if (hit.type === 'blocked') {
        return {
          kind: 'blocked',
          text: `抱歉，${session.meta.nickname}，涉及「${hit.word}」的内容 pickai.work 不能帮忙制作，这是平台规定，请理解。\n\n不过，如果你实际需要的是正常的网站 / 工具，我可以帮你做。`,
        };
      }
      notices.push(`提醒：医疗健康类需求可以做健康科普 / 信息展示类，但不能做诊断、开药、治疗建议类功能（这是平台合规红线）。`);
    }
  }

  // 回答前压栈（撤销上一步支持）；AI1 追问题按 extra 处理（undo 后原题重出）
  const isExtra = ['R2', 'COLOR', 'CONFLICT1', 'AI1'].includes(questionId) || String(questionId).startsWith('AIQ_');
  session.undoStack.push(JSON.stringify({
    answers: session.answers,
    defaults: session.defaults,
    conflicts_resolved: session.conflicts_resolved,
    idx: session.idx,
    extraQueue: session.extraQueue,
    last: { id: questionId, isExtra },
  }));
  if (session.undoStack.length > 30) session.undoStack.shift(); // 限制栈深

  // 存入答案字典（R2/COLOR/CONFLICT1 为流程性字段，不落标准答案）
  if (!['R2', 'COLOR', 'CONFLICT1'].includes(questionId) && ['func', 'user', 'tech', 'brainstorm'].includes(q.section)) {
    // AI 动态题（AIQ_F1 等）专用落库：labels/label 直接写**选项文案**（人话），不落 optN 这种 key
    // —— 否则 PRD 文本与 LLM 都拿不到语义，出现「opt3」裸值；槽位 id 去前缀映射（AIQ_F1 → func.F1）
    if (String(questionId).startsWith('AIQ_')) {
      const slot = questionId.slice(4);
      const opts = q.options || [];
      const lab = (k) => opts.find((o) => o.key === k)?.label || k;
      const sup = raw && raw.trim() ? `（补充：${raw.trim()}）` : '';
      if (q.value === 'multi') {
        const keys = Array.isArray(value) ? value : [];
        const labels = keys.map(lab);
        const text = `${labels.join('、')}${sup}`;
        session.answers[q.section][slot] = { q: q.text || '', labels, value: keys, label: text, raw: text };
      } else if (q.value === 'single') {
        const label = lab(value);
        const text = `${label}${sup}`;
        session.answers[q.section][slot] = { q: q.text || '', label: text, value, raw: text };
      } else {
        session.answers[q.section][slot] = { q: q.text || '', label: 'custom', value: undefined, raw: raw || '' };
      }
    } else {
      setAnswer(session, q, value, raw);
    }
  }

  // ---- 副作用 ----
  // R2：U1 含员工 → 追加员工权限问题
  if (questionId === 'U1' && (value || []).includes('staff') && !session.extraQueue.includes('R2')) {
    session.extraQueue.push('R2');
  }
  // U5 后追加主色调（可选）
  if (questionId === 'U5') session.extraQueue.push('COLOR');
  // 主色调并入 U5（color + raw）
  if (questionId === 'COLOR' && raw && raw.trim()) {
    const u5 = session.answers.user.U5;
    if (u5) {
      u5.color = raw.trim();
      u5.raw = `${u5.raw}（主色 ${raw.trim()}）`;
    }
  }
  // R2 员工权限答案并入 U1.raw
  if (questionId === 'R2') {
    const choice = value === 'all' ? '员工可看全部记录' : '员工只能代客操作，看不到名单';
    session.answers.user.U1.raw = `${session.answers.user.U1.raw}（${choice}）`;
  }
  // T2 命中 pay → 降级说明 + defaults
  if (questionId === 'T2' && (value || []).includes('pay')) {
    notices.push(PAY_DEMOTE_NOTICE);
    if (!session.defaults.some((d) => d.item === '在线支付')) {
      session.defaults.push({ item: '在线支付', value: '第二期增量', reason: '支付显著增加复杂度与合规要求' });
    }
  }
  // C8 冲突检测：F11=no 但 F12=user/both
  if (questionId === 'F11' && value === 'no') {
    const f12 = session.answers.func.F12?.label;
    if (f12 === 'user' || f12 === 'both') {
      notices.push(`注意到一个矛盾：你说不用注册登录，但又想让使用者看到自己的记录——不登录就没法区分是谁的。你想怎么处理？`);
      session.extraQueue.unshift('CONFLICT1');
    }
  }
  if (questionId === 'CONFLICT1') {
    if (value === 'fill_info') {
      session.answers.func.F12 = { label: 'user', raw: '使用者自己也能看（填名字电话即可区分）' };
      session.conflicts_resolved.push('#1 不用注册 vs 使用者看记录 → 填名字电话区分');
    } else {
      session.answers.func.F11 = { label: 'yes', raw: '需要注册账号（为解决冲突改为注册）' };
      session.conflicts_resolved.push('#1 不用注册 vs 使用者看记录 → 改为注册账号');
    }
  }

  // P3 判答回执：自由输入（B 组头脑风暴 / AI 追问）后 AI 复述确认一句（失败静默跳过）
  if (caller && raw && raw.trim() && q.value === 'free') {
    const receipt = await genReceipt(session, caller, raw.trim());
    if (receipt) notices.push(receipt);
  }

  // 小节小结话术（下一题节切换时插入）
  const nextId = session.extraQueue.length > 0 ? session.extraQueue[0] : session.queue[session.idx];
  if (nextId === 'U1') notices.push(`功能这块我记下了。接下来我问几个关于"给谁用"的问题。`);
  if (nextId === 'T1') notices.push(`使用者的情况我了解了。最后确认几个技术上的小问题。`);

  return nextStep(session, notices, caller);
}

// ---- 写入答案字典（对齐 C2 fixture 结构） ----
function setAnswer(session, q, value, raw) {
  const sec = session.answers[q.section];
  const type = session.meta.type;

  // 选项 key → 展示文案（label）
  const optionLabel = (key) => {
    const opts = q.optionsByType
      ? (q.optionsByType[type] || q.optionsByType[session.meta.baseMode] || q.optionsByType.portal || [])
      : q.options;
    const found = (opts || []).find((o) => o.key === key);
    return found ? found.label : key;
  };

  if (q.value === 'multi') {
    const keys = Array.isArray(value) ? value : [];
    // exclusive 处理：T2 选 none 时清掉其他
    const clean = q.exclusive && keys.includes(q.exclusive) ? [q.exclusive] : keys;
    const labels = clean.map(optionLabel);
    sec[q.id] = {
      labels: clean,
      raw: raw && raw.trim() ? `${labels.join('、')}（补充：${raw.trim()}）` : labels.join('、'),
    };
  } else if (q.value === 'free') {
    sec[q.id] = { label: 'custom', raw: raw || '' };
  } else {
    const label = optionLabel(value);
    sec[q.id] = {
      label: value,
      raw: raw && raw.trim() ? `${label}（补充：${raw.trim()}）` : label,
    };
  }
}

// ---- 回退上一步（A2：撤销最后一条回答，回到该问题重新作答） ----
function undo(session) {
  if (!session.undoStack || session.undoStack.length === 0) {
    return { kind: 'undo-empty', notices: [], question: null, progress: progressOf(session) };
  }
  const snap = JSON.parse(session.undoStack.pop());
  session.answers = snap.answers;
  session.defaults = snap.defaults;
  session.conflicts_resolved = snap.conflicts_resolved;
  session.idx = snap.idx;
  session.extraQueue = snap.extraQueue;
  // 追加题 → 放回队首重新出题；主队列题 → idx 退回，重新出题
  if (snap.last.isExtra) {
    session.extraQueue.unshift(snap.last.id);
  } else {
    session.idx = Math.max(0, session.idx - 1);
  }
  const res = nextQuestion(session, []);
  res.kind = 'undone';
  return res;
}

// ---- 组装 C2 答案字典（对齐 QA/fixtures/c2-answers.js） ----
function buildAnswerJson(session) {
  const brainstorm = session.answers.brainstorm || {};
  const func = { ...session.answers.func };

  // 继续迭代：I1/I2/I3 不是 C2 的标准题号（m1-normalize 的 func 白名单只有 F1-F12），
  // 会被整段丢掉 → 并入 func.F2（核心功能）的补充说明，确保「本轮改什么」真的进 PRD、进生成。
  if (func.I1 || func.I2 || func.I3) {
    const parts = [];
    if (func.I1?.raw) parts.push(`改动范围：${func.I1.raw}`);
    if (func.I2?.raw) parts.push(`具体改动：${String(func.I2.raw).slice(0, 400)}`);
    if (func.I3?.raw) parts.push(`保持不动：${String(func.I3.raw).slice(0, 200)}`);
    if (parts.length) {
      const note = `（本轮迭代 — ${parts.join('；')}）`;
      func.F2 = func.F2 ? { ...func.F2, raw: `${func.F2.raw}${note}` } : { label: 'custom', raw: note };
    }
  }
  for (const k of ['I1', 'I2', 'I3', 'I4']) delete func[k];

  // 收敛兜底（2026-10-05）：跳过完整问答的流程（单次任务「建会话即收敛」/ 基线缺失的迭代 /
  // AI 出题漏答）收敛时必填槽可能不满 → C2 必填校验直接拒掉（表现为「内容理解失败」）。
  // 按题库选项填中性默认，保证 PRD 管线可跑；用户在对话中明确回答过的槽位不会被覆盖。
  const NEUTRAL_DEFAULTS = {
    F1: 'display', F3: 'home', F4: 'provide_once',
    F10: 'form', // tool 类追加必填：漏答时按最通用的「表单提交」兜底（缺它 C2 直接拒生成）
    U1: 'customer', U2: 'tiny', U3: 'normal', U4: 'both', U5: 'simple',
    T1: 'hosted', T2: 'none', T4: 'asap', T5: 'none',
  };
  // 兜底范围 = 硬必填 + **C2 类型的追加必填**（tool → F10）。
  // 只遍历 REQUIRED_FIELDS 会漏掉 F10 → AI 漏答时 C2 必填校验拒生成（见 requiredSlots 注释）。
  const hardFields = { ...REQUIRED_FIELDS };
  for (const f of (REQUIRED_BY_TYPE[build.c2TypeOf(session.meta.type, session.meta.baseMode)] || [])) {
    hardFields.func = [...(hardFields.func || []), f];
  }
  for (const [sec, fields] of Object.entries(hardFields)) {
    if (sec === 'meta') continue;
    const target = sec === 'func' ? func : (session.answers[sec] || {});
    for (const f of fields) {
      if (!target[f] && NEUTRAL_DEFAULTS[f] !== undefined) {
        target[f] = { label: '默认', raw: NEUTRAL_DEFAULTS[f] };
      }
    }
  }

  return {
    meta: { ...session.meta },
    func,
    user: session.answers.user,
    tech: session.answers.tech,
    // 头脑风暴沉淀（仅 chat 入口有值；C2 normalize 忽略未知段，不影响生成）
    ...(Object.keys(brainstorm).length > 0 ? { brainstorm } : {}),
    defaults: session.defaults,
    pending: [],
    conflicts_resolved: session.conflicts_resolved,
  };
}

// ---- 异步推进（P2/P3：题库为主 + AI 补充追问 + AI 收尾语） ----
// 主队列（题库）与跳过规则完全不变；仅当队列走完且 caller 可用时，追加 1 条 AI 生成
// 的开放追问（free、可跳过），随后收敛。任何 LLM 失败都静默走回规则版收敛。
async function nextStep(session, notices, caller) {
  // 追加问题优先（R2/COLOR/CONFLICT1/AI1）
  if (session.extraQueue.length > 0) {
    const id = session.extraQueue.shift();
    const q = resolveQ(session, id);
    if (!q) return nextStep(session, notices, caller);
    return wrapQuestion(session, q, notices);
  }
  // AI 出题模式（input.kind='ai'）：逐题由 LLM 按挂载的 Skill/知识库生成，答案落 C2 必填槽位；
  // 槽位全满 → 收敛；AI 失败 → 返回 ai_error，由前端出「重新连接 AI」按钮重试（用户拒绝模板题兜底）
  if (session.aiMode) {
    const missing = missingSlots(session);
    // 轮数上下限（min/max）：minRounds 没达 + 槽位都答完 → 继续追问；maxRounds 到了 → 收效
    const minRounds = clarifyMinRounds(session.meta.type);
    const maxRounds = clarifyMaxRounds(session.meta.type);
    // 收效条件：**max 到了 或 (min 到了 + 槽位都答完)** —— 缺一不可，避免「设了 10 跑 3 轮就收」的问题
    if (session.aiCount >= maxRounds || (missing.length === 0 && session.aiCount >= minRounds)) {
      return finalize(session, notices, caller);
    }
    // 强制追问：槽位都答完但未达 minRounds → 走补充追问（不要求新槽位，深入挖掘/确认细节），
    // **一次性**（aiFollowed 标志）—— 防止追问跑飞
    if (missing.length === 0 && !session.aiFollowed) {
      session.aiFollowed = true;
      const fq = await genFollowupQuestion(session, caller);
      if (fq) return fq;
      // 追问失败 → 继续往下（fallback 到 finalize）
    }
    const q = await genAiQuestion(session, caller);
    if (!q) {
      return {
        kind: 'ai_error',
        notices,
        text: 'AI 暂时没连上，刚才的进度都已保存。请点击「重新连接 AI」再试一次。',
        progress: progressOf(session),
      };
    }
    session.aiCount += 1;
    session.aiCache[q.id] = q;
    return wrapQuestion(session, q, notices);
  }
  // 主队列推进（askIf 不满足 → 自动引用跳过）
  while (session.idx < session.queue.length) {
    const id = session.queue[session.idx];
    session.idx += 1;
    const q = QUESTION_MAP[id];
    if (!q) continue;
    const ctx = { type: session.meta.type, ...session.answers };
    if (q.askIf && !q.askIf(ctx)) {
      autoReference(session, id);
      continue;
    }
    return wrapQuestion(session, q, notices);
  }
  // 队列走完 → AI 补充追问（只问一次，失败跳过）
  if (caller && !session.aiAsked) {
    session.aiAsked = true;
    const fq = await genFollowup(session, caller);
    if (fq) {
      session.aiQuestion = fq;
      const r = wrapQuestion(session, fq, notices);
      // 进度展示：题库 N 题 + AI 追问 1 题
      r.progress = { ...r.progress, total: session.queue.length + 1, done: session.queue.length };
      return r;
    }
  }
  // 收敛（带 AI 收尾语，失败静默）
  return finalize(session, notices, caller);
}

// P2：根据已答内容让 LLM 生成 1 条补充追问（开放自由回答）
async function genFollowup(session, caller) {
  try {
    const raws = [];
    for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
      for (const [k, v] of Object.entries(session.answers[sec] || {})) {
        if (v && v.raw) raws.push(`${k}: ${v.raw}`);
      }
    }
    const prompt = [
      langRuleOf(session),
      '',
      `用户${session.meta.nickname}想在 pickai.work 做一个「${session.meta.type_name || session.meta.type}」类型的应用，项目名「${session.meta.project_name || '未命名'}」。`,
      '固定题库已经问完，以下是已收集的需求信息：',
      raws.join('\n') || '（用户几乎没有提供信息）',
      '',
      '请提出 1 条最能帮助明确需求的补充追问。要求：',
      '1. 开放式问题，让用户自由回答，不要出选择题；',
      '2. 不要重复上面已问过的内容；',
      '3. 挑信息最模糊、最影响成品效果的一处来问；',
      '4. 亲切口语，一句话，不超过 60 字。',
      '只输出 JSON，格式：{"question":"追问内容"}',
    ].join('\n');
    const raw = await caller(prompt, { maxTokens: 200, temperature: 0.7, timeout: 20000, json: true });
    const obj = llm.parseJson(raw);
    const text = obj && typeof obj.question === 'string' ? obj.question.trim() : '';
    if (!text || text.length > 120) return null;
    return { id: 'AI1', section: 'brainstorm', label: 'AI 追问', text, value: 'free', optional: true, isExtra: true };
  } catch {
    return null; // LLM 任何异常 → 跳过追问直接收敛
  }
}

// P3：自由输入后的 AI 回执（一句复述确认；失败返回 null 静默跳过）
async function genReceipt(session, caller, raw) {
  try {
    const prompt = [
      // 回执的样本 = 用户刚输入的这段话（比历史答案更准）
      llm.langRuleLine(raw),
      '',
      `用户${session.meta.nickname}刚刚在需求对话里自由输入了一段话：`,
      `「${raw.slice(0, 500)}」`,
      '',
      '请用一句不超过 40 字、**与用户这段话相同语言**的回执确认收到，并自然地点出其中的关键意图。',
      '要求：亲切口语、不复述原句、不提问、不要任何前后缀。直接输出这一句话。',
    ].join('\n');
    const text = await caller(prompt, { maxTokens: 100, temperature: 0.6, timeout: 15000 });
    if (typeof text !== 'string') return null;
    const line = text.trim().split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
    return line && line.length <= 80 ? line : null;
  } catch {
    return null;
  }
}

// P3：收敛（组装 answerJson + 可选 AI 收尾语）
// AI 出题模式的摘要视图：按挂载的 Skill（格式规范）+ 知识库，把已答内容组织成自定义分节
// 失败 → null（前端回退固定格式：这个项目/给谁用/技术说明）
async function genSummaryView(session, caller) {
  const raws = [];
  for (const sec of ['func', 'user', 'tech', 'brainstorm']) {
    for (const [k, v] of Object.entries(session.answers[sec] || {})) {
      if (v && (v.raw || (Array.isArray(v.value) && v.value.length))) {
        raws.push(`${k}: ${Array.isArray(v.value) ? v.value.join('、') : ''}${v.raw ? ` ${v.raw}` : ''}`.trim());
      }
    }
  }
  let skillText = '';
  let knowledgeText = '';
  try {
    const ids1 = Array.isArray(session.meta.chatSkills) ? session.meta.chatSkills : [];
    const ids2 = Array.isArray(session.meta.chatKnowledge) ? session.meta.chatKnowledge : [];
    const wf = build.getWorkflowConfig(session.meta.type);
    const extras = build.llmNodeExtras('chat', {
      ...wf, nodeSkills: { chat: ids1 }, nodeKnowledge: { chat: ids2 },
    }, session.meta.output);
    skillText = extras.skillText.slice(0, 3000);
    knowledgeText = extras.knowledgeText.slice(0, 3000);
  } catch { /* 加载失败 = 不注入 */ }
  const prompt = [
    `用户${session.meta.nickname}刚和 pickai.work 聊完需求，项目「${session.meta.project_name || '未命名'}」（${session.meta.type_name || session.meta.type}）。`,
    skillText ? `以下是这个工作流的格式规范（Skill），需求摘要的分节与呈现方式必须遵循它：\n${skillText}` : '',
    knowledgeText ? `业务参考资料（知识库）：\n${knowledgeText}` : '',
    '收集到的全部需求信息：',
    raws.join('\n') || '（用户几乎没提供信息）',
    '',
    langRuleOf(session),
    '',
    '请把这些信息整理成一份「需求确认摘要」。要求：',
    '1. 按 Skill 的格式规范组织分节（没有格式规范时按业务逻辑自行分 3-5 节）；',
    '2. 每节一个 title，节内 2-8 个条目（label = 条目名，value = 内容）；',
    '3. value 只能来自上面收集到的信息，禁止编造；',
    '4. 语言与收集到的需求信息一致（中文就用简体中文，English 就用 English）、口语；label 不超过 8 字；',
    '5. 只输出 JSON，格式：{"sections":[{"title":"分区标题","items":[{"label":"条目名","value":"内容"}]}]}',
  ].filter(Boolean).join('\n');
  const raw = await caller(prompt, { maxTokens: 800, temperature: 0.5, timeout: 30000, json: true });
  const obj = llm.parseJson(raw);
  if (!obj || !Array.isArray(obj.sections)) return null;
  const sections = obj.sections
    .filter((s) => s && typeof s.title === 'string' && s.title.trim() && Array.isArray(s.items) && s.items.length)
    .slice(0, 6)
    .map((s) => ({
      title: String(s.title).trim().slice(0, 20),
      items: s.items
        .filter((it) => it && typeof it.label === 'string' && typeof it.value === 'string' && it.label.trim())
        .slice(0, 8)
        .map((it) => ({ label: it.label.trim().slice(0, 8), value: String(it.value).trim().slice(0, 120) })),
    }))
    .filter((s) => s.items.length >= 2);
  return sections.length ? { sections } : null;
}

async function finalize(session, notices, caller) {
  session.done = true;
  session.answerJson = buildAnswerJson(session);
  let closing = null;
  // AI 出题模式：摘要视图也按挂载的 Skill/知识库生成（失败 → 前端回退固定格式）
  let summaryView = null;
  if (session.aiMode && caller) {
    try { summaryView = await genSummaryView(session, caller); } catch { summaryView = null; }
  }
  if (caller) {
    try {
      const raws = [];
      for (const sec of ['func', 'user', 'tech']) {
        for (const [, v] of Object.entries(session.answers[sec] || {})) {
          if (v && v.raw) raws.push(v.raw);
        }
      }
      const prompt = [
        langRuleOf(session),
        '',
        `用户${session.meta.nickname}刚和 pickai.work 聊完需求，要做的项目是「${session.meta.project_name || '未命名'}」（${session.meta.type_name || session.meta.type}）。`,
        `收集到的要点：${raws.slice(0, 12).join('；').slice(0, 600)}`,
        '',
        '请写一句收尾话术，告诉用户需求已经记全了、接下来会整理成需求方案。',
        '要求：亲切自然、一句、不超过 50 字、提到项目名、不承诺效果。直接输出这句话。',
      ].join('\n');
      const text = await caller(prompt, { maxTokens: 100, temperature: 0.6, timeout: 15000 });
      if (typeof text === 'string') {
        const line = text.trim().split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
        if (line && line.length <= 80) closing = line;
      }
    } catch { /* 收尾语失败静默 */ }
  }
  return {
    kind: 'done',
    notices,
    answerJson: session.answerJson,
    summaryView, // AI 出题模式：按 Skill 生成的自定义摘要结构（null = 前端回退固定格式）
    progress: progressOf(session),
    ...(closing ? { closing } : {}),
  };
}

module.exports = {
  createSession, handleAnswer, nextQuestion, nextStep, undo, buildAnswerJson,
  // 供验证脚本 / 中台配置使用（槽位跳过 A/D 方案，2026-10-10）
  fillSkipDefault, requiredSlots, missingSlots, MAX_AI_SKIP, SKIP_RAW, CLARIFY_PRESETS, clarifySlotCatalog,
};
