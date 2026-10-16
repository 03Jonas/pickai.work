#!/usr/bin/env bash
#
# pickai.work V2.1 · 升级通道回归（V2-QA-02）
#
# 覆盖：无指令不升级 / 升级成功 / sha256 校验失败不切版本 / 健康检查失败自动回滚 / 台账回执。
# 做法：把宿主 Agent 跑在**临时根目录**（JAI_HOST_ROOT）里，compose 与健康检查用环境变量 mock，
#       不碰真实实例；结束后还原终端台账上的测试痕迹。
#
# 用法：bash QA/terminal/tests/upgrade-verify.sh
#
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_ROOT="${TMPDIR:-/tmp}/jai-host-test"
ID="${JAI_TEST_INSTANCE:-inst-mv7ytomj}"
export REPO ID

pass=0; fail=0
ok() { if [ "$1" = "1" ]; then echo "PASS  $2"; pass=$((pass+1)); else echo "FAIL  $2"; fail=$((fail+1)); fi; }

set_state() { TARGET="${1:-}" APPLIED="${2:-}" node -e "
const db=require(process.env.REPO + '/term-server/db.cjs');
const i=db.findInstance(process.env.ID);
if (!i) { console.error('实例不存在：' + process.env.ID); process.exit(1); }
db.saveInstance({ ...i, target_version: process.env.TARGET || null, applied_version: process.env.APPLIED || null });
" 2>/dev/null; }

clear_jobs() { node -e "
const db=require(process.env.REPO + '/term-server/db.cjs');
db.db.prepare('DELETE FROM upgrade_jobs WHERE instance_id = ?').run(process.env.ID);" 2>/dev/null; }

job_has() { VER="$1" ST="$2" node -e "
const db=require(process.env.REPO + '/term-server/db.cjs');
const hit = db.listUpgradeJobs(process.env.ID, 10).some(j => String(j.to_version) === process.env.VER && j.status === process.env.ST);
process.stdout.write(hit ? 'yes' : 'no');" 2>/dev/null | tail -1; }

add_release() { VER="$1" SHA="$2" node -e "
const db=require(process.env.REPO + '/term-server/db.cjs');
const r=db.findRelease('code','2.1.1');
db.saveRelease({ kind:'code', version: process.env.VER, file_name: 'code-'+process.env.VER+'.tar.gz',
  sha256: process.env.SHA || r.sha256, size: r.size, lock_hash: r.lock_hash, note: 'QA 回归临时记录' });" 2>/dev/null; }

clean_releases() { node -e "
const db=require(process.env.REPO + '/term-server/db.cjs');
const fs=require('node:fs'), path=require('node:path');
const dir=process.env.REPO + '/term-server/releases';
for (const r of db.listReleases()) {
  if (r.kind==='code' && !['2.1.0','2.1.1'].includes(r.version)) {
    try { fs.rmSync(path.join(dir, r.file_name), {force:true}); } catch {}
    db.deleteRelease(r.id);
  }
}" 2>/dev/null; }

echo "=== 准备（临时根：$TEST_ROOT）==="
rm -rf "$TEST_ROOT"; mkdir -p "$TEST_ROOT"/{releases,deps,instances,logs,tmp}
clean_releases
KEY=$(node -e "
const db=require(process.env.REPO + '/term-server/db.cjs'),a=require(process.env.REPO + '/term-server/agent-api.cjs');
process.stdout.write(a.channelKeyOf(db.findInstance(process.env.ID)));" 2>/dev/null | tail -1)
[ -n "$KEY" ] || { echo "无法取得通道密钥（实例 $ID 是否存在？）"; exit 1; }

cat > "$TEST_ROOT/agent.json" <<EOF
{ "instanceId": "$ID", "instanceName": "qa-test", "channelKey": "$KEY",
  "terminalUrl": "http://127.0.0.1:3200", "serverPort": 4301, "appPort": 4101, "consolePort": 4201 }
EOF
mkdir -p "$TEST_ROOT/releases/2.1.0/server"
echo '{"version":"2.1.0"}' > "$TEST_ROOT/releases/2.1.0/package.json"
printf '2.1.0' > "$TEST_ROOT/.current-version"
touch "$TEST_ROOT/docker-compose.yml"

run_once() {
  JAI_HOST_ROOT="$TEST_ROOT" JAI_HOST_ONCE=1 JAI_HOST_COMPOSE_CMD=true JAI_HOST_HEALTH_RETRIES=2 \
  JAI_HOST_HEALTH_URL="${1:-http://127.0.0.1:3200/health}" \
  bash "$REPO/tools/remote/host-agent.sh" 2>&1
}
ver_of() { cat "$TEST_ROOT/.current-version" 2>/dev/null | tr -d '[:space:]'; }

echo
echo "=== A. 无升级指令 → 不执行升级 ==="
set_state "" ""; clear_jobs
run_once | grep -q "开始升级" && ok 0 "无指令时不升级" || ok 1 "无指令时不升级"

echo
echo "=== B. 下发升级 → 成功 ==="
set_state "2.1.1" "2.1.0"; clear_jobs
run_once | grep -E "开始升级|升级成功|警告" || echo "(无日志)"
[ -f "$TEST_ROOT/releases/2.1.1/package.json" ] && ok 1 "已解压 releases/2.1.1" || ok 0 "已解压 releases/2.1.1"
[ "$(ver_of)" = "2.1.1" ] && ok 1 "当前版本 = 2.1.1" || ok 0 "当前版本 = 2.1.1（实际 $(ver_of)）"
[ "$(job_has 2.1.1 done)" = "yes" ] && ok 1 "台账回执 done" || ok 0 "台账回执 done"

echo
echo "=== C. sha256 校验失败 → 不切版本 ==="
set_state "2.1.3" "2.1.1"; clear_jobs
cp "$REPO/term-server/releases/code-2.1.1.tar.gz" "$REPO/term-server/releases/code-2.1.3.tar.gz"
add_release "2.1.3" "$(printf '0%.0s' $(seq 1 64))"
run_once | grep -E "开始升级|校验|回滚|警告" || echo "(无日志)"
[ "$(ver_of)" = "2.1.1" ] && ok 1 "校验失败未切版本（仍为 2.1.1）" || ok 0 "校验失败未切版本（实际 $(ver_of)）"
[ "$(job_has 2.1.3 rolled_back)" = "yes" ] && ok 1 "台账回执 rolled_back" || ok 0 "台账回执 rolled_back"

echo
echo "=== D. 健康检查失败 → 自动回滚 ==="
set_state "2.1.4" "2.1.1"; clear_jobs
cp "$REPO/term-server/releases/code-2.1.1.tar.gz" "$REPO/term-server/releases/code-2.1.4.tar.gz"
add_release "2.1.4" ""
run_once "http://127.0.0.1:9/never" | grep -E "开始升级|升级成功|回滚|警告" || echo "(无日志)"
[ "$(ver_of)" = "2.1.1" ] && ok 1 "已自动回滚到 2.1.1" || ok 0 "已自动回滚到 2.1.1（实际 $(ver_of)）"
[ "$(job_has 2.1.4 rolled_back)" = "yes" ] && ok 1 "台账回执 rolled_back" || ok 0 "台账回执 rolled_back"

echo
echo "=== 清理测试痕迹 ==="
set_state "" ""; clear_jobs; clean_releases
rm -f "$REPO/term-server/releases/code-2.1.3.tar.gz" "$REPO/term-server/releases/code-2.1.4.tar.gz"
rm -rf "$TEST_ROOT"
echo "已还原终端台账与临时目录"

echo
echo "结果：$pass 通过 / $fail 失败"
[ "$fail" = "0" ] || exit 1
