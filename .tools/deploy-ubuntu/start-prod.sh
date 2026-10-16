#!/usr/bin/env bash
# pickai.work 快速冒烟启动（生产推荐改用 jai-work-server.service + Nginx）
# 用法：bash start-prod.sh
set -e

ROOT=/opt/jai-work/repo
LOG=/var/log/jai-work.log

echo "==> 安装依赖 + 构建前端"
# npm workspaces：在仓库根一次安装（兼容旧结构：根无 package.json 时各端独立安装）
if [ -f "$ROOT/package.json" ]; then
  cd "$ROOT" && npm install
  cd "$ROOT/app"     && npm run build
  cd "$ROOT/console" && npm run build
else
  cd "$ROOT/server"  && npm install
  cd "$ROOT/app"     && npm install && npm run build
  cd "$ROOT/console" && npm install && npm run build
fi

echo "==> 启动后端（nohup，日志 $LOG）"
cd "$ROOT/server"
export JAI_SERVER_PORT=3101
export JAI_DEMO_DELAY=0
# 如需覆盖默认管理员密码：export JAI_ADMIN_PASS='强密码'
nohup node index.cjs > "$LOG" 2>&1 &

echo "==> 后端已启动（PID $!）"
echo "    前端请由 Nginx 指向 app/dist 与 console/dist（见 nginx-jai-work.conf）"
echo "    健康检查：curl http://127.0.0.1:3101/health"
