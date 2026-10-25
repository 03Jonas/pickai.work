/**
 * 卡片 / 列表双视图 · 状态 hook
 *
 * 收编前两端各写一份「网格 ↔ 一行一个列表」的切换逻辑（视图偏好记 localStorage、
 * 右上角切换图标、图标对与 Tooltip 文案都一样），改一处忘另一处就会出现体验不一致。
 *
 * 用法：
 *   const { view, toggle } = useCardListView('jai_wf_view');
 *   <IconButton onClick={toggle}>…</IconButton>
 *   <CardListView items={list} view={view} renderCard={…} renderRow={…} />
 */
import { useCallback, useState } from 'react';

export default function useCardListView(viewKey, defaultView = 'card') {
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(viewKey) === 'list' ? 'list' : defaultView; } catch { return defaultView; }
  });

  const toggle = useCallback(() => {
    setView((v) => {
      const next = v === 'card' ? 'list' : 'card';
      try { localStorage.setItem(viewKey, next); } catch { /* 隐私模式：静默 */ }
      return next;
    });
  }, [viewKey]);

  return { view, setView, toggle };
}
