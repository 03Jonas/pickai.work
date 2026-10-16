#!/usr/bin/env bash
# pickai.work · HTTPS 证书签发（Let's Encrypt / certbot，webroot 方式）
#
# 前置条件：
#   1. 域名 A 记录已解析到本机（app / admin 等）
#   2. Nginx 已装，且已用 nginx-jai-work-ssl.conf（含 80 挑战目录 + 跳转）
#   3. 服务器 80 端口对公网开放（Let's Encrypt 需回调校验）
#
# 用法：
#   sudo CERTBOT_EMAIL=you@example.com bash setup-https.sh app.example.com admin.example.com
#   （CERTBOT_EMAIL 可省略，省略则用 --register-unsafely-without-email）
set -e

DOMAINS=("$@")
if [ ${#DOMAINS[@]} -eq 0 ]; then
  echo "用法：sudo CERTBOT_EMAIL=you@example.com bash setup-https.sh <用户端域名> [中台域名...]"
  exit 1
fi

PRIMARY="${DOMAINS[0]}"
EMAIL="${CERTBOT_EMAIL:-}"
WEBROOT=/var/www/certbot

echo "==> 安装 certbot"
apt update
apt install -y certbot

echo "==> 准备 ACME webroot: $WEBROOT"
mkdir -p "$WEBROOT"

echo "==> 待签发域名：${DOMAINS[*]}"
echo "    请确认：① DNS 已指向本机 ② 80 端口可公网访问 ③ Nginx 已含 acme-challenge 目录"

D_ARGS=()
for d in "${DOMAINS[@]}"; do D_ARGS+=(-d "$d"); done

echo "==> 签发证书（含 --deploy-hook 续期后自动 reload Nginx）"
if [ -n "$EMAIL" ]; then
  certbot certonly --webroot -w "$WEBROOT" "${D_ARGS[@]}" \
    --email "$EMAIL" --agree-tos --no-eff-email \
    --deploy-hook "systemctl reload nginx"
else
  certbot certonly --webroot -w "$WEBROOT" "${D_ARGS[@]}" \
    --register-unsafely-without-email --agree-tos \
    --deploy-hook "systemctl reload nginx"
fi

echo "==> 验证自动续期（dry-run，不实际续期）"
certbot renew --dry-run

echo
echo "✅ 证书已签发（两个 server 共用）："
echo "   /etc/letsencrypt/live/${PRIMARY}/fullchain.pem"
echo "   /etc/letsencrypt/live/${PRIMARY}/privkey.pem"
echo
echo "下一步：确认 nginx-jai-work-ssl.conf 的证书路径指向上面目录，然后"
echo "        sudo nginx -t && sudo systemctl reload nginx"
echo
echo "自动续期：apt 版 certbot 自带 systemd timer（systemctl status certbot.timer），"
echo "         每 12 小时检查、到期前 30 天自动续期，并触发上面的 deploy-hook reload Nginx。"
