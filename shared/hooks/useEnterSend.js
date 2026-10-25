/**
 * 回车发送 · 公共 hook
 *
 * 收编前 3 处各写一份（用户端工单回复 / 中台工单回复 / 用户端问答面板），
 * 差别只在「要不要中文输入法组合中不触发」「有没有开关」，判断顺序却必须一致：
 *   1. 未开启 → 不处理
 *   2. 非 Enter 或按住 Shift → 不处理（Shift+Enter 换行）
 *   3. **输入法组合中** → 不处理（中文打完字按 Enter 选词时不能把半成品发出去）
 *   4. 否则 → 阻止默认换行 + 发送
 *
 * @param {boolean} enabled          是否启用回车发送
 * @param {() => void} onSend        发送动作
 * @returns {(e:KeyboardEvent) => void} 可直接挂到 onKeyDown
 */
import { useCallback } from 'react';

export default function useEnterSend(enabled, onSend) {
  return useCallback((e) => {
    if (!enabled) return;
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent && e.nativeEvent.isComposing) return; // 中文输入法选词中
    e.preventDefault();
    onSend();
  }, [enabled, onSend]);
}
