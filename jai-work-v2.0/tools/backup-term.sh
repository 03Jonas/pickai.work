#!/usr/bin/env bash
# =============================================================================
# JAI-work V2.0 终端管理平台 · 数据备份
#
# 备份三样东西 —— 少一样都可能造成不可恢复的后果：
#   1) term.db        实例台账 / 分组 / 授权记录 / 通知流水（**业务事实**）
#   2) data/.secret   token 签名密钥（丢了 = 所有人重新登录，可接受但有感）
#   3) keys/          授权签发私钥（⚠️ 丢了 = 无法为已发授权续期；泄露 = 授权可被伪造）
#
# ⚠️ 主私钥建议**与数据库分开存放**（不同介质 / 不同机器）：两者同时泄露等于把
#    「签发能力」和「被授权方清册」一起给了别人。
#
# 用法（cron 示例，每天 03:20）：
#   20 3 * * * /opt/jai-work/jai-work-v2.0/tools/backup-term.sh >> /var/log/jai-term-backup.log 2>&1
# =============================================================================
set -euo pipefail

APP_DIR="${JAI_TERM_DIR:-/opt/jai-work/jai-work-v2.0}"
DEST="${JAI_TERM_BACKUP_DIR:-/opt/jai-work/backup-term}"
KEEP=14                      # 本地保留份数（更久远的请另存到异地）
TS="$(date +%Y%m%d-%H%M%S)"

DB="$APP_DIR/term-server/data/term.db"
SECRET="$APP_DIR/term-server/data/.secret"
KEYS="$APP_DIR/term-server/keys"

mkdir -p "$DEST"
chmod 700 "$DEST"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# 1) 数据库：用 sqlite 的一致性快照（有 sqlite3 优先用 .backup；没有则复制含 WAL 的三个文件）
if command -v sqlite3 >/dev/null 2>&1 && [ -f "$DB" ]; then
  sqlite3 "$DB" ".backup '$STAGE/term.db'"
else
  cp -f "$DB" "$STAGE/term.db" 2>/dev/null || true
  [ -f "$DB-wal" ] && cp -f "$DB-wal" "$STAGE/term.db-wal"
  [ -f "$DB-shm" ] && cp -f "$DB-shm" "$STAGE/term.db-shm"
fi

# 2) token 签名密钥
[ -f "$SECRET" ] && cp -f "$SECRET" "$STAGE/secret"

# 3) 授权签发私钥目录（存在才拷；M4 之前为空属正常）
if [ -d "$KEYS" ] && [ -n "$(ls -A "$KEYS" 2>/dev/null || true)" ]; then
  mkdir -p "$STAGE/keys"
  cp -f "$KEYS"/* "$STAGE/keys/" 2>/dev/null || true
fi

ARCHIVE="$DEST/term-backup-$TS.tar.gz"
tar -czf "$ARCHIVE" -C "$STAGE" .
chmod 600 "$ARCHIVE"

# 只保留最近 KEEP 份
ls -1t "$DEST"/term-backup-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

echo "[$(date '+%F %T')] 备份完成：$ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"
