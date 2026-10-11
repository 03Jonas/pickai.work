#!/usr/bin/env node
/**
 * JAI-work · HTTPS 证书到期守护（站外告警兜底）
 *
 * 【为什么需要它】
 *   生产用 Let's Encrypt **公网 IP 地址证书**（shortlived profile），有效期仅 6 天，
 *   依赖 certbot 定时器（snap.certbot.renew.timer，每 12 小时）自动续期。
 *   短周期意味着：**续期一旦静默失败，6 天后全站证书报错**。
 *   而站内通知在证书失效时同样打不开 —— 所以必须有「站外」通道兜底，本脚本即为此。
 *
 * 【行为】
 *   读证书剩余有效期；低于阈值（默认 3 天）→ 经项目邮件服务发信告警；
 *   正常时静默退出（不发信，避免告警疲劳）。
 *
 * 【用法】
 *   node /opt/jai-work/cert-guard.cjs [阈值天数]
 *   由 jai-work-cert-guard.timer 每日 09:00 触发（见同目录 .service / .timer）
 *
 * 【收件人】
 *   环境变量 JAI_CERT_ALERT_TO，缺省用 SMTP 配置里的发件邮箱（mail_from，通常即管理员邮箱）。
 *
 * 说明：本文件位于项目目录之外（/opt/jai-work/），不会随代码部署被覆盖。
 */
const fs = require('fs');
const { X509Certificate } = require('crypto');

const SERVER_DIR = '/opt/jai-work/jai-work-v1.0/server';
const CERT = '/etc/letsencrypt/live/<prod-ip>/cert.pem';
const THRESHOLD = Number(process.argv[2] || 3);

function daysLeft() {
  const cert = new X509Certificate(fs.readFileSync(CERT));
  return (new Date(cert.validTo).getTime() - Date.now()) / 86400000;
}

(async () => {
  let left;
  try {
    left = daysLeft();
  } catch (e) {
    console.error('[cert-guard] 读取证书失败：', e.message);
    process.exit(2);
  }

  console.log(`[cert-guard] ${new Date().toISOString()} 证书剩余 ${left.toFixed(2)} 天（阈值 ${THRESHOLD} 天）`);
  if (left >= THRESHOLD) process.exit(0);

  let to = process.env.JAI_CERT_ALERT_TO || '';
  let sendMail = null;
  try {
    const emailCode = require(`${SERVER_DIR}/email-code.cjs`);
    sendMail = emailCode.sendMail;
    if (!to) {
      const db = require(`${SERVER_DIR}/db.cjs`);
      const s = db.getMailSettings() || {};
      to = s.mail_from || s.mail_user || '';
    }
  } catch (e) {
    console.error('[cert-guard] 加载发信模块失败：', e.message);
    process.exit(3);
  }

  if (!to) {
    console.error('[cert-guard] 无法确定告警收件人（未配 SMTP 发件邮箱）');
    process.exit(3);
  }

  const subject = `【JAI-work】HTTPS 证书仅剩 ${left.toFixed(1)} 天，自动续期可能已失效`;
  const text = [
    '检测到生产站点 HTTPS 证书即将到期。',
    '',
    `证书路径：${CERT}`,
    `剩余有效期：约 ${left.toFixed(2)} 天`,
    `检查时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
    '',
    '本证书由 Let\'s Encrypt 签发（IP 地址证书，有效期 6 天），正常情况下 certbot 定时器',
    '每 12 小时会尝试自动续期一次。收到本邮件说明自动续期很可能已经失败，请尽快登录服务器排查：',
    '',
    '  1) 手动续一次：  sudo certbot renew --force-renewal -v',
    '  2) 看失败原因：  sudo tail -50 /var/log/letsencrypt/letsencrypt.log',
    '  3) 确认 80 端口可被公网访问（Let\'s Encrypt 需回访校验）',
    '',
    '若未及时处理，证书过期后访问 https://<prod-ip> 会被浏览器提示"不安全"。',
  ].join('\n');

  const r = await sendMail(to, subject, text);
  if (r && r.ok) {
    console.log(`[cert-guard] 告警邮件已发出 → ${to}`);
    process.exit(0);
  }
  console.error('[cert-guard] 告警发送失败：', JSON.stringify(r));
  process.exit(1);
})();
