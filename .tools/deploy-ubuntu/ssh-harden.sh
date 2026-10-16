#!/bin/bash
# ============================================================================
# pickai.work SSH 加固脚本（一次性运维；新机器部署后执行）
# 作用：关闭 SSH 密码登录（仅允许密钥），并把现有公钥铺到所有登录用户防锁死
# 幂等：可重复执行。自校验：sshd -t 失败会自动回滚。
# 前置：本机已能用密钥登录 root（authorized_keys 非空）。
# ============================================================================
set -u

TS=$(date +%Y%m%d-%H%M%S)
BK=/opt/jai-work/backup-ssh-$TS
mkdir -p "$BK"
cp -a /etc/ssh/sshd_config "$BK/sshd_config.bak"
mkdir -p "$BK/sshd_config.d"
cp -a /etc/ssh/sshd_config.d/. "$BK/sshd_config.d/" 2>/dev/null
echo "BACKUP=$BK"

echo "=== BEFORE (effective) ==="
sshd -T 2>/dev/null | grep -iE '^(passwordauthentication|pubkeyauthentication|permitrootlogin|kbdinteractiveauthentication)'

# --- 1) 把 root 的授权公钥铺到所有登录用户（防锁死） ---
PUBKEYS=$(cat /root/.ssh/authorized_keys 2>/dev/null)
if [ -z "$PUBKEYS" ]; then
  echo "[ABORT] root authorized_keys 为空；拒绝关闭密码登录（会锁死）"
  exit 1
fi
for u in root ubuntu lighthouse; do
  H=$(getent passwd "$u" | cut -d: -f6)
  [ -z "$H" ] && { echo "[skip] 用户 $u 不存在"; continue; }
  G=$(id -gn "$u" 2>/dev/null || echo "$u")
  install -d -m 700 -o "$u" -g "$G" "$H/.ssh"
  touch "$H/.ssh/authorized_keys"
  printf '%s\n' "$PUBKEYS" | while IFS= read -r line; do
    [ -z "$line" ] && continue
    grep -qF "$line" "$H/.ssh/authorized_keys" 2>/dev/null || printf '%s\n' "$line" >> "$H/.ssh/authorized_keys"
  done
  chmod 600 "$H/.ssh/authorized_keys"
  chown "$u:$G" "$H/.ssh/authorized_keys"
  echo "[key] $u -> $H/.ssh/authorized_keys lines=$(wc -l < "$H/.ssh/authorized_keys")"
done

# --- 2) 高优先级 drop-in（字母序最前 → 首个取值生效，压过 cloud-init） ---
cat > /etc/ssh/sshd_config.d/00-jai-hardening.conf <<'EOF'
# pickai.work SSH hardening (key-only)
# NOTE: sshd_config.d/*.conf is Included early; FIRST value wins.
# "00-" sorts before "50-cloud-init.conf", so this overrides cloud-init.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
EOF
chmod 600 /etc/ssh/sshd_config.d/00-jai-hardening.conf

# --- 3) 同步另外两处来源（纵深防御，即使被 cloud-init 重写也不影响生效） ---
sed -i 's/^PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config.d/50-cloud-init.conf 2>/dev/null || true
sed -i 's/^#\?PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config

# --- 4) 校验，只有通过才重载 ---
if sshd -t; then
  echo "[OK] sshd 配置语法通过"
else
  echo "[FAIL] sshd -t 失败 -> 回滚备份"
  cp -a "$BK/sshd_config.bak" /etc/ssh/sshd_config
  cp -a "$BK/sshd_config.d/." /etc/ssh/sshd_config.d/
  exit 2
fi

echo "=== AFTER (effective) ==="
sshd -T 2>/dev/null | grep -iE '^(passwordauthentication|pubkeyauthentication|permitrootlogin|kbdinteractiveauthentication)'

# --- 5) 重载（Ubuntu 24 为 socket 激活） ---
systemctl daemon-reload
if systemctl is-active --quiet ssh.socket; then
  systemctl restart ssh.socket && echo "[OK] ssh.socket 已重启"
else
  systemctl restart ssh.service && echo "[OK] ssh.service 已重启"
fi
echo "DONE"
