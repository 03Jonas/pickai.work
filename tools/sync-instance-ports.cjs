#!/usr/bin/env node
/**
 * pickai.work V2.0 · 实例对外端口映射生成器（**无域名方案专用**）
 *
 * 【为什么需要】
 *   无域名时，每个实例必须独占一个**外部端口**（用户端 base 构建期固定 `/u/`、中台 `/admin/`，
 *   路径前缀方案已被设计否决；子域名方案需要域名）。实例自身只绑 `127.0.0.1`
 *   （4100+N / 4200+N），对外必须由 nginx 反代 —— 每加一套实例就要多一个 server 块。
 *   本脚本把这件事自动化：读终端台账 → 渲染 → `nginx -t` 守卫 → reload。
 *
 * 【端口规则（方案 A）】
 *   实例序号 N → 对外端口 = 8443 + N
 *     inst-0001 → :8444      inst-0002 → :8445      inst-0003 → :8446 …
 *   终端平台自身占 8443，故实例从 8444 起。
 *   ⚠️ 腾讯云防火墙需放行端口段（建议 `8444-8460`），否则公网不可达。
 *
 * 【用法】（需 root —— 要写 /etc/nginx 并 reload）
 *   node tools/sync-instance-ports.cjs            # 生成 + 校验 + reload
 *   node tools/sync-instance-ports.cjs --dry-run  # 只打印，不落盘不 reload
 *   node tools/sync-instance-ports.cjs --check    # 只校验现有文件
 *
 * 【设计要点】
 *   · **只读**终端库（`readOnly: true`），不改任何数据。
 *   · 生成的配置整体覆盖 `<conf.d>/jai-instance-ports.conf`（该文件由本脚本独占，
 *     不要手工编辑 —— 手工改动会在下次运行被覆盖）。
 *   · `nginx -t` 不过 → **不 reload**，并保留上一版可用的配置（先备份再写）。
 *   · 主 `sites-available/jai-work` 只保留「80 ACME + 302 → 第一个实例」，
 *     实例 server 块全部由本脚本产出（避免两处配置漂移）。
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TERM_DB = path.join(ROOT, 'term-server', 'data', 'term.db');
const OUT_FILE = '/etc/nginx/conf.d/jai-instance-ports.conf';
const CERT_DIR = '/etc/letsencrypt/live/<prod-ip>';
const BASE_PORT = 8443; // 实例对外端口 = BASE_PORT + 序号 N（终端占 8443）
const APP_BASE = 4100;  // 序号推导用：实例内部 app 端口 = APP_BASE + N

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const CHECK_ONLY = argv.includes('--check');

/** 跑一条命令（用 spawn，不用 spawnSync —— 项目硬规范） */
function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('error', (e) => resolve({ code: -1, out, err: err + e.message }));
    child.on('exit', (code) => resolve({ code, out, err }));
  });
}

/**
 * 从 **app_port 推导序号**：app 4100+N / console 4200+N / server 4300+N。
 *
 * ⚠️ **绝不要用实例 id 推导序号**：`nextInstanceId()` 在 `inst-NNNN` 已被占用
 *    （哪怕是软删除的历史记录）时会**回退为随机后缀**（如 `inst-mv8dk9nd`），
 *    用 id 正则匹配会把它判为「不合规」而跳过 → 生成的配置里**一个实例都没有**
 *    → nginx 8444 的 server 块被整体清空 → 实例对外直接不可达。
 *    （2026-10-15 实测踩坑）。端口字段是分配器写入的事实，永远可靠。
 */
function seqOf(inst) {
  const n = Number(inst && inst.app_port) - APP_BASE;
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
}

/** 读终端台账（只读，不触碰数据） */
function readInstances() {
  const { DatabaseSync } = require('node:sqlite');
  if (!fs.existsSync(TERM_DB)) {
    console.error(`✗ 找不到终端库：${TERM_DB}`);
    process.exit(1);
  }
  const db = new DatabaseSync(TERM_DB, { readOnly: true });
  const rows = db.prepare(
    // 与端口分配器（db.usedPorts）口径保持一致：按 status 判定，而非 deleted_at
    "SELECT id, name, status, app_port, console_port, slug FROM instances WHERE status != 'deleted' ORDER BY app_port",
  ).all();
  db.close?.();
  return rows;
}

/** 单个实例的 server 块 */
function serverBlock(inst) {
  const seq = seqOf(inst);
  const ext = BASE_PORT + seq;
  return `# ── 实例 ${inst.id} · ${inst.name} → 对外 :${ext}（用户端 4100+${seq} / 中台 4200+${seq}）──
server {
    listen ${ext} ssl http2;
    server_name _;
    server_tokens off;

    ssl_certificate     ${CERT_DIR}/fullchain.pem;
    ssl_certificate_key ${CERT_DIR}/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;

    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    # CSP（app/console 的内联兜底脚本 sha256；改前端 index.html 后需重算）
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'sha256-LWtxEgUwX5keSMPY/dt1Ai6mXkTkb6+KlNTXrQqEBSM=' 'sha256-/SvfwNuuSG6UArv/hCoFwM71BJT1ImYGVoKADZy0C4A='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob: http://localhost:* https://localhost:*; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;

    # 中台（/admin/）：无尾斜杠时 301 过去（实例内路径恒定，产物 base 构建期固定 /admin/）
    location = /admin { return 301 /admin/; }

    location /admin/ {
        proxy_pass http://127.0.0.1:${inst.console_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        limit_req zone=jai_api burst=40 nodelay;
    }

    # SSE（工单实时事件）：关闭缓冲
    location /api/events {
        proxy_pass http://127.0.0.1:${inst.app_port};
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        chunked_transfer_encoding off;
    }

    location = /api/auth/login {
        client_max_body_size 10m;
        proxy_pass http://127.0.0.1:${inst.app_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        limit_req zone=jai_login burst=5 nodelay;
    }
    location = /api/auth/email-code {
        client_max_body_size 10m;
        proxy_pass http://127.0.0.1:${inst.app_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        limit_req zone=jai_login burst=5 nodelay;
    }

    # 用户端 + 兜底（`/` 由实例运行时 302 到 /u/）
    location / {
        client_max_body_size 10m;
        proxy_pass http://127.0.0.1:${inst.app_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        limit_req zone=jai_api burst=40 nodelay;
    }
}
`;
}

async function main() {
  if (CHECK_ONLY) {
    const r = await run('nginx', ['-t']);
    console.log(r.err || r.out);
    process.exit(r.code === 0 ? 0 : 1);
  }

  const rows = readInstances();
  const usable = rows.filter((x) => seqOf(x) !== null);
  const skipped = rows.filter((x) => seqOf(x) === null);

  const header = `# pickai.work V2.0 · 实例对外端口映射（**本文件由 tools/sync-instance-ports.cjs 自动生成，勿手工编辑**）
# 规则：实例对外端口 = ${BASE_PORT} + 序号 N，N 由 app_port 推导（app 端口 = ${APP_BASE}+N）
# 生成时间：${new Date().toISOString()}
# 实例数：${usable.length}${skipped.length ? `（另有 ${skipped.length} 条端口异常已跳过）` : ''}
# ⚠️ 腾讯云防火墙需放行对应端口/端口段，否则公网不可达。

`;

  const content = header + usable.map(serverBlock).join('\n');

  if (DRY) {
    console.log(`[dry-run] 将写入 ${OUT_FILE}（${usable.length} 个实例）\n`);
    console.log(`实例清单：${usable.map((x) => `${x.id}→:${BASE_PORT + seqOf(x)}`).join('  ')}`);
    console.log('\n──────────────── 生成内容 ────────────────\n');
    console.log(content);
    return;
  }

  // 备份上一版（保留最近一次，便于回滚）
  if (fs.existsSync(OUT_FILE)) {
    fs.copyFileSync(OUT_FILE, `${OUT_FILE}.bak`);
  }
  fs.writeFileSync(OUT_FILE, content, { mode: 0o644 });
  console.log(`✓ 已写入 ${OUT_FILE}（${usable.length} 个实例）`);
  for (const x of usable) console.log(`   ${x.id}  ${x.name}  →  https://<IP>:${BASE_PORT + seqOf(x)}`);

  // nginx -t 守卫：不过则回滚，绝不 reload 坏配置
  const t = await run('nginx', ['-t']);
  if (t.code !== 0) {
    console.error('\n✗ nginx 配置校验失败，已回滚到上一版：');
    console.error(t.err || t.out);
    if (fs.existsSync(`${OUT_FILE}.bak`)) fs.copyFileSync(`${OUT_FILE}.bak`, OUT_FILE);
    else fs.rmSync(OUT_FILE, { force: true });
    process.exit(1);
  }
  console.log('✓ nginx -t 通过');

  const rl = await run('systemctl', ['reload', 'nginx']);
  if (rl.code !== 0) {
    console.error('✗ nginx reload 失败：' + (rl.err || rl.out));
    process.exit(1);
  }
  console.log('✓ nginx 已 reload，映射生效');
}

main().catch((e) => {
  console.error('异常：' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
