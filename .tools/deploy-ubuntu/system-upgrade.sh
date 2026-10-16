#!/bin/bash
# ============================================================================
# pickai.work 系统补丁升级脚本（Ubuntu）
# 用途：升级系统包（含内核），结果落日志；由 setid 独立会话执行，防 SSH 抖动中断 dpkg。
# ⚠️ 关键：必须用 dist-upgrade —— `apt-get upgrade` 只升已装包、不装新包，
#          遇到「新内核」这类需要新装依赖的升级会整体 kept back（表现为 0 upgraded）。
# 用法：setsid bash system-upgrade.sh </dev/null >/dev/null 2>&1 &
#       然后 tail -f /var/log/system-upgrade.log
# ============================================================================
export NEEDRESTART_SUSPEND=1          # 阻止 needrestart 自动重启业务服务（jai-work-server/nginx 等）
export DEBIAN_FRONTEND=noninteractive
LOG=/var/log/system-upgrade.log
: > "$LOG"
{
  echo "=== START $(date) ==="
  apt-get update
  echo "--- apt-get dist-upgrade ---"
  apt-get dist-upgrade -y -o Dpkg::Options::=--force-confold
  echo "APT_EXIT=$?"
  echo "--- 已安装内核包 ---"
  dpkg -l | grep -E '^ii  linux-(image|generic|headers-generic)' | awk '{print $2, $3}'
  echo "--- /boot 内核文件 ---"
  ls -1 /boot/vmlinuz-* /boot/initrd.img-* 2>/dev/null
  echo "--- 剩余待升级 ---"
  apt list --upgradable 2>/dev/null | tail -n +2
  echo "=== END $(date) ==="
} >> "$LOG" 2>&1
