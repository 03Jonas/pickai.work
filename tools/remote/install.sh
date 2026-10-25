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
HTTP="$(curl -sS --connect-timeout 15 --max-time 120 -o "$BOOT_JSON" -w '%{http_code}' \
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
# ⚠️ 本段必须在 `set +e` 下运行：下面大量 `grep -o` 在**字段缺失**时会返回非 0，
#    而 `set -euo pipefail` 下**赋值语句本身**就失败 → 脚本**静默退出、一个字都不打印**。
#    2026-10-17 实测：终端尚未登记发布包时 `release.code` 为 null，脚本就死在这里，
#    用户只看到「向终端换取实例身份」后再无输出，完全无法定位。
#    解析结果一律由紧随其后的 `[ -n ... ] || die ...` 显式校验 —— 缺字段给明确原因，而不是静默死。
set +e
jstr() { grep -o "\"$1\":\"[^\"]*\"" "$BOOT_JSON" | head -1 | cut -d'"' -f4; }
INSTANCE_ID="$(jstr instanceId)"
INSTANCE_NAME="$(jstr instanceName)"
CHANNEL_KEY="$(jstr channelKey)"
# 终端回带的公网出口 IP（目标机自测 `hostname -I` 多为内网地址，外网打不开）
HOST_IP="$(jstr hostIp)"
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
set -e   # 解析段结束（缺字段的判定交给下面的显式校验）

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
  # ⚠️ 必须带超时：跨境链路偶发半途挂住，而无 `-m` 的 curl 会**永久等待且不报任何错**
  #    （2026-10-17 实测）。deps 包数十 MB → 上限给足 30 分钟。
  curl -fsS --connect-timeout 15 --max-time 1800 -o "$2" \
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
  # ⚠️ 必须先在 code 目录里**预建空的 node_modules**：下面生成的 compose 会把 deps 的
  #    node_modules 挂到 `/app/node_modules`，而 `/app` 本身是 `:ro` 挂载 —— Docker 需要在
  #    `/app` 里**创建挂载点目录**，该目录不存在时直接失败：
  #      mkdirat …/merged/app/node_modules: read-only file system
  #    （2026-10-17 首次真实 Docker 目标机演练踩到；本机实例用「整仓 :ro 挂载」所以从未暴露）
  mkdir -p "$CODE_DIR/node_modules"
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
# ⚠️ 路径与前端构建 base **恒定对齐**：用户端 /u/、中台 /admin/（V2.2 起；旧版曾是 / 与 /jaios/）。
#    资源目录由 compose 的**挂载点**实现 base：app/dist → /srv/u、console/dist → /srv/admin。
#    改此处 location 必须同时改 compose 的挂载点，否则静态资源 404（2026-10-17 实测踩到过旧路径）。
server {
    listen 80;
    server_name _;
    root /srv;
    index index.html;

    location = / { return 302 /u/; }
    location /u/ { try_files \$uri \$uri/ /u/index.html; }
    # 2026-10-18：index.html 禁缓存 —— 否则发版后浏览器仍用旧 JS（旧版「用户端」跳转会把
    # 中台端口当成用户端端口）。带 hash 的 assets 可以长缓存，只有入口 HTML 必须每次校验。
    location = /u/index.html { add_header Cache-Control "no-cache, must-revalidate"; }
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

    location = / { return 302 /admin/; }
    location /admin/ { try_files \$uri \$uri/ /admin/index.html; }
    location = /admin/index.html { add_header Cache-Control "no-cache, must-revalidate"; }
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
      # ⚠️ **挂载点即前端 base**：app/dist → /srv/u（用户端 /u/）、console/dist → /srv/admin（中台 /admin/）
      #    与 nginx.conf 的 location 成对；V2.2 起（旧版是 /srv/app 与 /srv/jaios）。改一处必须改另一处。
      - $ROOT_DIR/current/app/dist:/srv/u:ro
      - $ROOT_DIR/current/console/dist:/srv/admin:ro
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
curl -fsS --connect-timeout 15 --max-time 120 -o "$ROOT_DIR/host-agent.sh" "$TERMINAL/host-agent.sh"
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
# 云平台识别 + 「怎么放行端口」操作指引
#   目标机的 metadata 服务只在自己云内网可达 → 用它判断是哪家云，只打印对应的操作路径。
#   识别不出来时打印「全部云」的通用版（宁多勿缺 —— 这一步是小白最常卡住的地方）。
# ---------------------------------------------------------------------------
detect_cloud() {
  # 探测超时都设 1s：探不到就下一个，不拖慢安装
  if curl -m 1 -sf http://metadata.tencentyun.com/latest/meta-data/ >/dev/null 2>&1; then echo tencent; return; fi
  if curl -m 1 -sf http://100.100.100.200/latest/meta-data/          >/dev/null 2>&1; then echo aliyun;  return; fi
  if curl -m 1 -sf http://169.254.169.254/latest/meta-data/          >/dev/null 2>&1; then echo huawei_aws; return; fi
  echo unknown
}

port_help_text() {   # $1=云标识；用 $APP_PORT/$CONSOLE_PORT 插值
  case "$1" in
    tencent)
      cat <<TXT
   【腾讯云 · 轻量应用服务器】控制台 → 轻量应用服务器 → 点这台机器 → 「防火墙」标签 → 添加规则
       应用类型「自定义」· 协议 TCP · 端口填 $APP_PORT · 来源 0.0.0.0/0 · 确定
       再把上面的 $CONSOLE_PORT 重复加一条（共两条）
   【腾讯云 · 云服务器 CVM】控制台 → 云服务器 → 左侧「安全组」→ 找到本实例的安全组 → 入站规则 → 添加规则
       类型「自定义」· 协议端口 TCP:$APP_PORT · 来源 0.0.0.0/0 · 保存（$CONSOLE_PORT 同上）
TXT
      ;;
    aliyun)
      cat <<TXT
   【阿里云 · 轻量应用服务器】控制台 → 轻量应用服务器 → 点这台机器 → 「防火墙」→ 添加规则
       应用类型「自定义」· 协议 TCP · 端口范围 $APP_PORT/$APP_PORT · 授权对象 0.0.0.0/0 · 确定
       （$CONSOLE_PORT 再加一条）
   【阿里云 · ECS】控制台 → 实例 → 本实例的「安全组」→ 配置规则 → 入方向 → 手动添加
       协议类型「自定义 TCP」· 端口范围 $APP_PORT/$APP_PORT · 授权对象 0.0.0.0/0 · 保存
TXT
      ;;
    huawei_aws)
      cat <<TXT
   【华为云】控制台 → 弹性云服务器 → 本实例 → 「安全组」→ 入方向规则 → 添加规则
       协议端口 TCP:$APP_PORT · 源地址 0.0.0.0/0 · 确定（$CONSOLE_PORT 同上）
   【AWS】控制台 → EC2 → 本实例 → 「安全组」→ 编辑入站规则 → 添加规则
       类型「自定义 TCP」· 端口 $APP_PORT · 来源 0.0.0.0/0 · 保存规则（$CONSOLE_PORT 同上）
TXT
      ;;
    *)
      cat <<TXT
   各家云后台的入口（都在「防火墙」或「安全组」里加 TCP 入站规则，来源填 0.0.0.0/0）：
     · 腾讯云：轻量应用服务器 → 防火墙 ／ 云服务器 CVM → 安全组 → 入站规则
     · 阿里云：轻量应用服务器 → 防火墙 ／ ECS → 安全组 → 配置规则 → 入方向
     · 华为云：弹性云服务器 → 安全组 → 入方向规则
     · AWS   ：EC2 → 安全组 → 编辑入站规则
     · 其他/自建机房：在服务器上执行
         sudo ufw allow $APP_PORT/tcp && sudo ufw allow $CONSOLE_PORT/tcp          # Ubuntu/Debian
         sudo firewall-cmd --permanent --add-port=$APP_PORT/tcp --add-port=$CONSOLE_PORT/tcp && sudo firewall-cmd --reload   # CentOS
   要放行的两个端口是：$APP_PORT（用户端）、$CONSOLE_PORT（中台）
TXT
      ;;
  esac
}

# ---------------------------------------------------------------------------
# 完成
# ---------------------------------------------------------------------------
# 对外地址取值优先级：终端回带的**公网出口 IP**（bootstrap 时终端看到的客户端 IP，最准）
#   → `hostname -I` 的第一个地址（通常是**内网** IP，仅同 VPC 可用）→ 路由表 → 回环。
LAN_IP="${HOST_IP:-}"
if [ -z "$LAN_IP" ]; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
fi
if [ -z "$LAN_IP" ]; then
  LAN_IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
fi
[ -n "$LAN_IP" ] || LAN_IP="127.0.0.1"
# 拿不到公网 IP 时明确提示：此时上面给的地址只能在内网用
NET_NOTE=""
[ -n "$HOST_IP" ] || NET_NOTE="（这是**内网地址**：外网访问请换成该服务器的**公网 IP**，并放行安全组）"

# 识别云平台 + 生成「怎么放行端口」指引（只有打不开时才需要看，所以放末尾）
CLOUD_KIND="$(detect_cloud)"
PORT_HELP="$(port_help_text "$CLOUD_KIND")"

# 中台初始管理员：实例首次启动时**随机生成**并打印在 api 日志里（容器内未注入 JAI_ADMIN_*）。
# ⚠️ 口令在「随机管理员口令」那行的**下面两行**（账号 / 密码各一行）→ 必须带 -A3，否则只抓到标题。
sleep 3
ADMIN_LINE="$(docker compose -f "$ROOT_DIR/docker-compose.yml" logs api --tail 400 2>/dev/null \
  | grep -aA3 -E '随机管理员口令' | tail -n 5 || true)"
# 把账号 / 密码单独提出来（日志行带 `api-1  | [auth]      ` 前缀 → 用 -o 只取匹配段）
ADMIN_USER="$(printf '%s' "$ADMIN_LINE" | grep -aoE '账号：.*' | head -1 | sed 's/^账号：//')"
ADMIN_PASS="$(printf '%s' "$ADMIN_LINE" | grep -aoE '密码：.*' | head -1 | sed 's/^密码：//')"

cat <<EOF

============================================================
 🎉 安装完成 —— 三步就能用
============================================================
 ① 打开用户端：http://$LAN_IP:$APP_PORT/u/
 ② 打开中台  ：http://$LAN_IP:$CONSOLE_PORT/admin/
      账号：${ADMIN_USER:-admin}
      密码：${ADMIN_PASS:-（本次未重新生成，沿用上次的；见末尾「重查账号」）}
 ③ 打不开？多半是云平台防火墙没放行端口（只需放行 $APP_PORT 与 $CONSOLE_PORT）
$PORT_HELP
$NET_NOTE

 实例：$INSTANCE_ID（$INSTANCE_NAME）· 版本 $REL_VERSION · 目录 $ROOT_DIR

 —— 以下只在排障时用得到 ——
 容器     ：docker compose -f $ROOT_DIR/docker-compose.yml ps
 日志     ：docker compose -f $ROOT_DIR/docker-compose.yml logs -f
 本机自测 ：curl -sI http://127.0.0.1:$APP_PORT/u/
 重查账号 ：docker compose -f $ROOT_DIR/docker-compose.yml logs api | grep -A3 随机管理员口令
 宿主Agent：systemctl status jai-host-agent
============================================================
EOF
