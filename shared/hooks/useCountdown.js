/**
 * 验证码倒计时 · 公共层
 *
 * 收编前：app `pages/LoginPage` 与 console `pages/LoginPage` 各写一份**逐字相同**的本地 hook。
 * 注意分工 —— `SendCodeButton`（已收编）只负责把剩余秒数渲染成按钮文案，**计时逻辑在这里**，
 * 所以光收编按钮不收编它，倒计时仍会两端各写一遍。
 *
 * @param {number} [defaultSeconds=60] 默认倒计时秒数
 * @returns {[number, (seconds?: number) => void, () => void]} [剩余秒数, 启动倒计时, 立即清零]
 *
 * 用法：
 *   const [cooldown, startCooldown, resetCooldown] = useCountdown();
 *   ...发送成功后 startCooldown(60);
 *   ...弹窗关闭/重新打开时 resetCooldown();（2026-10-25 补：此前调用方各自 setCooldown(0)）
 */
import { useCallback, useEffect, useState } from 'react';

export default function useCountdown(defaultSeconds = 60) {
  const [n, setN] = useState(0);

  useEffect(() => {
    if (n <= 0) return undefined;
    const timer = setInterval(() => setN((v) => v - 1), 1000);
    return () => clearInterval(timer);
  }, [n]);

  const start = useCallback((seconds) => {
    const s = Number(seconds);
    setN(s > 0 ? s : defaultSeconds);
  }, [defaultSeconds]);

  const reset = useCallback(() => setN(0), []);

  return [n, start, reset];
}
