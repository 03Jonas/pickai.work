/**
 * pickai.work · LLM 调用基建（F 主线：C1 接真 LLM · P1）
 * Key 解析优先级：
 *   1. 用户 BYOK（users.api_key + api_key_meta，绑定时已 verifyKey 真实验证）
 *   2. 平台兜底（model_configs：is_default=1 且 status='active'）
 *   3. 都没有 → 返回 null，调用方静默降级走规则版（对话不死）
 * 协议：OpenAI 兼容 /chat/completions（node22 内置 fetch）
 * 降级边界：无 Key / 网络失败 / 超时 / 非 200 / 解析失败 → 一律返回 null，绝不让对话挂掉
 */

const db = require('./db.cjs');
const outbound = require('./outbound.cjs'); // 安全 P0 · H-4：出站地址守卫（BYOK apiBase SSRF）

// ---- Key/模型配置解析 ----
// byokOnly=true（D5 定盘）：只用该用户自己的 BYOK，无 Key → null（绝不偷用平台兜底 Key）
// 平台兜底仅供中台自身调用（工作流试跑等，userId=null + byokOnly=false）
function resolveConfig(userId, byokOnly = false) {
  if (userId) {
    try {
      const u = db.findUserById(userId);
      if (u && u.api_key && u.api_key_meta) {
        const m = typeof u.api_key_meta === 'string' ? JSON.parse(u.api_key_meta) : u.api_key_meta;
        if (m && m.model && m.verifiedAt && m.apiBase) {
          const base = String(m.apiBase).replace(/\/+$/, '');
          // 安全 P0 · H-4：绑定入口已做全量（含 DNS）校验；此处对**存量绑定**做同步兜底，
          // 防止修复前绑定的内网 apiBase 继续被当作跳板（用户重新绑定时会被明确拦下）。
          if (!outbound.privateAllowed() && outbound.isBlockedUrlSync(base)) return null;
          return { apiKey: u.api_key, model: m.model, apiBase: base, source: 'byok' };
        }
      }
    } catch { /* meta 损坏 → 按无 Key 处理 */ }
  }
  if (byokOnly) return null;
  try {
    const d = db.defaultModel();
    if (d && d.api_key && d.model) {
      return {
        apiKey: d.api_key,
        model: d.model,
        apiBase: String(d.api_base || 'https://api.openai.com/v1').replace(/\/+$/, ''),
        source: 'platform',
      };
    }
  } catch { /* 表不存在等 → 无 LLM */ }
  return null;
}

// ---- 单次调用：prompt → string | null ----
// 语言要求（2026-10-07 调整）：AI 产出**跟随用户输入内容的语言**，不再硬编码中文。
// ⚠️ 只说"跟随输入"不够：提示词主体是中文，模型会跟着指令语言走 —— 故显式声明
//    「本提示词的语言不代表输出语言」。供 server 层各 prompt 复用；
//    中台 admin-api 的 langLine 是同语义的另一份实现（额外带输入语言判定）。
const LANG_FOLLOW = '语言要求（最高优先级）：始终使用与用户输入相同的语言（用户用中文就用简体中文，用 English 就用 English，其它同理）。注意：本提示词是中文写成的，那只是提示词自身的语言，**不代表输出语言**；代码、JSON 字段名与专有名词除外。';
const DEFAULT_SYSTEM = `你是 pickai.work 平台的 AI 助手，面向不懂技术的普通用户，说话亲切自然、不堆术语。${LANG_FOLLOW}`;

// ---- 「按输入语言执行」判定（全站统一口径，2026-10-11 收敛到一处）----
// admin-api.langLine（生成工作流/Skill 场景）与 ai-test（中台「工作流指令化」场景）共用本函数。
const LANG_NAME = { zh: '简体中文', en: 'English', fr: 'Français', ms: 'Bahasa Melayu', th: 'ไทย' };

/**
 * 输入语言判定：
 *   · 含 CJK 汉字（U+4E00–U+9FFF）→ `'zh'`
 *   · 非空且不含汉字               → `'non-zh'`（**不猜**具体语种：由模型按输入原文自行匹配）
 *   · 空 / 全空白                  → `null`（调用方回退「账号语言 / 工作流默认语言」）
 *
 * 为何只做二值判定：本平台**全部提示词与内置 Skill 都是中文** —— 产出语言跑偏**只会**跑成中文，
 * 故只需回答「输入是不是中文」即可覆盖全部实际分歧；多语种识别既无必要，误判代价还更高。
 */
function detectInputLang(sample) {
  const s = String(sample == null ? '' : sample).trim();
  if (!s) return null;
  return /[\u4e00-\u9fff]/.test(s) ? 'zh' : 'non-zh';
}

/**
 * 「按输入语言执行」语言要求串（最高优先级）。与 admin-api.langLine 同语义，
 * 供**非「生成工作流」**的场景复用（中台「工作流指令化」按指令语言跑完整流程即用它）。
 *
 * ⚠️ 实战教训（T32~T35）：只说「跟随输入」**不够** —— 提示词主体是中文，模型会跟着**指令语言**走
 * （实测：英文指令照样产出中文）。故必须显式声明「本提示词的语言 ≠ 输出语言」并把判定结论写死。
 *
 * @param {string} sample 输入内容（如中台指令原文）
 * @param {string} [fallbackName] 无法判定语言时的回退语言名（账号语言 / 工作流默认语言）
 */
function langRuleLine(sample, fallbackName) {
  const v = detectInputLang(sample);
  const verdict = v === 'zh'
    ? '本次输入使用的是**中文**，因此输出用简体中文。'
    : v === 'non-zh'
      ? '本次输入**没有使用中文**（用的是其它语言）—— 输出必须使用与输入内容相同的语言，**绝对不要输出中文**。'
      : `本次输入无法判定语言，此时使用 ${fallbackName || LANG_NAME.zh}。`;
  return [
    '【语言要求（最高优先级）】**输出语言只由「输入内容」决定**，与其它一切无关。',
    '⚠️ 本提示词本身是用中文写成的（其中的中文字段说明、示例同理）—— 那只是提示词的语言，**不代表你的输出语言**。',
    verdict,
    '不要夹杂其它语言（专有名词、代码标识符与 JSON 字段名除外）。',
  ].join('\n');
}
async function chat(config, prompt, opts = {}, fetchImpl = fetch) {
  if (!config || !prompt) return null;
  const {
    maxTokens = 512,
    temperature = 0.6,
    timeout = 30000,
    json = false, // 请求 JSON 输出（response_format；不支持该参数的服务商由 prompt 约束兜底）
    systemPrompt, // 中台工作流节点级覆盖（D4：整体替换 system 人设）
    systemAppend, // 中台工作流节点级追加（挂载 skill 的领域知识）
  } = opts;
  let system = (typeof systemPrompt === 'string' && systemPrompt.trim()) ? systemPrompt.trim() : DEFAULT_SYSTEM;
  // 语言跟随是平台级硬要求（2026-10-07）：中台节点提示词「整体替换」人设时，若不补回这条，
  // 中文提示词 + 中文知识库会把输出语言带成中文（用户英文提问却回中文的根因）。
  if (!system.includes('语言要求（最高优先级）')) system += `\n\n${LANG_FOLLOW}`;
  if (typeof systemAppend === 'string' && systemAppend.trim()) system += `\n\n## 领域知识包（skill）\n${systemAppend.trim()}`;
  let res;
  try {
    res = await fetchImpl(`${config.apiBase}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        max_tokens: maxTokens,
        temperature,
        stream: false,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    return null; // 网络/超时 → 降级
  }
  if (!res.ok) return null;
  try {
    const body = await res.json();
    const text = body?.choices?.[0]?.message?.content;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch {
    return null;
  }
}

// ---- 宽松 JSON 提取（剥代码块包裹、取首个 JSON 对象；失败 null） ----
function parseJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

/**
 * 造 caller（P1 出口）：async (prompt, opts) => string | null
 * 供 C1 出题/判答与 C2 m8 润色注入；无可用 Key 时返回 null（调用方走规则版）。
 * opts.byokOnly=true（用户端构建链路）：仅用户 BYOK，无 Key → null（D5：平台兜底 Key 不给用户端用）。
 * caller.config 附带来源信息（日志/测试用），不回显明文 Key。
 */
function makeCaller(userId, opts = {}) {
  const config = resolveConfig(userId, !!opts.byokOnly);
  if (!config) return null;
  const caller = (prompt, o) => chat(config, prompt, o);
  caller.config = { source: config.source, model: config.model, apiBase: config.apiBase };
  return caller;
}

module.exports = { resolveConfig, chat, parseJson, makeCaller, LANG_FOLLOW, LANG_NAME, detectInputLang, langRuleLine };
