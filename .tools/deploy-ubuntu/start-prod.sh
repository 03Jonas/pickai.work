#!/usr/bin/env bash
# JAI-work 快速冒烟启动（生产推荐改用 jai-work-server.service + Nginx）
# 用法：bash start-prod.sh
set -e

ROOT=/opt/jai-work/jai-work-v1.0
LOG=/var/log/jai-work.log

echo "==> 安装依赖 + 构建前端"
cd "$ROOT/server"  && npm install
cd "$ROOT/app"     && npm install && npm run build
cd "$ROOT/console" && npm install && npm run build

echo "==> 启动后端（nohup，日志 $LOG）"
cd "$ROOT/server"
export JAI_SERVER_PORT=3101
export JAI_DEMO_DELAY=0
# 如需覆盖默认管理员密码：export JAI_ADMIN_PASS='强密码'
nohup node index.cjs > "$LOG" 2>&1 &

echo "==> 后端已启动（PID $!）"
echo "    前端请由 Nginx 指向 app/dist 与 console/dist（见 nginx-jai-work.conf）"
echo "    健康检查：curl http://127.0.0.1:3101/health"
