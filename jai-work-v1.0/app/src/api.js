/**
 * JAI-work · S1.1 前端 · API 层（对齐 server/index.js 接口契约）
 */
const BASE = '/api';
const TOKEN_KEY = 'jai_app_token';
const USER_KEY = 'jai_app_user';

export function getToken() { return localStorage.getItem(TOKEN_KEY) || ''; }
export function getStoredUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
}
export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function post(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败（${res.status}）`);
  }
  return data;
}

async function get(path) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

export const api = {
  // 登录：POST /api/auth/login（用户名/邮箱 + 密码 + 图形验证码）→ 存 token + user
  async login(username, password, captchaId, captcha) {
    const data = await post('/auth/login', { username, password, captchaId, captcha });
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 邀请码注册：POST /api/auth/register → 注册即登录（新用户 byokRequired=true，需绑定 API Key）
  async register(username, email, code, password, inviteCode, agreed = true) {
    const data = await post('/auth/register', { username, email, code, password, inviteCode, agreed });
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 发送注册邮箱验证码：POST /api/auth/email-code（未配 SMTP 时开发模式返回 devCode）
  sendEmailCode(email) { return post('/auth/email-code', { email }); },

  // 登录图形验证码：GET /api/auth/captcha → { id, svg }
  getCaptcha() { return get('/auth/captcha'); },
  // 校验当前 token：GET /api/auth/me
  me() { return get('/auth/me'); },
  // 品牌配置（公开）：页面标题 / 标签页标题 / logo / 登录背景
  async brand() {
    const res = await fetch(`${BASE}/brand`);
    const data = await res.json().catch(() => ({}));
    return data.settings || {};
  },
  // 绑定/重绑 API Key：POST /api/byok/verify → 验证通过返回更新后的 user
  async verifyByok(payload) {
    const data = await post('/byok/verify', payload);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 更换头像：POST /api/me/avatar（dataUrl base64）→ 成功后同步本地缓存 user
  async updateAvatar(dataUrl) {
    const data = await post('/me/avatar', { dataUrl });
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 修改昵称：POST /api/me/nickname → 成功后同步本地缓存 user
  async updateNickname(nickname) {
    const data = await post('/me/nickname', { nickname });
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 自定义界面背景：POST /api/me/background（dataUrl 为空 = 清除恢复默认）→ 成功后同步本地缓存 user
  // 背景：dataUrl 传 '' 清除；opacity 传 0-100 数字（null=清除个人透明度）；不传 opacity 则不动
  async updateBackground(dataUrl, opacity) {
    const body = { dataUrl };
    if (opacity !== undefined) body.opacity = opacity;
    const data = await post('/me/background', body);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 仅调背景透明度（不动背景图）
  async updateBgOpacity(opacity) {
    const data = await post('/me/background', { opacity });
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 明确不使用背景图（存哨兵 'none'，优先级高于平台默认）
  async setBackgroundNone() {
    const data = await post('/me/background', { none: true });
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 我的历史任务：GET /api/my/tasks
  myTasks() { return get('/my/tasks'); },
  // GET /api/meta：应用类型 + 行业模板
  async meta() {
    const res = await fetch(`${BASE}/meta`);
    return res.json();
  },
  // POST /api/wizard/parse-doc：上传文档解析（{ name, dataBase64 } → 抽取文本）
  parseDoc(name, dataBase64) {
    return post('/wizard/parse-doc', { name, dataBase64 });
  },
  // POST /api/session：创建对话会话（meta 可带 username，登录后任务归属账号）
  createSession(meta) {
    return post('/session', { meta });
  },
  // POST /api/chat：提交答案（{ questionId, value, raw }）
  sendAnswer(sessionId, answer) {
    return post('/chat', { sessionId, answer });
  },
  // POST /api/chat/undo：回退上一步
  undo(sessionId) {
    return post('/chat/undo', { sessionId });
  },
  // POST /api/prd：生成需求书（edits 可选：{ name }）
  generatePrd(sessionId, edits) {
    return post('/prd', { sessionId, edits: edits || {} });
  },
  // POST /api/prd/confirm：确认锁定（关键点①）
  confirmPrd(sessionId) {
    return post('/prd/confirm', { sessionId });
  },
  // ---- S1.2 · build 任务状态机 ----
  // GET /api/build/:id：查任务状态（轮询，不抛错）
  async getBuild(taskId) {
    const res = await fetch(`${BASE}/build/${taskId}`);
    return res.json();
  },
  // POST /api/build：启动开发任务（需已确认的 session）
  startBuild(sessionId) {
    return post('/build', { sessionId });
  },
  // POST /api/build/:id/stop：停止任务
  stopBuild(taskId) {
    return post(`/build/${taskId}/stop`, {});
  },
  // POST /api/build/:id/accept：验收交付
  acceptBuild(taskId) {
    return post(`/build/${taskId}/accept`, {});
  },
};
