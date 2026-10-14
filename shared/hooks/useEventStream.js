/**
 * useEventStream · 公共层
 *
 * SSE 订阅 hook（配合 server/sse.cjs）：收到服务端推送即回调，用于工单等场景的即时刷新。
 *
 * 特点：
 *   - 浏览器 EventSource **自带断线重连**（服务端 retry: 3000 控制间隔），前端不写重连逻辑；
 *   - 连接失败/服务端未启用（JAI_SSE=0）时静默——调用方保留低频轮询作兜底即可；
 *   - token 走 query（EventSource 无法自定义请求头，服务端仅对该端点放宽）。
 *
 * 用法：
 *   useEventStream({
 *     getToken: () => auth.getToken(),
 *     onEvent: (data) => { if (data.type === 'ticket') reload(); },
 *     enabled: !!user,
 *   });
 *
 * @param {object}   opts
 * @param {function} opts.getToken 取当前登录 token（返回空则不连接）
 * @param {function} opts.onEvent  收到推送（参数为 data JSON 对象）
 * @param {boolean}  [opts.enabled=true]
 * @param {string}   [opts.base=''] 接口前缀（默认同源，dev 由 vite 代理）
 */
import { useEffect, useRef } from 'react';

export function useEventStream({ getToken, onEvent, enabled = true, base = '' }) {
  const cbRef = useRef(onEvent);
  cbRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return undefined;
    const token = getToken && getToken();
    if (!token) return undefined;

    const url = `${base}/api/events?token=${encodeURIComponent(token)}`;
    let es;
    try {
      es = new EventSource(url);
    } catch {
      return undefined; // 极端情况（构造失败）静默，靠轮询兜底
    }
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data || '{}');
        if (data.type === 'hello') return; // 握手事件，不派发
        if (cbRef.current) cbRef.current(data);
      } catch { /* 非 JSON 忽略 */ }
    };
    // onerror：EventSource 自动重连，这里无需处理（服务端未启用时会持续失败重试，无副作用）
    return () => { try { es.close(); } catch { /* 忽略 */ } };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
