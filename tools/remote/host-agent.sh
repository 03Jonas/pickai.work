#!/usr/bin/env bash
#
# pickai.work V2.1 · 宿主 Agent（实例升级通道的执行体）· V2-S3-02 / S3-03
#
# 为什么需要它：实例跑在**容器内**，无法重启自己的容器、也无法切宿主上的软链。
#   容器生命周期必须由**宿主侧**进程负责 —— 本脚本就是那个进程。
#
# 做什么（60 秒一轮）：
#   ① 心跳：POST /api/agent/host（HMAC 认证，与容器内实例**共用同一通道密钥**）
#      上报：当前代码版本 / 容器状态 / 磁盘余量 / Docker 版本 / 主机名
#   ② 收到升级指令 → 下载校验 → 解压 → 切软链 → 重启容器 → 健康检查
#   ③ 失败**自动回滚**到上一版本，并把结果回执给终端
#
# 幂等与自愈：版本以 `current` 软链的**实际指向**为准（崩溃重启后不会重复升级）；
#   `data/` 与 `agent.json` 全程不动 → 升级不影响业务数据与授权状态。
#
set -uo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

ROOT_DIR="${JAI_HOST_ROOT:-/opt/jai-work}"
AGENT_JSON="$ROOT_DIR/agent.json"
COMPOSE_FILE="$ROOT_DIR/docker-compose.yml"
LOG_FILE="$ROOT_DIR/logs/host-agent.log"
INTERVAL="${JAI_HOST_INTERVAL:-60}"
HEALTH_RETRIES="${JAI_HOST_HEALTH_RETRIES:-30}"   # 健康检查：默认 30 次 × 2 秒 = 最长 60 秒
KEEP_RELEASES=2          # 保留的代码版本数（当前 + 上一版，供回滚）

mkdir -p "$ROOT_DIR/logs" "$ROOT_DIR/tmp"

log() {
  local line="[$(date '+%F %T')] $*"
  printf '%s\n' "$line"
  printf '%s\n' "$line" >> "$LOG_FILE" 2>/dev/null || true
  # 日志滚动：超过 1000 行只留最近 1000 行
  if [ -f "$LOG_FILE" ] && [ "$(wc -l < "$LOG_FILE" 2>/dev/null || echo 0)" -gt 1000 ]; then
    tail -n 1000 "$LOG_FILE" > "$LOG_FILE.tmp" 2>/dev/null && mv "$LOG_FILE.tmp" "$LOG_FILE"
  fi
}
warn() { log "警告：$*"; }

# ---------------------------------------------------------------------------
# 身份（install.sh 写入；权限 600）
# ---------------------------------------------------------------------------
[ -f "$AGENT_JSON" ] || { log "缺少 $AGENT_JSON —— 请先执行 install.sh"; exit 1; }

jget() { grep -o "\"$1\":[^,}]*" "$AGENT_JSON" | head -1 | sed 's/^[^:]*://' | tr -d '"' | tr -d ' '; }
INSTANCE_ID="$(jget instanceId)"
CHANNEL_KEY="$(jget channelKey)"
TERMINAL="$(jget terminalUrl)"
SERVER_PORT="$(jget serverPort)"
[ -n "$INSTANCE_ID" ] && [ -n "$CHANNEL_KEY" ] && [ -n "$TERMINAL" ] \
  || { log "$AGENT_JSON 内容不完整"; exit 1; }
TERMINAL="${TERMINAL%/}"

# ---------------------------------------------------------------------------
# 可覆盖的执行原语（测试与特殊环境用；生产走默认值）
#   JAI_HOST_COMPOSE_CMD —— 覆盖 compose 命令（默认 `docker compose -f <项目文件>`）
#   JAI_HOST_HEALTH_URL  —— 覆盖健康检查地址（默认 http://127.0.0.1:<serverPort>/health）
# ---------------------------------------------------------------------------
compose() {
  if [ -n "${JAI_HOST_COMPOSE_CMD:-}" ]; then
    # shellcheck disable=SC2086
    $JAI_HOST_COMPOSE_CMD "$@"
  else
    docker compose -f "$COMPOSE_FILE" "$@"
  fi
}

health_ok() {
  curl -fsS --max-time 3 "${JAI_HOST_HEALTH_URL:-http://127.0.0.1:$SERVER_PORT/health}" >/dev/null 2>&1
}

# ---------------------------------------------------------------------------
# 签名（与终端唯一约定）：instanceId\ntimestamp\nnonce\nsha256(rawBody)
# ---------------------------------------------------------------------------
sign_body() {   # $1=body  输出：TS NONCE SIG（空格分隔）
  local ts nonce body_hash base sig
  ts="$(date +%s%3N)"
  nonce="$(openssl rand -hex 16)"
  body_hash="$(printf '%s' "$1" | openssl dgst -sha256 | awk '{print $NF}')"
  base="$(printf '%s\n%s\n%s\n%s' "$INSTANCE_ID" "$ts" "$nonce" "$body_hash")"
  sig="$(printf '%s' "$base" | openssl dgst -sha256 -hmac "$CHANNEL_KEY" -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  printf '%s %s %s' "$ts" "$nonce" "$sig"
}

api_post() {    # $1=path  $2=body  → 响应体写 stdout
  local s ts nonce sig
  s="$(sign_body "$2")"
  ts="${s%% *}"; s="${s#* }"; nonce="${s%% *}"; sig="${s#* }"
  curl -sS --max-time 20 -X POST "$TERMINAL$1" \
    -H 'Content-Type: application/json' \
    -H "X-Instance-Id: $INSTANCE_ID" \
    -H "X-Timestamp: $ts" \
    -H "X-Nonce: $nonce" \
    -H "X-Signature: $sig" \
    --data-raw "$2" 2>/dev/null
}

fetch_authed() {   # $1=url  $2=out   （GET 无 body → 哈希对象是空串）
  local s ts nonce sig
  s="$(sign_body '')"
  ts="${s%% *}"; s="${s#* }"; nonce="${s%% *}"; sig="${s#* }"
  curl -fsS --max-time 600 -o "$2" \
    -H "X-Instance-Id: $INSTANCE_ID" \
    -H "X-Timestamp: $ts" \
    -H "X-Nonce: $nonce" \
    -H "X-Signature: $sig" \
    "$1"
}

# ---------------------------------------------------------------------------
# 状态采集
# ---------------------------------------------------------------------------
containers_state() {
  compose ps --format '{{.Service}}:{{.State}}' 2>/dev/null | paste -sd, - || echo ""
}

disk_free_mb() {
  local v
  v="$(df -Pm "$ROOT_DIR" 2>/dev/null | awk 'NR==2{print $4}')"
  # 必须返回**纯数字**：这个值会直接拼进心跳 JSON，空值会让整个请求体非法
  case "$v" in ''|*[!0-9]*) echo 0 ;; *) echo "$v" ;; esac
}

# 当前生效版本：优先读状态文件（跨平台可靠），回退到 current 软链
# ⚠️ 状态文件是「回滚依据」的唯一可信来源 —— Windows / 不支持 symlink 的环境下 readlink 会失败
CURRENT_VER_FILE="$ROOT_DIR/.current-version"

current_version() {
  local v
  if [ -f "$CURRENT_VER_FILE" ]; then
    v="$(tr -d '[:space:]' < "$CURRENT_VER_FILE" 2>/dev/null || true)"
    [ -n "$v" ] && { printf '%s' "$v"; return; }
  fi
  local t
  t="$(readlink "$ROOT_DIR/current" 2>/dev/null || true)"
  [ -n "$t" ] && basename "$t" || echo ""
}

set_current_version() { printf '%s' "$1" > "$CURRENT_VER_FILE" 2>/dev/null || true; }

/**
 * 切换软链（先删旧再建）。
 * ⚠️ 必须先删：某些环境（Windows / 部分文件系统）`ln -sfn` **无法覆盖已存在的目录**，
 *    会静默失败并留下旧版本 —— 那样"升级成功"是假的。删链接本身不影响其指向的目录。
 */
switch_link() {   # $1=目标路径  $2=链接路径
  if [ -e "$2" ] || [ -L "$2" ]; then rm -rf "$2" 2>/dev/null || true; fi
  ln -sfn "$1" "$2" 2>/dev/null || true
}

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '; }

# ---------------------------------------------------------------------------
# 升级执行（V2-S3-03）
# ---------------------------------------------------------------------------
UPGRADE_RESULT_JSON=""    # 本次执行结果，随下一次心跳回执

do_upgrade() {   # $1=version $2=codeUrl $3=codeSha $4=depsUrl $5=depsSha $6=lockHash
  local ver="$1" curl_="$2" csha="$3" durl="$4" dsha="$5" lock="$6"
  local code_dir="$ROOT_DIR/releases/$ver" prev prev_dir tmp_code tmp_deps
  local ok=1 reason="" got_code=0

  log "开始升级 → $ver"
  prev="$(current_version)"
  prev_dir=""
  [ -n "$prev" ] && prev_dir="$ROOT_DIR/releases/$prev"

  # ① 下载
  tmp_code="$ROOT_DIR/tmp/code-$ver.tar.gz"
  if [ ! -f "$code_dir/server/index.cjs" ]; then
    log "  下载代码包…"
    if ! fetch_authed "$curl_" "$tmp_code"; then
      reason="下载代码包失败"; ok=0
    else
      got_code=1
    fi
  else
    log "  代码包已存在，跳过下载"
  fi

  # ② 校验（仅对本次下载的包；不匹配**绝不**切换版本）
  if [ "$ok" = "1" ] && [ "$got_code" = "1" ]; then
    if [ "$(sha256sum "$tmp_code" | awk '{print $1}')" != "$csha" ]; then
      reason="代码包 sha256 校验失败"; ok=0
    fi
  fi

  # ③ 解压（同上：已存在说明此前已解压过，跳过，避免拿不存在的临时文件去解压）
  if [ "$ok" = "1" ] && [ "$got_code" = "1" ]; then
    mkdir -p "$code_dir"
    if ! tar -xzf "$tmp_code" -C "$code_dir" 2>/dev/null; then
      reason="代码包解压失败"; ok=0
    fi
    rm -f "$tmp_code"
  fi

  # ④ 依赖（lock 变化才更新）
  if [ "$ok" = "1" ] && [ -n "$durl" ] && [ -n "$lock" ]; then
    local deps_dir="$ROOT_DIR/deps/$lock"
    if [ ! -d "$deps_dir/node_modules" ]; then
      log "  下载依赖包…"
      tmp_deps="$ROOT_DIR/tmp/deps-$lock.tar.gz"
      if ! fetch_authed "$durl" "$tmp_deps"; then
        reason="下载依赖包失败"; ok=0
      elif [ "$(sha256sum "$tmp_deps" | awk '{print $1}')" != "$dsha" ]; then
        reason="依赖包 sha256 校验失败"; ok=0
      else
        mkdir -p "$deps_dir"
        tar -xzf "$tmp_deps" -C "$deps_dir" 2>/dev/null || { reason="依赖包解压失败"; ok=0; }
        rm -f "$tmp_deps"
        [ "$ok" = "1" ] && switch_link "$deps_dir" "$ROOT_DIR/deps-current"
      fi
    else
      switch_link "$deps_dir" "$ROOT_DIR/deps-current"
    fi
  fi

  # ⑤ 切版本 + 重启
  if [ "$ok" = "1" ]; then
    # ⚠️ 同 install.sh：新版本目录里必须先有**空的 node_modules 目录**，否则 compose 挂载
    #    `/app/node_modules` 时要在只读的 `/app` 里创建挂载点 → 报 read-only file system
    mkdir -p "$code_dir/node_modules"
    switch_link "$code_dir" "$ROOT_DIR/current"
    set_current_version "$ver"
    log "  已切到 $ver，重启容器…"
    compose up -d --force-recreate >/dev/null 2>&1 || { reason="容器启动失败"; ok=0; }
  fi

  # ⑥ 健康检查
  if [ "$ok" = "1" ]; then
    local i
    for i in $(seq 1 "$HEALTH_RETRIES"); do
      if health_ok; then
        ok=1; break
      fi
      ok=0
      sleep 2
    done
    [ "$ok" = "1" ] || reason="健康检查未通过（$((HEALTH_RETRIES * 2)) 秒内 /health 无响应）"
  fi

  # ⑦ 失败 → 自动回滚
  if [ "$ok" = "1" ]; then
    log "升级成功 → $ver"
    UPGRADE_RESULT_JSON="{\"toVersion\":\"$ver\",\"status\":\"done\",\"log\":\"升级成功\"}"
    prune_releases
    return 0
  fi

  warn "升级失败：$reason —— 开始回滚"
  if [ -n "$prev_dir" ] && [ -d "$prev_dir" ]; then
    switch_link "$prev_dir" "$ROOT_DIR/current"
    set_current_version "$prev"
    compose up -d --force-recreate >/dev/null 2>&1 || true
    local i
    for i in $(seq 1 "$HEALTH_RETRIES"); do
      health_ok && break
      sleep 2
    done
    UPGRADE_RESULT_JSON="{\"toVersion\":\"$ver\",\"status\":\"rolled_back\",\"log\":\"$(json_escape "$reason")；已回滚到 $prev\"}"
  else
    UPGRADE_RESULT_JSON="{\"toVersion\":\"$ver\",\"status\":\"failed\",\"log\":\"$(json_escape "$reason")；无可回滚版本\"}"
  fi
  return 1
}

# 保留最近 KEEP_RELEASES 个代码版本（回滚余量），其余删除
prune_releases() {
  local dirs d base
  dirs="$(ls -1dt "$ROOT_DIR"/releases/*/ 2>/dev/null | tail -n +$((KEEP_RELEASES + 1)) || true)"
  [ -n "$dirs" ] || return 0
  while IFS= read -r d; do
    [ -n "$d" ] || continue
    base="$(basename "$d")"
    # 只清理**形如版本号**的目录（防误删 releases/ 下的其它内容）
    case "$base" in
      [0-9]*.[0-9]*) ;;
      *) log "  跳过非版本目录：$base"; continue ;;
    esac
    # 绝不删除当前生效版本（以状态文件为准，跨平台可靠）
    [ "$base" = "$(current_version)" ] && continue
    log "  清理旧版本：$base"
    rm -rf "$d"
  done <<< "$dirs"
}

# ---------------------------------------------------------------------------
# 心跳（含上一次升级结果回执）
# ---------------------------------------------------------------------------
heartbeat() {
  local ver cs disk docker_ver host body resp
  ver="$(current_version)"
  cs="$(containers_state)"
  disk="$(disk_free_mb)"
  docker_ver="$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)"
  host="$(hostname)"

  body="{\"version\":\"$(json_escape "$ver")\",\"containers\":\"$(json_escape "$cs")\",\"disk\":{\"freeMb\":${disk:-0}},\"docker\":\"$(json_escape "$docker_ver")\",\"hostname\":\"$(json_escape "$host")\""
  if [ -n "$UPGRADE_RESULT_JSON" ]; then
    body="$body,\"upgrade\":$UPGRADE_RESULT_JSON"
  fi
  body="$body}"

  resp="$(api_post /api/agent/host "$body")"
  [ "${JAI_HOST_DEBUG:-0}" = "1" ] && log "  [debug] 心跳体：$body"
  UPGRADE_RESULT_JSON=""     # 已上报，清空

  [ -n "$resp" ] || { warn "心跳无响应"; return 1; }

  # 解析升级指令（终端未下发时 upgrade 为 null → 下面的匹配为空）
  local uv cu csha du dsha lock
  uv="$(printf '%s' "$resp" | grep -o '"upgrade":{"version":"[^"]*"' | head -1 | cut -d'"' -f6)"
  [ -n "$uv" ] || return 0

  cu="$(printf '%s' "$resp" | grep -o '"code":{"url":"[^"]*"' | head -1 | cut -d'"' -f6)"
  csha="$(printf '%s' "$resp" | grep -o '"code":{"url":"[^"]*","sha256":"[^"]*"' | head -1 | cut -d'"' -f10)"
  du="$(printf '%s' "$resp" | grep -o '"deps":{"url":"[^"]*"' | head -1 | cut -d'"' -f6)"
  dsha="$(printf '%s' "$resp" | grep -o '"deps":{"url":"[^"]*","sha256":"[^"]*"' | head -1 | cut -d'"' -f10)"
  lock="$(printf '%s' "$resp" | grep -o '"lockHash":"[^"]*"' | head -1 | cut -d'"' -f4)"

  if [ "$uv" = "$ver" ]; then
    log "已是目标版本 $uv，无需升级"
    return 0
  fi

  do_upgrade "$uv" "$cu" "$csha" "$du" "$dsha" "$lock" || true
  # 升级结果立即回执一次（不等下一个周期）
  heartbeat_report_only
}

# 只上报结果（升级完成后立刻回执，避免终端长时间停在 pending）
heartbeat_report_only() {
  local ver body
  [ -n "$UPGRADE_RESULT_JSON" ] || return 0
  ver="$(current_version)"
  body="{\"version\":\"$(json_escape "$ver")\",\"containers\":\"$(json_escape "$(containers_state)")\",\"disk\":{\"freeMb\":$(disk_free_mb)},\"docker\":\"$(json_escape "$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)")\",\"hostname\":\"$(json_escape "$(hostname)")\",\"upgrade\":$UPGRADE_RESULT_JSON}"
  [ "${JAI_HOST_DEBUG:-0}" = "1" ] && log "  [debug] 回执体：$body"
  api_post /api/agent/host "$body" >/dev/null 2>&1 || warn "升级结果回执失败（下次心跳会重试）"
  UPGRADE_RESULT_JSON=""
}

# ---------------------------------------------------------------------------
# 主循环
# ---------------------------------------------------------------------------
log "宿主 Agent 启动：instance=$INSTANCE_ID terminal=$TERMINAL 当前版本=$(current_version) 间隔=${INTERVAL}s"
trap 'log "收到退出信号，停止"; exit 0' TERM INT

# JAI_HOST_ONCE=1 → 只跑一轮就退出（调试 / 回归测试用）
if [ "${JAI_HOST_ONCE:-0}" = "1" ]; then
  heartbeat || true
  log "单轮模式结束"
  exit 0
fi

while true; do
  heartbeat || true
  sleep "$INTERVAL"
done
