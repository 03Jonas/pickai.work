/**
 * JAI-work · LLM 调用基建（F 主线：C1 接真 LLM · P1）
 * Key 解析优先级：
 *   1. 用户 BYOK（users.api_key + api_key_meta，绑定时已 verifyKey 真实验证）
 *   2. 平台兜底（model_configs：is_default=1 且 status='active'）
 *   3. 都没有 → 返回 null，调用方静默降级走规则版（对话不死）
 * 协议：OpenAI 兼容 /chat/completions（node22 内置 fetch）
 * 降级边界：无 Key / 网络失败 / 超时 / 非 200 / 解析失败 → 一律返回 null，绝不让对话挂掉
 */

const db = require('./db.cjs');

// ---- Key/模型配置解析 ----
function resolveConfig(userId) {
  if (userId) {
    try {
      const u = db.findUserById(userId);
      if (u && u.api_key && u.api_key_meta) {
        const m = typeof u.api_key_meta === 'string' ? JSON.parse(u.api_key_meta) : u.api_key_meta;
        if (m && m.model && m.verifiedAt && m.apiBase) {
          return { apiKey: u.api_key, model: m.model, apiBase: String(m.apiBase).replace(/\/+$/, ''), source: 'byok' };
        }
      }
    } catch { /* meta 损坏 → 走平台兜底 */ }
  }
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
async function chat(config, prompt, opts = {}, fetchImpl = fetch) {
  if (!config || !prompt) return null;
  const {
    maxTokens = 512,
    temperature = 0.6,
    timeout = 30000,
    json = false, // 请求 JSON 输出（response_format；不支持该参数的服务商由 prompt 约束兜底）
  } = opts;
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
          {
            role: 'system',
            content: '你是 JAI-work 平台的 AI 助手，面向不懂技术的普通用户，全程用简体中文，说话亲切自然、不堆术语。',
          },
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
 * caller.config 附带来源信息（日志/测试用），不回显明文 Key。
 */
function makeCaller(userId) {
  const config = resolveConfig(userId);
  if (!config) return null;
  const caller = (prompt, opts) => chat(config, prompt, opts);
  caller.config = { source: config.source, model: config.model, apiBase: config.apiBase };
  return caller;
}

module.exports = { resolveConfig, chat, parseJson, makeCaller };
