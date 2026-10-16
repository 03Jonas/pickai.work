#!/usr/bin/env bash
#
# pickai.work · 轻量服务器裸机部署脚本（幂等，root 运行）
# 用法：在服务器上 bash /opt/jai-work/deploy.sh
# 前置：已把  与同级部署文件上传到 /opt/jai-work/
#
# 【HTTPS 说明（2026-10-11 起）】
#   站点走 Let's Encrypt **公网 IP 地址证书**（shortlived profile，6 天有效、自动续期）：
#     443 = 站点主体（/ 用户端，/jaios 中台）
#      80 = ACME http-01 校验 + 302 跳转 HTTPS（80 必须保持公网可达，否则续期失败）
#   · 用 302（非 301）是刻意选择：302 不缓存，证书万一失效时可即时降级回 HTTP，
#     301 会被浏览器长期缓存、届时无法回退。
#   · 证书已存在 → 使用 HTTPS 配置 jai-work.conf
#   · 证书不存在 → 回落 HTTP 引导配置 jai-work.conf.http-bootstrap，并打印签发指引
#     （否则 nginx -t 会因证书文件缺失报错，脚本在 set -e 下直接中断）
set -euo pipefail

ROOT=/opt/jai-work/repo
NGINX_AVAILABLE=/etc/nginx/sites-available/jai-work
NGINX_ENABLED=/etc/nginx/sites-enabled/jai-work
DEPLOY=/opt/jai-work
CERT=/etc/letsencrypt/live/<prod-ip>/fullchain.pem

echo "==> [0/6] 更新 apt 并安装基础依赖（nginx/curl）"
apt-get update -y
apt-get install -y nginx curl
echo "    nginx: $(nginx -v 2>&1)"

echo "==> [1/6] 检查并安装 Node.js (>=22，server engines 要求 >=22.5)"
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]; then
  echo "    当前 node: $(node -v 2>/dev/null || echo 未安装)，安装 Node 22 (NodeSource)..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "    node: $(node -v)  npm: $(npm -v)"

echo "==> [2/6] 安装依赖 + 构建前端"
# 中台基路径：console/vite.config.js 的**构建期默认值**已是 /jaios/，此处显式传参为双保险；
# 且构建收尾有产物前缀自检（scripts/build-base.mjs），不符即中断构建 ——
# 避免「本地裸跑 build 忘了传 base」而产出 /assets/* 错误产物、上传后中台整站白屏。
# npm workspaces（2026-10-14 起）：server/app/console 共享依赖，在仓库根**一次**安装。
# 兼容分支：若根目录没有 package.json（上传包为旧结构），回退为各端独立安装。
if [ -f "$ROOT/package.json" ]; then
  cd "$ROOT" && npm install
  cd "$ROOT/app"     && npm run build
  cd "$ROOT/console" && VITE_BASE=/jaios/ npm run build
else
  cd "$ROOT/server"  && npm install
  cd "$ROOT/app"     && npm install && npm run build
  cd "$ROOT/console" && npm install && VITE_BASE=/jaios/ npm run build
fi

echo "==> [3/6] 配置 Nginx 站点（443=站点主体，80=ACME 校验 + 跳转）"
mkdir -p /var/www/certbot
if [ -f "$CERT" ]; then
  cp "$DEPLOY/jai-work.conf" "$NGINX_AVAILABLE"
  echo "    [OK] 已检测到证书 → 使用 HTTPS 配置"
else
  cp "$DEPLOY/jai-work.conf.http-bootstrap" "$NGINX_AVAILABLE"
  echo "    [WARN] 未检测到证书：$CERT"
  echo "           暂用 HTTP 引导配置启动，签发证书后重新执行本脚本即可切到 HTTPS。"
  echo "           签发步骤（把 <IP> 换成服务器公网 IP）："
  echo "             systemctl enable --now snapd && snap install --classic certbot"
  echo "             ln -sf /snap/bin/certbot /usr/bin/certbot"
  echo "             certbot certonly --webroot -w /var/www/certbot --preferred-profile shortlived \\"
  echo "               --ip-address <IP> --non-interactive --agree-tos --register-unsafely-without-email \\"
  echo "               --deploy-hook \"systemctl reload nginx\""
fi
ln -sf "$NGINX_AVAILABLE" "$NGINX_ENABLED"
# 关闭默认站点，避免 80 端口冲突
if [ -L /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
nginx -t
systemctl reload nginx || systemctl restart nginx

echo "==> [4/6] 安装并启动 systemd 服务（jai-work-server，端口 3101）"
cp "$DEPLOY/jai-work-server.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable jai-work-server
systemctl restart jai-work-server
sleep 2
systemctl status jai-work-server --no-pager || true

echo "==> [5/6] 安装 HTTPS 证书到期守护（每日检查，临期邮件告警）"
if [ -f "$DEPLOY/cert-guard.cjs" ]; then
  cp "$DEPLOY/cert-guard.cjs" /opt/jai-work/cert-guard.cjs
  cp "$DEPLOY/jai-work-cert-guard.service" /etc/systemd/system/
  cp "$DEPLOY/jai-work-cert-guard.timer" /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now jai-work-cert-guard.timer || true
  echo "    [OK] 证书到期守护已启用（每日 09:00 检查，剩余不足 3 天发邮件告警）"
else
  echo "    [SKIP] 未找到 cert-guard.cjs"
fi

echo "==> [6/6] 完成"
echo "    用户端: https://<你的服务器IP>/"
echo "    中  台: https://<你的服务器IP>/jaios/"
echo "    防火墙：放行 80 与 443；3101 不对外（仅本机 Nginx 可达）；8080 已废弃。"
echo "    证书  ：Let's Encrypt IP 证书，6 天有效、自动续期；80 端口保持公网可达（ACME 校验必需）。"
