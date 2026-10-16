#!/usr/bin/env bash
#
# pickai.work V2.1 · 目标机安装脚本（远程部署 · 一次性引导令牌换身份）
#
# 客户机器上执行（需 root）：
#   curl -fsSL https://<终端>/install.sh | sudo bash -s -- --terminal https://<终端> --token <令牌>
# 或先把脚本存下来再执行：
#   sudo bash install.sh --terminal https://term.example.com --token xxxxxx
#
# 做什么（全部动作都在**目标机本地**完成）：
#   ① 检查依赖（curl / tar / openssl / docker + compose）
#   ② 用一次性令牌向终端**换身份**（出站请求，免登录）
#   ③ 下载并校验（sha256）发布包：code + deps
#   ④ 解压到 releases/<版本> 与 deps/<lockhash>，切 current / deps-current 软链
#   ⑤ 生成实例 compose 与 nginx 配置（代码与数据分离）
#   ⑥ 启动容器 → 安装并启动宿主 Agent（systemd，负责后续升级）
#
# ⚠️ 目标机**只出站**：不开入站端口、不需要公网 IP、终端不持有本机任何凭据。
# ⚠️ 幂等：重复执行会按当前令牌重新引导身份并复用已下载的发布包。
#
set -euo pipefail

TERMINAL=""
TOKEN=""
ROOT_DIR="/opt/jai-work"

log()  { printf '\033[36m[%s]\033[0m %s\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '\033[33m[警告]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
pickai.work 目标机安装脚本

用法：
  sudo bash install.sh --terminal <终端地址> --token <引导令牌> [--dir /opt/jai-work]

参数：
  --terminal  终端平台对外地址（如 https://term.example.com 或 https://1.2.3.4:8443）
  --token     终端生成的**一次性引导令牌**（7 天内有效，用后即废）
  --dir       安装根目录（默认 /opt/jai-work）
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --terminal) TERMINAL="${2:-}"; shift 2 ;;
    --token)    TOKEN="${2:-}";    shift 2 ;;
    --dir)      ROOT_DIR="${2:-}"; shift 2 ;;
    -h|--help)  usage; exit 0 ;;
    *)          die "未知参数：$1（用 --help 看用法）" ;;
  esac
done
[ -n "$TERMINAL" ] || die "缺少 --terminal（终端平台地址）"
[ -n "$TOKEN" ]    || die "缺少 --token（引导令牌）"
TERMINAL="${TERMINAL%/}"

# ---------------------------------------------------------------------------
# ① 环境检查
# ---------------------------------------------------------------------------
log "检查运行环境…"
for c in curl tar openssl; do
  command -v "$c" >/dev/null 2>&1 || die "缺少命令 $c（请先安装，如 apt-get install -y $c）"
done
command -v docker >/dev/null 2>&1 \
  || die "未检测到 Docker。请先安装 Docker Engine（https://docs.docker.com/engine/install/）后重跑本脚本。"
docker compose version >/dev/null 2>&1 \
  || die "Docker 已安装但缺少 compose 插件（docker compose version 失败），请安装 docker-compose-plugin。"

DOCKER_VER="$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)"
log "Docker 版本：$DOCKER_VER"

if [ -f "$ROOT_DIR/agent.json" ]; then
  warn "检测到 $ROOT_DIR/agent.json 已存在 —— 本次将按新令牌**重新引导身份**（数据目录不会被删除）。"
fi

mkdir -p "$ROOT_DIR/releases" "$ROOT_DIR/deps" "$ROOT_DIR/instances" "$ROOT_DIR/logs" "$ROOT_DIR/tmp"

# ---------------------------------------------------------------------------
# ② 令牌换身份（免登录；出站请求）
# ---------------------------------------------------------------------------
BOOT_JSON="$ROOT_DIR/bootstrap.json"
log "向终端换取实例身份：$TERMINAL"
HTTP="$(curl -sS -o "$BOOT_JSON" -w '%{http_code}' \
  -X POST "$TERMINAL/api/agent/bootstrap" \
  -H 'Content-Type: application/json' \
  -d "{\"token\":\"$TOKEN\",\"hostname\":\"$(hostname)\",\"os\":\"$(uname -sr)\",\"arch\":\"$(uname -m)\",\"docker\":\"$DOCKER_VER\"}" \
  2>/dev/null || true)"

if [ "$HTTP" != "200" ]; then
  MSG="$(head -c 200 "$BOOT_JSON" 2>/dev/null || true)"
  rm -f "$BOOT_JSON"
  die "换取身份失败（HTTP $HTTP）：$MSG
  · 令牌是否已过期（有效期 7 天）或已被使用（一次性）？
  · 终端地址是否正确、目标机能否出站访问终端？"
fi

# 从响应提取字段（响应为单行 JSON，结构由终端固定）
jstr() { grep -o "\"$1\":\"[^\"]*\"" "$BOOT_JSON" | head -1 | cut -d'"' -f4; }
INSTANCE_ID="$(jstr instanceId)"
INSTANCE_NAME="$(jstr instanceName)"
CHANNEL_KEY="$(jstr channelKey)"
[ -n "$INSTANCE_ID" ]  || die "响应缺少 instanceId（终端返回格式异常）"
[ -n "$CHANNEL_KEY" ]  || die "响应缺少 channelKey（终端返回格式异常）"

PORTS="$(grep -o '"ports":{[^}]*}' "$BOOT_JSON" | head -1)"
pnum() { printf '%s' "$PORTS" | grep -o "\"$1\":[0-9]*" | head -1 | cut -d: -f2; }
SERVER_PORT="$(pnum server)"; APP_PORT="$(pnum app)"; CONSOLE_PORT="$(pnum console)"
[ -n "$SERVER_PORT" ] && [ -n "$APP_PORT" ] && [ -n "$CONSOLE_PORT" ] \
  || die "响应缺少 ports（终端返回格式异常）"

REL="$(grep -o '"release":{.*' "$BOOT_JSON" | head -1)"
CODE_URL="$(printf '%s' "$REL" | grep -o '"code":{"url":"[^"]*"' | head -1 | cut -d'"' -f6)"
CODE_SHA="$(printf '%s' "$REL" | grep -o '"code":{"url":"[^"]*","sha256":"[^"]*"' | head -1 | cut -d'"' -f10)"
DEPS_URL="$(printf '%s' "$REL" | grep -o '"deps":{"url":"[^"]*"' | head -1 | cut -d'"' -f6)"
DEPS_SHA="$(printf '%s' "$REL" | grep -o '"deps":{"url":"[^"]*","sha256":"[^"]*"' | head -1 | cut -d'"' -f10)"
LOCK_HASH="$(printf '%s' "$REL" | grep -o '"lockHash":"[^"]*"' | head -1 | cut -d'"' -f4)"
REL_VERSION="$(printf '%s' "$REL" | grep -o '"version":"[^"]*"' | head -1 | cut -d'"' -f4)"

log "实例身份：$INSTANCE_ID（$INSTANCE_NAME）　端口 server=$SERVER_PORT app=$APP_PORT console=$CONSOLE_PORT"

# 保存身份（宿主 Agent 用；权限 600）
cat > "$ROOT_DIR/agent.json" <<EOF
{
  "instanceId": "$INSTANCE_ID",
  "instanceName": "$INSTANCE_NAME",
  "channelKey": "$CHANNEL_KEY",
  "terminalUrl": "$TERMINAL",
  "serverPort": $SERVER_PORT,
  "appPort": $APP_PORT,
  "consolePort": $CONSOLE_PORT
}
EOF
chmod 600 "$ROOT_DIR/agent.json"
rm -f "$BOOT_JSON"

# ---------------------------------------------------------------------------
# ③ 下载并校验发布包（HMAC 认证：instanceId + 时间戳 + nonce + body 哈希）
# ---------------------------------------------------------------------------
# 签名串与两端唯一约定：instanceId\ntimestamp\nnonce\nsha256(rawBody)
# ⚠️ GET 无请求体 → 哈希对象是**空字符串**；时间戳为**毫秒**（与终端偏差须 ≤5 分钟）
fetch_authed() {   # $1=url  $2=out
  local ts nonce body_hash base sig
  ts="$(date +%s%3N)"
  nonce="$(openssl rand -hex 16)"
  body_hash="$(printf '' | openssl dgst -sha256 | awk '{print $NF}')"
  base="$(printf '%s\n%s\n%s\n%s' "$INSTANCE_ID" "$ts" "$nonce" "$body_hash")"
  sig="$(printf '%s' "$base" | openssl dgst -sha256 -hmac "$CHANNEL_KEY" -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  curl -fsS -o "$2" \
    -H "X-Instance-Id: $INSTANCE_ID" \
    -H "X-Timestamp: $ts" \
    -H "X-Nonce: $nonce" \
    -H "X-Signature: $sig" \
    "$1"
}

verify_sha() {     # $1=file $2=expect
  local actual
  actual="$(sha256sum "$1" | awk '{print $1}')"
  [ "$actual" = "$2" ] || die "发布包校验失败（sha256 不匹配）：
    文件：$1
    期望：$2
    实际：$actual
  → 可能传输损坏或终端上的包已更新，请重新生成引导令牌后重试。"
}

# 切换软链（先删旧再建）—— 某些环境 ln -sfn 无法覆盖已存在的目录
switch_link() {   # $1=目标路径  $2=链接路径
  if [ -e "$2" ] || [ -L "$2" ]; then rm -rf "$2" 2>/dev/null || true; fi
  ln -sfn "$1" "$2" 2>/dev/null || true
}

if [ -n "$CODE_URL" ] && [ -n "$REL_VERSION" ]; then
  CODE_DIR="$ROOT_DIR/releases/$REL_VERSION"
  if [ -f "$CODE_DIR/server/index.cjs" ]; then
    log "代码包 $REL_VERSION 已存在，跳过下载"
  else
    log "下载代码包 $REL_VERSION …"
    fetch_authed "$CODE_URL" "$ROOT_DIR/tmp/code.tar.gz"
    verify_sha "$ROOT_DIR/tmp/code.tar.gz" "$CODE_SHA"
    mkdir -p "$CODE_DIR"
    tar -xzf "$ROOT_DIR/tmp/code.tar.gz" -C "$CODE_DIR"
    rm -f "$ROOT_DIR/tmp/code.tar.gz"
    log "代码包已解压：$CODE_DIR"
  fi
  switch_link "$CODE_DIR" "$ROOT_DIR/current"
  # 记录当前版本（宿主 Agent 升级/回滚的唯一可信依据；不依赖 symlink 可读性）
  printf '%s' "$REL_VERSION" > "$ROOT_DIR/.current-version"
else
  die "终端尚未登记可交付的发布包（release.code 为空）。
  → 请在终端执行：node tools/make-release.cjs，然后重新生成引导令牌。"
fi

if [ -n "$DEPS_URL" ] && [ -n "$LOCK_HASH" ]; then
  DEPS_DIR="$ROOT_DIR/deps/$LOCK_HASH"
  if [ -d "$DEPS_DIR/node_modules" ]; then
    log "依赖包 $LOCK_HASH 已存在，跳过下载"
  else
    log "下载依赖包 $LOCK_HASH …（约数十 MB）"
    fetch_authed "$DEPS_URL" "$ROOT_DIR/tmp/deps.tar.gz"
    verify_sha "$ROOT_DIR/tmp/deps.tar.gz" "$DEPS_SHA"
    mkdir -p "$DEPS_DIR"
    tar -xzf "$ROOT_DIR/tmp/deps.tar.gz" -C "$DEPS_DIR"
    rm -f "$ROOT_DIR/tmp/deps.tar.gz"
    log "依赖包已解压：$DEPS_DIR"
  fi
  switch_link "$DEPS_DIR" "$ROOT_DIR/deps-current"
else
  warn "终端未登记依赖包（release.deps 为空）——实例可能因缺依赖启动失败。"
fi

# ---------------------------------------------------------------------------
# ④ 实例数据目录 + 配置（代码与数据分离：升级只切 current，数据不动）
# ---------------------------------------------------------------------------
INST_DIR="$ROOT_DIR/instances/$INSTANCE_ID"
mkdir -p "$INST_DIR/data" "$INST_DIR/tmp"

cat > "$INST_DIR/instance.env" <<EOF
JAI_SERVER_PORT=$SERVER_PORT
JAI_BIND=0.0.0.0
JAI_DATA_DIR=/data
JAI_DELIVER_ROOT=/tmp/jai/deliver
JAI_GEN_ROOT=/tmp/jai/gen
JAI_TERMINAL_URL=$TERMINAL
JAI_INSTANCE_ID=$INSTANCE_ID
JAI_CHANNEL_KEY=$CHANNEL_KEY
NODE_ENV=production
TZ=Asia/Shanghai
EOF
chmod 600 "$INST_DIR/instance.env"

cat > "$INST_DIR/nginx.conf" <<EOF
# pickai.work V2.1 实例 $INSTANCE_ID · 由 install.sh 生成，请勿手工修改
server {
    listen 80;
    server_name _;
    root /srv/app;
    index index.html;
    location / { try_files \$uri \$uri/ /index.html; }
    location /api/ {
        proxy_pass http://api:$SERVER_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
    }
}
server {
    listen 8080;
    server_name _;
    root /srv;
    index index.html;
    location = / { return 302 /jaios/; }
    location /jaios/ { try_files \$uri \$uri/ /jaios/index.html; }
    location /api/ {
        proxy_pass http://api:$SERVER_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
    }
}
EOF

cat > "$ROOT_DIR/docker-compose.yml" <<EOF
# pickai.work V2.1 实例 $INSTANCE_ID · 由 install.sh 生成，请勿手工修改
name: jai-inst

services:
  api:
    image: node:22-alpine
    restart: unless-stopped
    working_dir: /app/server
    command: ["node", "/app/server/index.cjs"]
    env_file:
      - $INST_DIR/instance.env
    volumes:
      - $ROOT_DIR/current:/app:ro
      - $ROOT_DIR/deps-current/node_modules:/app/node_modules:ro
      - $INST_DIR/data:/data
      - $INST_DIR/tmp:/tmp/jai
    ports:
      - "127.0.0.1:$SERVER_PORT:$SERVER_PORT"

  web:
    image: nginx:alpine
    restart: unless-stopped
    depends_on:
      - api
    volumes:
      - $ROOT_DIR/current/app/dist:/srv/app:ro
      - $ROOT_DIR/current/console/dist:/srv/jaios:ro
      - $INST_DIR/nginx.conf:/etc/nginx/conf.d/default.conf:ro
    ports:
      - "0.0.0.0:$APP_PORT:80"
      - "0.0.0.0:$CONSOLE_PORT:8080"
EOF

# ---------------------------------------------------------------------------
# ⑤ 启动容器
# ---------------------------------------------------------------------------
log "启动实例容器…"
docker compose -f "$ROOT_DIR/docker-compose.yml" up -d --remove-orphans

# ---------------------------------------------------------------------------
# ⑥ 宿主 Agent（升级通道的执行体；容器内实例无法重启自己的容器）
# ---------------------------------------------------------------------------
log "安装宿主 Agent…"
curl -fsS -o "$ROOT_DIR/host-agent.sh" "$TERMINAL/host-agent.sh"
chmod +x "$ROOT_DIR/host-agent.sh"

cat > /etc/systemd/system/jai-host-agent.service <<EOF
[Unit]
Description=pickai.work 宿主 Agent（实例升级通道）
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=$ROOT_DIR/host-agent.sh
Restart=always
RestartSec=10
WorkingDirectory=$ROOT_DIR

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now jai-host-agent >/dev/null 2>&1 || warn "宿主 Agent 启动失败，请查看：journalctl -u jai-host-agent -n 50"

# ---------------------------------------------------------------------------
# 完成
# ---------------------------------------------------------------------------
cat <<EOF

============================================================
 安装完成
============================================================
 实例 ID    ：$INSTANCE_ID
 实例名称   ：$INSTANCE_NAME
 代码版本   ：$REL_VERSION
 用户端地址 ：http://<本机IP>:$APP_PORT/
 中台地址   ：http://<本机IP>:$CONSOLE_PORT/jaios/

 目录：$ROOT_DIR
   current         → releases/$REL_VERSION （当前代码）
   deps-current    → deps/$LOCK_HASH （当前依赖）
   instances/$INSTANCE_ID/data （实例数据，升级不动）

 宿主 Agent：systemctl status jai-host-agent
 实例日志  ：docker compose -f $ROOT_DIR/docker-compose.yml logs -f
============================================================
EOF
