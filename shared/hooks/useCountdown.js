/**
 * 验证码倒计时 · 公共层
 *
 * 收编前：app `pages/LoginPage` 与 console `pages/LoginPage` 各写一份**逐字相同**的本地 hook。
 * 注意分工 —— `SendCodeButton`（已收编）只负责把剩余秒数渲染成按钮文案，**计时逻辑在这里**，
 * 所以光收编按钮不收编它，倒计时仍会两端各写一遍。
 *
 * @param {number} [defaultSeconds=60] 默认倒计时秒数
 * @returns {[number, (seconds?: number) => void]} [剩余秒数, 启动倒计时]
 *
 * 用法：
 *   const [cooldown, startCooldown] = useCountdown();
 *   ...发送成功后 startCooldown(60);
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

  return [n, start];
}
