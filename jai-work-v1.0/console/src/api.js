/**
 * JAI-work 业务中台 · API 层（对齐 server/index.cjs 中台接口契约）
 * token 存 localStorage：jai_console_token / jai_console_user
 */
import { tRaw } from './i18n';

const BASE = '/api';
const TOKEN_KEY = 'jai_console_token';
const USER_KEY = 'jai_console_user';

export function getToken() { return localStorage.getItem(TOKEN_KEY) || ''; }
export function getStoredUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
}
export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function req(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || tRaw('err_request', { status: res.status }));
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  // 登录：POST /api/auth/login（用户名/邮箱 + 密码 + 图形验证码）→ { ok, token, user }
  async login(username, password, captchaId, captcha) {
    const data = await req('POST', '/auth/login', { username, password, captchaId, captcha });
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data;
  },
  // 登录图形验证码：GET /api/auth/captcha → { id, svg }
  getCaptcha() { return req('GET', '/auth/captcha'); },
  // 校验当前 token：GET /api/auth/me
  async me() {
    return req('GET', '/auth/me');
  },
  // ---- 任务管理 ----
  listTasks() { return req('GET', '/admin/tasks'); },
  taskDetail(taskId) { return req('GET', `/admin/tasks/${taskId}`); },
  retryTask(taskId) { return req('POST', `/admin/tasks/${taskId}/retry`, {}); },
  // ---- 用户管理 ----
  listUsers() { return req('GET', '/admin/users'); },
  createUser(payload) { return req('POST', '/admin/users', payload); },
  toggleUser(userId, status) { return req('POST', `/admin/users/${userId}/toggle`, { status }); },
  resetPassword(userId, password) { return req('POST', `/admin/users/${userId}/reset-password`, { password }); },
  // ---- B1 邀请码 ----
  listInvites() { return req('GET', '/admin/invites'); },
  createInvites(payload) { return req('POST', '/admin/invites', payload); },
  deleteInvite(code) { return req('POST', `/admin/invites/${encodeURIComponent(code)}/delete`, {}); },
  // ---- B2 用量统计 ----
  stats() { return req('GET', '/admin/stats'); },
  // ---- B3 模型管理 ----
  listModels() { return req('GET', '/admin/models'); },
  saveModel(payload) { return req('POST', '/admin/models', payload); },
  verifyModel(payload) { return req('POST', '/admin/models/verify', payload); },
  toggleModel(id, status) { return req('POST', `/admin/models/${id}/status`, { status }); },
  setDefaultModel(id, isDefault) { return req('POST', `/admin/models/${id}/default`, { isDefault }); },
  deleteModel(id) { return req('POST', `/admin/models/${id}/delete`, {}); },
  // ---- B5 任务监控 ----
  monitor() { return req('GET', '/admin/monitor'); },
  // ---- B12 敏感词 ----
  listWords() { return req('GET', '/admin/words'); },
  createWord(payload) { return req('POST', '/admin/words', payload); },
  updateWord(id, payload) { return req('POST', `/admin/words/${id}`, payload); },
  deleteWord(id) { return req('POST', `/admin/words/${id}/delete`, {}); },
  importWords(rows, mode) { return req('POST', '/admin/words/import', { rows, mode }); },
  // ---- 模板库 ----
  listTemplates() { return req('GET', '/admin/templates'); },
  // ---- 工作流 v2（模式列表 + 节点提示词/skill 配置，保存即生效）----
  listModes() { return req('GET', '/admin/modes'); },
  saveMode(mode, payload) { return req('POST', `/admin/modes/${encodeURIComponent(mode)}`, payload); },
  createMode(payload) { return req('POST', '/admin/modes', payload); },
  deleteMode(mode) { return req('DELETE', `/admin/modes/${encodeURIComponent(mode)}`); },
  moveMode(mode, dir) { return req('POST', `/admin/modes/${encodeURIComponent(mode)}/move`, { dir }); },
  testWorkflow(mode) { return req('POST', '/admin/workflow/test', { mode }); },
  // ---- Skill 仓库（markdown 提示词片段，供工作流节点挂载）----
  listSkills() { return req('GET', '/admin/skills'); },
  saveSkill(payload) { return req('POST', '/admin/skills', payload); },
  deleteSkill(id) { return req('DELETE', `/admin/skills/${encodeURIComponent(id)}`); },
  // ---- 账号管理（中台登录账号）----
  listAccounts() { return req('GET', '/admin/console-accounts'); },
  createAccount(payload) { return req('POST', '/admin/console-accounts', payload); },
  updateAccount(id, payload) { return req('POST', `/admin/console-accounts/${id}`, payload); },
  changePassword(oldPassword, newPassword) { return req('POST', '/console/change-password', { oldPassword, newPassword }); },
  // ---- 品牌管理 ----
  brand() { return req('GET', '/brand'); },
  saveBrand(settings) { return req('POST', '/admin/brand', { settings }); },
  async uploadBrandImage(dataUrl) { return req('POST', '/admin/brand/upload', { dataUrl }); },
  // ---- 菜单配置（显示名/顺序）----
  menuSettings() { return req('GET', '/menus'); },
  saveMenuSettings(items) { return req('POST', '/admin/menus', { items }); },
  // ---- 邮件服务（SMTP 配置 + 测试发信）----
  // 说明：返回的 settings.mail_pass 恒为空串（服务端不回显授权码），mail_passSet 表示已存过授权码
  mail() { return req('GET', '/admin/mail'); },
  saveMail(settings) { return req('POST', '/admin/mail', { settings }); },
  testMail(to, settings) { return req('POST', '/admin/mail/test', { to, settings }); },
};
