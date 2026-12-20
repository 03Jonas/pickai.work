/**
 * pickai.work · AI 测试通道执行器（2026-10-09）
 *
 * 【做什么】中台下一条测试指令 → 以「AI 测试组」里某个**真实账号**的身份，跑一遍用户端完整流程：
 *   建会话 → 需求对话（多轮）→ 生成需求书 → 确认 → 启动构建 → 轮询到终态。
 *   产物天然落在该账号名下（项目名 `AI+…`），人工登录该账号「我的项目」查看即可 —— 不做独立报告页。
 *
 * 【身份怎么来】`auth.createToken(该账号)` 签发 token，然后**走 HTTP 自调本服务 /api/***。
 *   与浏览器同一套接口 + 同一套鉴权（guard/ownsSession/ownsTask）→ AI 能做的 = 该账号能做的，
 *   权限边界天然正确；且 LLM 调用由服务端 `callerFor(session.meta)` 按会话归属用户取 Key
 *   → 自动使用**该账号自己的 BYOK**（用户已拍板：接受消耗其 Key）。
 *
 * 【谁在答题】需求对话是「AI 问 / 用户答」多轮 —— 由**中台 LLM（平台兜底模型）**扮演用户逐轮作答。
 *   （口径：中台下达指令用中台 LLM；用户端执行用用户端 LLM。）
 *
 * 【完成口径】2026-10-10 用户拍板：**跑到「构建已启动」即视为已完成**。
 *   run 在 POST /build 拿到 taskId 后立刻落 `done`（步骤「完成（构建已启动）」）并放行串行队列 ——
 *   中台「工作流指令化」列表不再显示「运行中」等构建跑完，人工去该账号「我的项目」看产物即可。
 *   构建结果仍由后台观察协程（watchBuild）**只记日志**，不改状态。
 *
 * 【并发】串行队列：同一时刻只跑一个 run（构建要占沙箱与 LLM 配额，串行最稳，且便于排查）。
 */
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const llm = require('./llm.cjs');

const PORT = Number(process.env.JAI_SERVER_PORT || 3101);
const BASE = `http://127.0.0.1:${PORT}/api`;
const MAX_TURNS = 40;                       // 对话轮次上限（防跑飞）
const RETRY_MAX_KEY = 'ai_test_retry_max';  // kv：用户端 AI 断线重试次数（中台「测试工作流」可配）
const RETRY_MAX_DEFAULT = 5;
const RETRY_MAX_LIMIT = 10;
const BUILD_RETRY_MAX = 2;                  // 构建阶段失败重跑次数（仅对 LLM 调用 / 网络类**可恢复**失败）
const POLL_MS = 5000;                       // 构建轮询间隔
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;    // 构建最长等待
const TERMINAL = new Set(['DELIVERED', 'FAILED', 'STOPPED']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 以某账号 token 调本服务（与前端同一套接口） */
function mkApi(token) {
  return async (method, p, body) => {
    const res = await fetch(BASE + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
    return data;
  };
}

/** 追加一行日志（保留最近 300 行） */
function log(run, line) {
  // 本地时区时间戳（原用 toISOString = UTC，与页面按本地时区显示的「发起时间」差 8 小时，2026-10-11 修）
  const d = new Date();
  const at = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  run.log = [...(run.log || []), `${at}  ${line}`].slice(-300);
  db.saveAiRun(run);
}
function setStep(run, step) { run.step = step; db.saveAiRun(run); }

/**
 * 生成项目名：`AI+<指令摘要> <MMDD-HHmm>`（时间戳既便于区分多次运行，也天然避开重名拦截）
 */
function makeProjectName(instruction) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  const brief = String(instruction || '').replace(/\s+/g, ' ').trim().slice(0, 12) || '测试';
  return `AI+${brief} ${stamp}`;
}

/**
 * 中台 LLM 扮演用户，回答一个需求澄清问题
 *
 * **按输入语言执行**（2026-10-11 补充）：答案语言必须与**中台指令**的语言一致 ——
 * 需求对话的答案会一路流进 C1 摘要 / C2 需求书 / 生成提示词，是「整条工作流产出语言」的源头。
 * 只靠 `chat()` 自动追加的 `LANG_FOLLOW`（「跟随用户输入」）**不够**：本函数给模型的 body 里
 * 混着中文脚手架（【问题】【要求】等），模型会跟着脚手架走 → 英文指令照样答出中文。
 * 故由调用方传入 `langRule`（`llm.langRuleLine(run.instruction, 回退语言)`）显式钉死输出语言。
 *
 * @param {string} [langRule] 语言要求串（最高优先级）；缺省则退化为 LANG_FOLLOW 的默认行为
 * @returns {{questionId:string, value?:string|string[], raw?:string}}
 */
async function answerQuestion(caller, q, run, langRule) {
  const kind = q.value || 'free';
  const options = Array.isArray(q.options) ? q.options : [];
  // ⚠️ 选项的取值字段是 **`key`**（问题库 / wrapQuestion 给的都是 {key,label,desc}，前端 ChatPage 也用 o.key），
  //    **不是 `value`** —— 取错字段会得到字符串 "undefined" 并当成答案提交（2026-10-09 踩过两次：
  //    第一次是选项为空仍按选项作答，第二次是字段名写错，日志里答出 "undefined"）。
  const values = options.map((o) => String((o && (o.key ?? o.value)) ?? '')).filter(Boolean);
  // 选项为空（自定义工作流没配选项 / AI 出题动态题）或结构异常 → 退回自由文本作答
  const asFree = kind === 'free' || values.length === 0;
  const opts = options
    .map((o) => `${(o && (o.key ?? o.value)) ?? ''} = ${(o && (o.label || o.desc)) || ''}`)
    .filter((s) => !s.startsWith('undefined'));
  const head = [
    '你在扮演一位真实用户，正在回答产品需求澄清问题。只输出答案本身，不要解释、不要加引号。',
    langRule, // 「按指令语言执行」（最高优先级）：见 answerQuestion 文档注释
  ].filter(Boolean).join('\n\n');
  const body = [
    `【本次测试的需求（来自中台指令）】\n${run.instruction}`,
    `【问题】${q.label || ''}\n${q.text || ''}`,
    asFree
      ? '【要求】用一段自然语言回答（1~3 句）。'
      : `【可选值】\n${opts.join('\n')}\n【要求】只回一个值${kind === 'multi' ? '（可多选，用逗号分隔）' : ''}。`,
  ].join('\n\n');

  const raw = String((await caller(body, { systemPrompt: head, maxTokens: 300 })) || '').trim();

  if (asFree) return { questionId: q.id, raw: raw || '按你的建议来' };

  // single / multi：把 LLM 输出映射回选项 key（宽松匹配，匹配不到就退第一个，绝不产生 undefined）
  const picked = values.filter((v) => raw.includes(v));
  if (kind === 'multi') {
    return { questionId: q.id, value: picked.length ? picked : [values[0]] };
  }
  return { questionId: q.id, value: picked[0] || values[0] };
}

/**
 * 用户端 AI 断线时自动重试（等价于人工点「重新连接 AI」），次数由中台「重试设置」决定。
 * ⚠️ 重试**不能重复提交上一轮答案** —— 该轮答案服务端已处理完（写库 + idx 推进），重提会重复推进。
 *    做法：传一个**未知 questionId**，服务端 `resolveQ` 返回 null → 直接走 `nextStep` 重新出题。
 * 间隔递增退避（3s / 5s / 7s …），断线多为限流或瞬时抖动，退避比固定间隔更容易救回。
 */
async function retryAiError(api, run, cur) {
  const max = getRetryMax();
  for (let i = 0; cur && cur.kind === 'ai_error' && i < max; i += 1) {
    const wait = 3000 + i * 2000;
    log(run, `用户端 AI 断线，重试第 ${i + 1}/${max} 次（${Math.round(wait / 1000)}s 后）…`);
    await sleep(wait);
    cur = await api('POST', '/chat', { sessionId: run.sessionId, answer: { questionId: '__ai_retry__' } });
  }
  return cur;
}

/** 读「AI 断线重试次数」配置（kv；**缺省 5**，上限 10，0 = 不重试） */
function getRetryMax() {
  const raw = db.kvGet(RETRY_MAX_KEY);
  // ⚠️ 必须先判空：`kvGet` 对不存在的 key 返回 **null**，而 `Number(null) === 0` ——
  //    直接 Number() 会把「从未设置」误判成「用户设为 0（不重试）」，导致**默认 5 永不生效**
  //    （2026-10-11 修；本地库恰好存着 "5" 才掩盖了该缺陷）。空串同理。
  if (raw === null || raw === undefined || String(raw).trim() === '') return RETRY_MAX_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return RETRY_MAX_DEFAULT;
  return Math.min(RETRY_MAX_LIMIT, Math.floor(n));
}

/** 写「AI 断线重试次数」配置 */
function setRetryMax(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0 || v > RETRY_MAX_LIMIT) {
    return { ok: false, status: 400, error: `重试次数需为 0~${RETRY_MAX_LIMIT} 的整数` };
  }
  db.kvSet(RETRY_MAX_KEY, String(Math.floor(v)));
  return { ok: true, retryMax: getRetryMax() };
}

/**
 * 构建阶段失败是否值得重跑。
 * 只对 **LLM 调用 / 网络类**失败重跑（限流、超时、连接中断 —— 多为瞬时抖动，重跑能救回）；
 * 内容/配置类失败（需求缺失、生成内容不合规、产物校验不过）重跑也是同样结果，不浪费额度。
 */
function isRetryableBuildError(msg) {
  const s = String(msg || '');
  if (!s) return false;
  return /LLM|调用失败|超时|timeout|网络|fetch|ECONN|ETIMEDOUT|socket|429|50\d/i.test(s);
}

/**
 * 轮询构建任务到终态
 * @param {(status:string, task:object)=>void} onStatus 状态变化回调（由调用方决定记日志 / 改步骤）
 */
async function pollBuild(api, taskId, onStatus) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < BUILD_TIMEOUT_MS) {
    const r = await api('GET', `/build/${taskId}`);
    const t = r.task || r;
    if (t && t.status && t.status !== last) {
      last = t.status;
      if (typeof onStatus === 'function') onStatus(t.status, t);
    }
    if (t && TERMINAL.has(t.status)) return t;
    await sleep(POLL_MS);
  }
  throw new Error('构建超时（超过 30 分钟未到终态）');
}

/** 跑一个 run 的主体流程 */
async function runOne(run) {
  const user = db.findUserById(run.userId);
  if (!user) throw new Error('账号不存在或已被删除');
  const api = mkApi(auth.createToken(user));

  // ---- 「按输入语言执行」（2026-10-11 补充）----
  // **适用范围**：本次 run 的**全流程** —— 需求对话（中台 LLM 答题）→ 需求书 → 生成/自检/打包；
  //   即凡「以内容语言为准」的环节都跟随指令语言（用户端 C1 出题 / C2 / c5 生成本就遵循输入语言）。
  // **判定**：`llm.detectInputLang(指令)` —— 含汉字=中文；不含汉字=「非中文」（按指令原文匹配具体语种）。
  // **不一致时**：指令语言**优先**，账号语言（工作流默认语言）只在指令无法判定语言时兜底。
  // **回退**：指令为空已被 startRun 拦下；纯符号/数字等无法判定 → 用账号语言；账号未设语言 → 简体中文。
  const insLang = llm.detectInputLang(run.instruction);
  const fallbackName = llm.LANG_NAME[db.getUserLang(user.id) || 'zh'] || llm.LANG_NAME.zh;
  const langRule = llm.langRuleLine(run.instruction, fallbackName);
  log(run, `指令语言：${insLang === 'zh' ? '中文' : insLang === 'non-zh' ? '非中文（按指令原文匹配）' : `无法判定 → 回退「${fallbackName}」`}｜本次执行全程按该语言产出`);

  // 1) 建会话（项目名 AI+…）
  // nickname：服务端对缺省值有兜底文案「朋友」（`c1-mock.cjs` 的 `rest.nickname || '朋友'`）——
  // AI 测试显式传**该账号的用户名**，与用户端向导（默认填用户名）语义一致。
  setStep(run, '建会话');
  let s = await api('POST', '/session', {
    meta: { type: run.workflow, project_name: run.projectName, nickname: user.username },
  });
  run.sessionId = s.sessionId;
  db.saveAiRun(run);
  log(run, `会话已建：${s.sessionId}｜项目名「${run.projectName}」｜首步 kind=${s.kind || '未知'}`);
  // 首步也允许 AI 断线重试（会话已建，重试只重新出题）
  s = await retryAiError(api, run, s);
  // 首步必须是「提问」或（单次任务型的）「已收敛」——否则说清楚原因，别让上层只看到「对话未收敛」
  // 注：c1-mock 的 blocked / ai_error 详情都在 **text** 字段（不是 error）
  if (s.kind === 'blocked') throw new Error(`输入被合规拦截：${s.text || s.error || '命中敏感词'}`);
  if (s.kind && s.kind !== 'question' && s.kind !== 'done') {
    throw new Error(`会话未能进入需求对话（kind=${s.kind}${s.text || s.error ? `：${s.text || s.error}` : ''}）—— 常见原因：该账号未绑定可用的 API Key`);
  }

  // 2) 需求对话：中台 LLM 扮演用户逐轮作答，直到收敛
  const caller = llm.makeCaller(null, { byokOnly: false }); // 中台 LLM（平台兜底）
  if (!caller) throw new Error('平台未配置可用模型（请先在「模型管理」启用一个）');
  let cur = s;
  let turns = 0;
  while (cur && cur.kind === 'question') {
    turns += 1;
    if (turns > MAX_TURNS) throw new Error(`对话轮次超过上限（${MAX_TURNS}），疑似未收敛`);
    const q = cur.question;
    setStep(run, `需求对话（第 ${turns} 问：${q.label || q.id}）`);
    const answer = await answerQuestion(caller, q, run, langRule);
    // 日志显示人话：选项类带出 label（AI 出题模式的 key 是 opt1/opt2 这种序号，光看 key 认不出内容）
    const shown = answer.value !== undefined
      ? (Array.isArray(answer.value) ? answer.value : [answer.value])
        .map((v) => {
          const o = (Array.isArray(q.options) ? q.options : []).find((x) => String(x && (x.key ?? x.value)) === String(v));
          return o && (o.label || o.desc) ? `${v}（${o.label || o.desc}）` : String(v);
        }).join('、')
      : String(answer.raw || '');
    log(run, `答「${q.label || q.id}」→ ${shown}`);
    cur = await api('POST', '/chat', { sessionId: run.sessionId, answer });
    if (cur && cur.kind === 'blocked') throw new Error(`输入被合规拦截：${cur.text || cur.error || '命中敏感词'}`);
    // 用户端 AI 出题偶发断线 → 自动「重新连接」（最多 5 次，递增退避；见 retryAiError 注释）
    cur = await retryAiError(api, run, cur);
    if (cur && cur.kind === 'ai_error') {
      const tried = getRetryMax();
      throw new Error(`用户端 LLM 异常${tried > 0 ? `（已重试 ${tried} 次）` : ''}：${cur.text || cur.error || '模型未返回内容（请检查该账号绑定的 API Key / 模型是否可用）'}`);
    }
  }
  log(run, `需求对话收敛（共 ${turns} 轮）`);

  // 3) 需求书 → 确认
  setStep(run, '生成需求书');
  const prd = await api('POST', '/prd', { sessionId: run.sessionId, edits: {} });
  // ⚠️ /prd 对「必填槽缺失」返回的是 **HTTP 200 + ok:false**（不是 4xx），不拦就会继续
  //    /prd/confirm 拿 400「需求书未生成或生成失败」，真实缺口（如 func.F10）被这句通用文案吞掉，
  //    表现为「所有测试任务都是同一个玄学失败」。必须在这里把缺口原文抛出来。
  if (prd && prd.ok === false) {
    const missing = Array.isArray(prd.missing) && prd.missing.length ? `缺必填项 ${prd.missing.join('、')}` : '';
    throw new Error([
      '需求书生成失败',
      prd.step === 'required' ? '（C2 必填校验未过）' : '',
      missing || prd.error || '原因未知',
    ].filter(Boolean).join('：'));
  }
  if (prd && prd.aiError) log(run, `需求书 AI 摘要/正文未完全生成：${prd.aiError.message || prd.aiError.code}（按骨架继续）`);
  setStep(run, '确认需求书');
  await api('POST', '/prd/confirm', { sessionId: run.sessionId });
  log(run, '需求书已生成并确认');

  // 4) 启动构建 —— **到此即为「跑通」**（用户口径 2026-10-10）：
  //    中台「工作流指令化」在「构建已启动」就标记为已完成，不等构建终态（构建/交付在用户端继续跑）。
  setStep(run, '构建中');
  const b = await api('POST', '/build', { sessionId: run.sessionId });
  const taskId = b.taskId || b.id;
  if (!taskId) throw new Error('构建未返回 taskId');
  run.taskId = taskId;
  db.saveAiRun(run);
  log(run, `构建已启动：${taskId}`);
  return { started: true, taskId };
}

/** 串行队列里是否还有别的任务（用于避免后台重跑与队列内构建并发） */
function queueBusy(exceptId) {
  return db.listAiRuns().some((r) => r.id !== exceptId && (r.status === 'queued' || r.status === 'running'));
}

/**
 * 后台观察构建结果（2026-10-10）
 * run 已在「构建已启动」标记 done 且**不再占用串行队列**，所以这里是一个**游离的观察协程**：
 *   ① 状态变化只**追加日志**，绝不改 run.status —— 不能把已完成的记录翻回失败/运行中；
 *   ② 可恢复失败（LLM / 网络类）自动重跑构建，但**仅当队列里没有别的任务**（否则跳过，避免并发构建抢沙箱/配额）。
 * 进程重启会丢掉观察（run 已是 done，不影响状态，只少几行日志）。
 */
async function watchBuild(runId, taskId) {
  const note = (line) => { const cur = db.loadAiRun(runId); if (cur) log(cur, line); };
  try {
    const cur0 = db.loadAiRun(runId);
    const user = cur0 && db.findUserById(cur0.userId);
    if (!user || !taskId) return;
    const api = mkApi(auth.createToken(user));
    const onStatus = (s) => note(`构建状态：${s}`);
    let t = await pollBuild(api, taskId, onStatus);
    for (let i = 0; t && t.status === 'FAILED' && isRetryableBuildError(t.error) && i < BUILD_RETRY_MAX; i += 1) {
      if (queueBusy(runId)) {
        note('构建失败（瞬时故障类），但队列里还有其他任务 → 跳过自动重跑');
        break;
      }
      note(`构建失败（${String(t.error || '').slice(0, 60)}），后台重跑第 ${i + 1}/${BUILD_RETRY_MAX} 次…`);
      await sleep(5000 + i * 5000);
      const sid = (db.loadAiRun(runId) || {}).sessionId;
      if (!sid) break;
      const again = await api('POST', '/build', { sessionId: sid });
      const tid = again.taskId || again.id;
      if (!tid) break;
      const r2 = db.loadAiRun(runId);
      r2.taskId = tid;
      db.saveAiRun(r2);
      note(`重新构建：${tid}`);
      t = await pollBuild(api, tid, onStatus);
    }
    if (t) {
      note(t.status === 'DELIVERED'
        ? '构建结束：DELIVERED（产物见该账号「我的项目」）'
        : `构建结束：${t.status}${t.error ? ` — ${String(t.error).slice(0, 80)}` : ''}`);
    }
  } catch (e) {
    note(`构建观察结束：${String((e && e.message) || e)}`);
  }
}

// ---- 串行队列 ----
let tail = Promise.resolve();

/** 执行（内部：状态流转 + 异常兜底） */
async function execute(runId) {
  const run = db.loadAiRun(runId);
  if (!run || run.status !== 'queued') return;
  run.status = 'running';
  run.startedAt = new Date().toISOString();
  db.saveAiRun(run);
  try {
    const t = await runOne(run);
    const cur = db.loadAiRun(runId) || run;
    if (cur.status === 'stopped') return; // 已被人工停止，保留 stopped
    // 跑到「构建已启动」即完成（用户口径 2026-10-10）：不等构建终态，立刻放行队列
    cur.status = 'done';
    cur.step = '完成（构建已启动）';
    cur.error = null;
    cur.finishedAt = new Date().toISOString();
    db.saveAiRun(cur);
    log(cur, '标记完成：构建已启动（构建/交付在用户端继续，产物见该账号「我的项目」）');
    watchBuild(runId, t && t.taskId).catch(() => { /* 内部已兜底 */ }); // 后台观察构建结果：只记日志，不改状态、不占队列
  } catch (e) {
    const cur = db.loadAiRun(runId) || run;
    if (cur.status === 'stopped') return; // 已被人工停止，保留 stopped
    cur.status = 'failed';
    cur.step = '失败';
    cur.error = String((e && e.message) || e);
    cur.finishedAt = new Date().toISOString();
    db.saveAiRun(cur);
    log(cur, `失败：${cur.error}`);
  }
}

/** 入队（同一时刻只跑一个；调用方拿到 runId 即可） */
function enqueue(runId) {
  tail = tail.then(() => execute(runId)).catch(() => { /* execute 内部已兜底 */ });
  return runId;
}

/** 建 run 并入队 */
function startRun({ userId, workflow, instruction, createdBy }) {
  const user = db.findUserById(userId);
  if (!user) return { ok: false, status: 404, error: '账号不存在' };
  if (user.role === 'admin') return { ok: false, status: 400, error: '中台账号不能作为测试账号' };
  const ins = String(instruction || '').trim();
  if (!ins) return { ok: false, status: 400, error: '请填写测试指令' };
  const id = `airun_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const run = {
    id, userId: user.id, username: user.username, workflow: workflow || null,
    instruction: ins, projectName: makeProjectName(ins),
    status: 'queued', step: '排队中', log: [], createdBy: createdBy || null,
    createdAt: new Date().toISOString(),
  };
  db.saveAiRun(run);
  enqueue(id);
  return { ok: true, run: db.loadAiRun(id) };
}

/** 人工停止：标记 stopped + 尝试停掉在跑的构建 */
async function stopRun(runId) {
  const run = db.loadAiRun(runId);
  if (!run) return { ok: false, status: 404, error: '任务不存在' };
  if (run.status === 'done' || run.status === 'failed') return { ok: false, status: 400, error: '任务已结束' };
  run.status = 'stopped';
  run.step = '已停止';
  run.finishedAt = new Date().toISOString();
  db.saveAiRun(run);
  if (run.taskId) {
    try {
      const user = db.findUserById(run.userId);
      if (user) await mkApi(auth.createToken(user))('POST', `/build/${run.taskId}/stop`, {});
    } catch { /* 停止失败不影响标记 */ }
  }
  log(run, '人工停止');
  return { ok: true, run: db.loadAiRun(runId) };
}

module.exports = { startRun, stopRun, makeProjectName, answerQuestion, getRetryMax, setRetryMax, isRetryableBuildError };
