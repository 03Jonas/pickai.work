/**
 * pickai.work · BYOK（Bring Your Own Key）模块
 * 职责：
 *   verifyKey —— 用用户提供的 Key 对 LLM 服务发一次最小真实调用（max_tokens=1）验证有效性
 *   saveUserKey —— 验证通过后落库（api_key + api_key_meta）
 *   needsByok  —— 判断用户是否被强制绑定门禁拦住（新注册用户且未验证）
 *
 * 设计边界（MVP）：
 *   - 仅支持 OpenAI 兼容协议（openai / deepseek / moonshot / custom 都走 chat/completions）
 *   - Key 明文存 users.api_key（MVP 单机私有化可接受；SaaS 化时换 KMS 加密）
 *   - 任何 API 永不回显明文 Key（publicUser 只给掩码）
 *   - verifyKey 的 fetch 可注入（测试用本地假 provider），生产用全局 fetch（node 22 内置）
 */

// 供应商预设（OpenAI 兼容）；custom 必须自带 apiBase
const PROVIDERS = {
  openai:   { label: 'OpenAI',            apiBase: 'https://api.openai.com/v1' },
  deepseek: { label: 'DeepSeek',          apiBase: 'https://api.deepseek.com/v1' },
  moonshot: { label: 'Moonshot（Kimi）',  apiBase: 'https://api.moonshot.cn/v1' },
  custom:   { label: '自定义（OpenAI 兼容）', apiBase: '' },
};

/**
 * 验证 API Key 有效性：发一次最小 chat/completions 调用。
 * @param {Object} args
 * @param {string} args.provider - PROVIDERS key（openai/deepseek/moonshot/custom）
 * @param {string} args.model - 模型名（如 deepseek-chat / gpt-4o-mini）
 * @param {string} args.apiKey - 用户 API Key
 * @param {string} [args.apiBase] - custom 供应商必填（如 https://your-gateway.com/v1）
 * @param {Function} [fetchImpl] - 可注入 fetch（测试用）
 * @returns {Promise<{ok: true, provider, model, apiBase} | {ok: false, status: number, error: string}>}
 */
async function verifyKey({ provider, model, apiKey, apiBase }, fetchImpl = fetch) {
  const p = PROVIDERS[String(provider || '').trim().toLowerCase()];
  const modelName = String(model || '').trim();
  const key = String(apiKey || '').trim();
  if (!p) {
    return { ok: false, status: 400, error: '请选择模型服务商（OpenAI / DeepSeek / Moonshot / 自定义）' };
  }
  if (!modelName) {
    return { ok: false, status: 400, error: '请填写模型名（如 deepseek-chat、gpt-4o-mini）' };
  }
  if (!key) {
    return { ok: false, status: 400, error: '请填写你的 API Key' };
  }
  const base = (String(apiBase || '').trim() || p.apiBase).replace(/\/+$/, '');
  if (!base || !/^https?:\/\//.test(base)) {
    return { ok: false, status: 400, error: '自定义服务商必须填写有效的 API 地址（以 http(s):// 开头）' };
  }

  // 安全 P0 · H-4：出站 SSRF 守卫 —— apiBase 由用户自填，必须挡掉内网/回环/元数据地址。
  // 注：注入了 fetchImpl 说明是受控测试环境（本地假 provider），跳过校验。
  if (fetchImpl === fetch) {
    const gate = await require('./outbound.cjs').assertPublicUrl(base);
    if (!gate.ok) return { ok: false, status: 400, error: gate.error };
  }

  let res;
  try {
    res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: modelName,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 1,
        stream: false,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    // 网络/超时类：地址不通、DNS 失败、超时
    const msg = e && e.name === 'TimeoutError'
      ? '连接超时：无法在 15 秒内连通该服务地址，请检查 API 地址与网络'
      : '无法连接到该服务地址，请检查 API 地址是否正确、网络是否可达';
    return { ok: false, status: 502, error: msg };
  }

  if (res.ok) return { ok: true, provider: String(provider).toLowerCase(), model: modelName, apiBase: base };
  // 429：不再判为「Key 有效」（安全 H-4 残留修复）。
  // 原实现 429 → ok:true 可被利用：把 apiBase 指向恒返回 429 的攻击者主机 → 任意 Key「验证通过」并落库，
  // 此后 llm.chat 持续向该主机发请求，形成稳定出站通道。429 本身无法证明 Key 有效，故按失败处理。
  if (res.status === 429) {
    return { ok: false, status: 429, error: '服务返回限流（HTTP 429），暂时无法确认 Key 有效性，请稍后重试' };
  }

  // 远端错误细节**只写服务端日志，不回显给客户端**（防借报错逐字段外带内网/元数据响应，H-4）
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.message || '';
  } catch { /* 非 JSON 响应，忽略 */ }
  if (detail) console.warn(`[byok] 校验未通过 provider=${provider} status=${res.status}：${String(detail).slice(0, 300)}`);
  const mapped = {
    401: 'API Key 无效或已过期（鉴权失败），请核对后重新输入',
    403: '该 Key 无权访问此模型或服务（权限不足）',
    404: '模型不存在或接口路径不对，请检查模型名拼写与 API 地址（一般以 /v1 结尾）',
    422: '请求参数被拒绝，请检查模型名是否正确',
  };
  const error = mapped[res.status] || `服务返回错误（HTTP ${res.status}），请检查 Key、模型名与 API 地址`;
  return { ok: false, status: res.status, error };
}

/** 验证通过后落库：覆盖式保存（重新绑定即换 Key） */
function saveUserKey(user, { provider, model, apiKey, apiBase }, verifyResult) {
  const meta = {
    provider: verifyResult.provider,
    model: verifyResult.model,
    apiBase: verifyResult.apiBase,
    verifiedAt: new Date().toISOString(),
    ...(apiBase ? { customApiBase: String(apiBase).trim() } : {}),
  };
  const db = require('./db.cjs');
  db.saveUser({ ...user, api_key: String(apiKey).trim(), api_key_meta: meta });
  return db.findUserById(user.id);
}

/** 门禁判断：新注册用户（byok_required=1）且尚未验证通过 → 拦 */
function needsByok(publicUserRow) {
  return !!(publicUserRow && publicUserRow.byokRequired && !publicUserRow.apiKeyVerified);
}

module.exports = { PROVIDERS, verifyKey, saveUserKey, needsByok };
