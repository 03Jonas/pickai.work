/**
 * pickai.work · 公共层 · API 客户端工厂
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
export function createApiClient({ tokenKey, userKey, basePath = '/api', requestErrorText, timeoutText }) {
  if (!tokenKey || !userKey) throw new Error('[shared/api] 缺少 tokenKey / userKey');
  const TIMEOUT_TEXT = timeoutText || '请求超时，请重试';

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

  /**
   * 发请求。
   * @param {object} opts { timeoutMs } —— 可选超时（毫秒）。
   *   ⚠️ 为什么需要它：`fetch` 默认**永不超时** —— 服务端 / 上游模型 hang 住时，Promise 会一直挂着，
   *   调用方的 loading 态（如问答页的 `busy`）就永久为 true，用户既等不到结果、也等不到任何可点的按钮。
   *   2026-10-16：用户端「问答时模型断了，重试按钮不出现」正是这条路径（`busy` 卡死挡住按钮）。
   *   仅在显式传 `timeoutMs` 的请求上生效（默认 0 = 不超时，保持既有行为）。
   */
  async function request(method, path, body, opts) {
    const timeoutMs = Number((opts && opts.timeoutMs) || 0);
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const ctrl = timeoutMs > 0 ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetch(`${basePath}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
    } catch (err) {
      // 主动 abort → 抛「超时」而不是浏览器原生的 "The operation was aborted."
      if (ctrl && ctrl.signal.aborted) {
        const e = new Error(TIMEOUT_TEXT);
        e.timeout = true;
        throw e;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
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

  const get = (path, opts) => request('GET', path, undefined, opts);
  const post = (path, body, opts) => request('POST', path, body || {}, opts);
  const del = (path, opts) => request('DELETE', path, undefined, opts);

  return { getToken, getStoredUser, clearAuth, setAuth, setUser, request, get, post, del, tokenKey, userKey };
}
