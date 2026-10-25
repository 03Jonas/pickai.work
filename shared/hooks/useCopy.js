/**
 * 复制到剪贴板 · 公共层
 *
 * 收编前各页各写一份 `navigator.clipboard.writeText`（中台 3 处、终端 1 处），问题有三：
 *   1. **HTTP 环境静默失败** —— `navigator.clipboard` 只在安全上下文（HTTPS / localhost）可用，
 *      非安全上下文下 `navigator.clipboard` 为 undefined，直接抛错被 catch 吞掉 → 用户点了没反应；
 *   2. **回显方式三套** —— 图标切换 / `alert()` / 顶部横幅，交互不统一；
 *   3. **无降级** —— 失败时没有任何兜底，用户只能手动选中复制。
 *
 * 本 hook：优先用 `navigator.clipboard`，不可用或失败时降级 `document.execCommand('copy')`；
 * 成功后再失败（两次都不行）返回 false，由调用方决定是否提示「请手动复制」。
 *
 * @param {number} [resetMs=2000] 复制成功后的回显复位时长
 * @returns {[boolean, (text: string) => Promise<boolean>]} [是否刚复制成功, 复制函数]
 *
 * 用法：
 *   const [copied, copy] = useCopy();
 *   <Button onClick={() => copy(text)}>{copied ? t('btn_copied') : t('btn_copy')}</Button>
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export default function useCopy(resetMs = 2000) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = useCallback(async (text) => {
    const s = String(text == null ? '' : text);
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
        await navigator.clipboard.writeText(s);
        ok = true;
      }
    } catch { /* 落到下面的降级方案 */ }

    if (!ok) {
      // 降级：execCommand（非安全上下文 / 旧浏览器）；必须挂到 body 上并保持可见性
      try {
        const ta = document.createElement('textarea');
        ta.value = s;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '0';
        ta.style.width = '1px';
        ta.style.height = '1px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, s.length);
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch { /* 彻底不可用 → 返回 false */ }
    }

    if (ok) {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), resetMs);
    }
    return ok;
  }, [resetMs]);

  return [copied, copy];
}
