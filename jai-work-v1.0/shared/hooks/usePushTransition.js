/**
 * usePushTransition · 公共层
 *
 * 两端登录成功时的「整页上推」动画状态机完全相同：
 *   pre = 主界面垫到视口下方（无过渡）→ run = 升入就位（0.85s 过渡）→ idle = 动画结束、登录页卸载。
 * 原先 app/App.jsx 与 console/App.jsx 各写一份，故收进公共层。
 *
 * 用法：
 *   const { pushPhase, enterWithPush } = usePushTransition();
 *   enterWithPush(() => { setUser(u); setAuthed(true); });   // 动画结束后执行落地动作
 *
 * 配套渲染：用 <PushOverlay phase={pushPhase}> 承载动画期间的登录页覆盖层；
 * 主界面容器用 pushTransform(pushPhase) 取 transform / transition。
 */
import { useState, useCallback } from 'react';

/** 动画时长（与 CSS 过渡保持一致） */
export const PUSH_DURATION_MS = 880;
const PUSH_EASING = 'cubic-bezier(0.65, 0, 0.25, 1)';

export function usePushTransition({ duration = PUSH_DURATION_MS } = {}) {
  const [pushPhase, setPushPhase] = useState('idle');

  const enterWithPush = useCallback((apply) => {
    setPushPhase('pre');
    // 双 rAF：确保 pre 状态先完成一次绘制，run 的过渡才会真正播放
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setPushPhase('run');
      setTimeout(() => { setPushPhase('idle'); if (apply) apply(); }, duration);
    }));
  }, [duration]);

  return { pushPhase, enterWithPush };
}

/** 主界面容器用：动画期间把整页垫到视口下方再升入 */
export function pushTransform(phase) {
  return {
    transform: phase === 'pre' ? 'translateY(100%)' : 'none',
    transition: phase === 'run' ? `transform ${PUSH_DURATION_MS / 1000}s ${PUSH_EASING}` : 'none',
  };
}

/** 覆盖层用：登录页随之上移，被推出视口顶部 */
export function pushOverlayTransform(phase) {
  return {
    transform: phase === 'run' ? 'translateY(-100%)' : 'none',
    transition: phase === 'run' ? `transform ${PUSH_DURATION_MS / 1000}s ${PUSH_EASING}` : 'none',
  };
}
