/**
 * 用户端 · 轻量 hash 路由（零依赖）
 *
 * 为什么需要：用户端原先纯 React state 切换页面 —— 刷新丢状态、无法把某个页面/任务
 * 的链接发给同事，QA 也只能靠 CDP 注入 React fiber state 才能直达某页。
 * 本模块把**可恢复**的页面状态映射到 URL hash，不引入 react-router（保持零依赖）。
 *
 * URL 形态（只映射「打开即能复原」的页面）：
 *   #/                  首页（项目管理中心 / 向导）
 *   #/new               新建项目
 *   #/tickets           我的工单
 *   #/messages          消息中心
 *   #/build/<taskId>    开发进度 / 交付物（BuildPage 只需 taskId → 可直接深链）
 *   #/qa/<taskId>       问答型项目（用任务反查填充 wizard 显示字段）
 *
 * **刻意不映射**：
 *   - `task`（单次任务型）：依赖用户当时填写的表单内容（docText / output / iterateOf…），
 *     仅凭 taskId 无法复原，刷新后回首页才是正确行为；
 *   - 流程中间态 `chat` / `summary` / `prd`：依赖内存中的会话对象（sessionId + answerJson），
 *     刷新本就不可恢复 —— 保持回首页，避免 URL 指向打不开的页面。
 *
 * 同步策略（避免死循环）：
 *   phase → URL 用 `history.replaceState`（**不触发 hashchange**）；
 *   URL → phase 只由 `hashchange` 事件驱动（用户手改地址栏 / 前进后退）。
 */
import { useEffect, useRef } from 'react';

/** 能在 URL 里裸恢复的「独立页面」（不依赖向导上下文） */
export const HASH_PHASES = ['wizard', 'newProject', 'tickets', 'messages'];

// phase 名 ↔ URL 段名（仅列不一致的；其余同名）。URL 用短名更易读/易手打。
const SEG_OF_PHASE = { newProject: 'new' };
const PHASE_OF_SEG = { new: 'newProject' };
const segOf = (phase) => SEG_OF_PHASE[phase] || phase;
const phaseOf = (seg) => PHASE_OF_SEG[seg] || seg;

/** 解析 `location.hash` → { name, taskId }；无法识别时回落 wizard（首页） */
export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '').replace(/\/+$/, '');
  if (!raw) return { name: 'wizard', taskId: null };
  const [seg, taskId] = raw.split('/');
  const name = phaseOf(seg);
  const known = [...HASH_PHASES, 'build', 'qa'];
  if (!known.includes(name)) return { name: 'wizard', taskId: null };
  if ((name === 'build' || name === 'qa') && !taskId) return { name: 'wizard', taskId: null };
  return { name, taskId: taskId ? decodeURIComponent(taskId) : null };
}

/** phase (+taskId) → hash 字符串；返回 null 表示该状态不映射 URL */
export function hashOf(phase, taskId) {
  if (phase === 'build' && taskId) return `#/build/${encodeURIComponent(taskId)}`;
  if (phase === 'qa' && taskId) return `#/qa/${encodeURIComponent(taskId)}`;
  if (HASH_PHASES.includes(phase)) return phase === 'wizard' ? '#/' : `#/${segOf(phase)}`;
  return null;
}

/** 写入 URL（replaceState：不新增历史条目、不触发 hashchange） */
export function writeHash(phase, taskId) {
  const h = hashOf(phase, taskId);
  if (!h) return;
  if (window.location.hash === h) return;
  window.history.replaceState(null, '', h);
}

/**
 * 订阅 hashchange（用户手改地址栏 / 浏览器前进后退）。
 * 用 ref 持有回调，避免调用方每次渲染都重新绑定监听。
 */
export function useHashChange(onChange) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    const handler = () => cb.current(parseHash(window.location.hash));
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
}

/** 首次加载时读取一次（用于初始化 phase / taskId） */
export function readInitialRoute() {
  try { return parseHash(window.location.hash); } catch { return { name: 'wizard', taskId: null }; }
}
