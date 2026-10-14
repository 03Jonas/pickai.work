/**
 * JAI-work · 公共层 · API 客户端工厂
 *
 * 两端 api.js 原先各写一遍：token 读写、登录态缓存、请求封装、统一错误抛出。
 * 真正有差异的只有「localStorage key 前缀」「错误文案」「端点清单」—— 故收进公共层。
 *
 * 用法（各端 src/api.js）：
 *   import { createApiClient } from '@shared/api';
 *   import { tRaw } from './i18n';
 *   const client = createApiClient({
 *     tokenKey: 'jai_app_token', userKey: 'jai_app_user',
 *     requestErrorText: (status) => `请求失败（${status}）`,
 *   });
 *   export const { getToken, getStoredUser, clearAuth } = client;
 *   export const api = { login(...) { ... } };
 */
export function createApiClient({ tokenKey, userKey, basePath = '/api', requestErrorText }) {
  if (!tokenKey || !userKey) throw new Error('[shared/api] 缺少 tokenKey / userKey');

  const getToken = () => {
    try { return localStorage.getItem(tokenKey) || ''; } catch { return ''; }
  };
  const getStoredUser = () => {
    try { return JSON.parse(localStorage.getItem(userKey) || 'null'); } catch { return null; }
  };
  const clearAuth = () => {
    try {
      localStorage.removeItem(tokenKey);
      localStorage.removeItem(userKey);
      // 登出即重置「本机会话级」的工单状态筛选：主动退出 / token 失效都回到默认「未读」。
      // 该键**刻意不进账号偏好**（重登仍是未读）；只有同一次登录会话内的刷新才延续用户选择。
      localStorage.removeItem('jai_ticket_status');
    } catch { /* 忽略 */ }
  };
  /** 登录/注册成功：写入 token 与 user */
  const setAuth = (data) => {
    try {
      if (data && data.token) localStorage.setItem(tokenKey, data.token);
      if (data && data.user) localStorage.setItem(userKey, JSON.stringify(data.user));
    } catch { /* 忽略 */ }
  };
  /** 仅更新缓存的 user（改昵称/头像/背景等） */
  const setUser = (user) => {
    try { localStorage.setItem(userKey, JSON.stringify(user)); } catch { /* 忽略 */ }
  };

  const errText = typeof requestErrorText === 'function'
    ? requestErrorText
    : (status) => `请求失败（${status}）`;

  async function request(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${basePath}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // M-⑥（2026-10-11）token 滑动续期：服务端在临近过期时用 `X-Renewed-Token` 下发新 token，
    // 这里静默替换本地存储 → 用户无感续期（服务端 TTL 可以短，活跃会话不会掉线）。
    try {
      const renewed = res.headers.get('X-Renewed-Token');
      if (renewed) localStorage.setItem(tokenKey, renewed);
    } catch { /* 忽略（无 localStorage / 头不存在） */ }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || errText(res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const get = (path) => request('GET', path);
  const post = (path, body) => request('POST', path, body || {});
  const del = (path) => request('DELETE', path);

  return { getToken, getStoredUser, clearAuth, setAuth, setUser, request, get, post, del, tokenKey, userKey };
}
