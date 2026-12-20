/**
 * pickai.work V2.0 · 实例驱动 · Docker 容器（container）
 *
 * 与 process 驱动同一接口（见 drivers/index.cjs）。**优先于 process 使用**（有 Docker 时）。
 *
 * 每实例两个容器：
 *   api   node:22-alpine  —— 跑业务后端（挂载 v1.0 源码只读 + 实例数据目录）
 *   web   nginx:alpine    —— 托管用户端 / 中台产物，并把 /api 反代到 api
 *
 * ⚠️ 端口只绑 127.0.0.1（不直接对外）。
 * ⚠️ 实例内产物 base 固定（用户端 `/u/`、中台 `/admin/`）→ nginx 里用「root /srv +
 *    同名目录」而不是 alias+try_files（后者组合有坑）；故产物挂载到 /srv/u 与 /srv/admin。
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const P = require('./runtime-paths.cjs');
const box = require('../secret-box.cjs');   // 初始管理员密码解密（经 compose 变量插值注入，不落盘）

const NAME = 'container';

/** 统一的子进程执行（禁 spawnSync——本机 EBUSY） */
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += String(d); });
    child.stderr?.on('data', (d) => { err += String(d); });
    child.on('error', (e) => resolve({ code: -1, out, err: err + e.message }));
    child.on('exit', (code) => resolve({ code, out, err }));
  });
}

/** compose 里统一用正斜杠路径（Windows 反斜杠会被当转义） */
const slash = (p) => String(p).replace(/\\/g, '/');

// ---------------------------------------------------------------------------
// 环境探测
// ---------------------------------------------------------------------------
let availCache = null;

async function available() {
  if (availCache) return availCache;
  const sc = P.selfCheck();
  if (!sc.ok) {
    availCache = { ok: false, reason: `缺少：${sc.missing.map((m) => m.label).join('、')}` };
    return availCache;
  }
  const r = await run('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 6000 });
  if (r.code !== 0) {
    availCache = { ok: false, reason: `Docker 不可用（${(r.err || r.out || '').split('\n')[0].slice(0, 80)}）` };
    return availCache;
  }
  availCache = { ok: true, version: r.out.trim(), reason: '' };
  return availCache;
}

// ---------------------------------------------------------------------------
// 配置生成
// ---------------------------------------------------------------------------

function nginxConf(inst) {
  return `# pickai.work V2.0 实例 ${inst.id} · 自动生成，请勿手工修改
server {
    listen 80;
    server_name _;
    root /srv;
    index index.html;

    # 用户端在 /u/（实例内路径恒定）；根路径 302 过去，避免相对资源算错
    location = / { return 302 /u/; }
    location /u/ {
        try_files $uri $uri/ /u/index.html;
    }
    location /api/ {
        proxy_pass http://api:${inst.server_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        # 用 $remote_addr 而非 $proxy_add_x_forwarded_for：登录限流按 IP 计数，防伪造绕过
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}

server {
    listen 8080;
    server_name _;
    root /srv;
    index index.html;

    # 中台在 /admin/（实例内路径恒定）
    location = / { return 302 /admin/; }
    location /admin/ {
        try_files $uri $uri/ /admin/index.html;
    }
    location /api/ {
        proxy_pass http://api:${inst.server_port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
`;
}

/**
 * 产物预览端口（2026-10-27）：4400 + N，N 由 app_port 推导（与 4100/4200/4300 同段规则）。
 * 预览服务（server/preview.cjs）必须跑在**与主站不同的 origin** 上 —— 生成代码是 AI 写的，
 * 同源时它能读到主站的 localStorage / token。容器内固定监听 3103，宿主映射到本端口。
 */
function previewPortOf(inst) {
  const n = (Number(inst.app_port) || 4100) - 4100;
  return 4400 + (n > 0 ? n : 1);
}

function composeYml(inst) {
  const p = P.pathsOf(inst.id);
  // 容器以**终端进程自己的 uid/gid** 运行（Linux），两个目的：
  //   ① 最小权限：容器内不以 root 跑（安全）；
  //   ② 一致性：容器写入 /data 的文件与目录 owner = 终端身份 → 终端（www-data）
  //      在 purge/删除实例目录时不会 EACCES。
  //      （实测 2026-10-15：容器以 root 跑时 uploads/ 变成 root:root 755，
  //       终端删不掉，purge 报 `EACCES ... unlink .../uploads/brand-*.jpg` 并残留目录）
  // Windows 无 process.getuid → 不输出该行，保持镜像默认。
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const gid = typeof process.getgid === 'function' ? process.getgid() : null;
  const userLine = (uid !== null && gid !== null) ? `    user: "${uid}:${gid}"\n` : '';
  const previewPort = previewPortOf(inst);
  // 预览对外地址：宿主配 JAI_PREVIEW_PUBLIC_BASE（如 https://preview.pickai.work）时，
  // 每个实例挂在自己的路径前缀下（/inst-0001/...），nginx 反代到本实例的 previewPort。
  // 不配则不写该变量 → 实例侧回退 http://<当前host>:<port>（仅本机/无域名部署可用）。
  const previewBase = String(process.env.JAI_PREVIEW_PUBLIC_BASE || '').replace(/\/+$/, '');
  const previewPublicLine = previewBase
    ? `      JAI_PREVIEW_PUBLIC_URL: "${previewBase}/${inst.id}"\n`
    : '';
  return `# pickai.work V2.0 实例 ${inst.id}（${inst.name}）· 自动生成，请勿手工修改
name: jai-${String(inst.id).replace(/[^a-z0-9_-]/gi, '').toLowerCase()}

services:
  api:
    image: node:22-alpine
    restart: unless-stopped
${userLine}    working_dir: /app/server
    command: ["node", "/app/server/index.cjs"]
    environment:
      JAI_SERVER_PORT: "${inst.server_port}"
      # ⚠️ 容器内**必须**绑 0.0.0.0（不能用生产默认的 127.0.0.1）：web 容器要经容器网络
      #    api:4301 反代 /api/*；绑容器回环会让「端口映射」与「容器内互访」双双失效
      #    （2026-10-15 实测：宿主 4301 连不上、/api/* 全部 502）。对外仍由 docker 映射限制在 127.0.0.1。
      JAI_BIND: "0.0.0.0"
      JAI_DATA_DIR: "/data"
      JAI_DELIVER_ROOT: "/tmp/jai/deliver"
      JAI_GEN_ROOT: "/tmp/jai/gen"
      # 初始管理员：值由宿主进程环境插值（不落盘；未设置时实例侧自行随机并打印到日志）
      # ⚠️ 必须写 \${...}（转义）：本函数体是 JS 模板字符串，未转义会被 JS 抢先求值并抛
      #    ReferenceError —— 实测（2026-10-15）容器驱动因此完全不可用，报 "JAI_ADMIN_USER is not defined"。
      JAI_ADMIN_USER: "\${JAI_ADMIN_USER}"
      JAI_ADMIN_PASS: "\${JAI_ADMIN_PASS}"
      # M3 · 实例 Agent：终端地址（已改写为容器可达）+ 实例身份 + 通道密钥
      JAI_TERMINAL_URL: "\${JAI_TERMINAL_URL}"
      JAI_INSTANCE_ID: "\${JAI_INSTANCE_ID}"
      JAI_CHANNEL_KEY: "\${JAI_CHANNEL_KEY}"
      # 产物预览服务（2026-10-27）：容器内固定 3103，宿主映射到 ${previewPort}
      #   独立 origin 是硬要求 —— 预览跑的是 AI 生成的代码，不能与主站同源
      JAI_PREVIEW_PORT: "3103"
${previewPublicLine}      NODE_ENV: "production"
      TZ: "Asia/Shanghai"
    # 容器内访问宿主上的终端平台（Linux 需 host-gateway；Docker Desktop 原生支持）
    extra_hosts:
      - "host.docker.internal:host-gateway"
    volumes:
      - "${slash(P.SOURCE_DIR)}:/app:ro"
      - "${slash(p.dataDir)}:/data"
      - "${slash(path.join(p.dir, 'tmp'))}:/tmp/jai"
    ports:
      - "127.0.0.1:${inst.server_port}:${inst.server_port}"
      - "127.0.0.1:${previewPort}:3103"

  web:
    image: nginx:alpine
    restart: unless-stopped
    depends_on:
      - api
    volumes:
      - "${slash(P.APP_DIST)}:/srv/u:ro"
      - "${slash(P.CONSOLE_DIST)}:/srv/admin:ro"
      - "${slash(path.join(p.dir, 'nginx.conf'))}:/etc/nginx/conf.d/default.conf:ro"
    ports:
      - "127.0.0.1:${inst.app_port}:80"
      - "127.0.0.1:${inst.console_port}:8080"
`;
}

function writeConfigs(inst) {
  const p = P.pathsOf(inst.id);
  fs.mkdirSync(p.dataDir, { recursive: true });
  fs.mkdirSync(path.join(p.dir, 'tmp'), { recursive: true });
  fs.mkdirSync(p.logsDir, { recursive: true });
  fs.writeFileSync(p.composeFile, composeYml(inst));
  fs.writeFileSync(path.join(p.dir, 'nginx.conf'), nginxConf(inst));
  // 供 process 驱动复用/排障时查看
  fs.writeFileSync(p.configFile, JSON.stringify({
    id: inst.id,
    name: inst.name,
    driver: 'container',
    serverPort: inst.server_port,
    sites: [
      { name: 'app', port: inst.app_port, root: P.APP_DIST, basePath: '/u/' },
      { name: 'console', port: inst.console_port, root: P.CONSOLE_DIST, basePath: '/admin/' },
    ],
  }, null, 2));
}

/** 执行 docker compose（统一带上项目文件） */
async function compose(inst, args, timeoutMs = 120000) {
  const p = P.pathsOf(inst.id);
  // M3：容器内 127.0.0.1 指向容器自身 → 终端地址改写为 host.docker.internal
  const agentEnv = box.agentEnvOf(inst);
  if (agentEnv.JAI_TERMINAL_URL) {
    agentEnv.JAI_TERMINAL_URL = agentEnv.JAI_TERMINAL_URL
      .replace('127.0.0.1', 'host.docker.internal')
      .replace('localhost', 'host.docker.internal');
  }
  return run('docker', ['compose', '-f', p.composeFile, ...args], {
    cwd: p.dir,
    timeout: timeoutMs,
    env: {
      ...process.env,
      COMPOSE_PROJECT_NAME: `jai-${String(inst.id).replace(/[^a-z0-9_-]/gi, '').toLowerCase()}`,
      // 初始管理员账号/密码：只经**进程环境**插值进 compose（${JAI_ADMIN_*}），不写进 compose 文件
      ...box.adminEnvOf(inst),
      ...agentEnv,
    },
  });
}

// ---------------------------------------------------------------------------
// 驱动接口
// ---------------------------------------------------------------------------

async function create(inst) {
  writeConfigs(inst);
  const r = await compose(inst, ['up', '-d', '--remove-orphans']);
  if (r.code !== 0) {
    return { ok: false, detail: `容器启动失败：${(r.err || r.out).split('\n').slice(-3).join(' | ').slice(0, 300)}` };
  }
  return status(inst, { retries: 20 });
}

async function start(inst) {
  writeConfigs(inst); // 每次启动都确保配置与台账一致（端口可能被改过）
  const r = await compose(inst, ['up', '-d', '--remove-orphans']);
  if (r.code !== 0) {
    return { ok: false, detail: `容器启动失败：${(r.err || r.out).split('\n').slice(-3).join(' | ').slice(0, 300)}` };
  }
  return status(inst, { retries: 20 });
}

async function stop(inst) {
  const r = await compose(inst, ['stop']);
  if (r.code !== 0) return { ok: false, detail: `停止失败：${(r.err || r.out).slice(0, 200)}` };
  return { ok: true, detail: '容器已停止（数据保留）' };
}

async function restart(inst) {
  writeConfigs(inst);
  const r = await compose(inst, ['up', '-d', '--force-recreate']);
  if (r.code !== 0) return { ok: false, detail: `重启失败：${(r.err || r.out).slice(0, 200)}` };
  return status(inst, { retries: 20 });
}

async function status(inst, { retries = 0 } = {}) {
  const p = P.pathsOf(inst.id);
  const probe = async () => {
    const r = await compose(inst, ['ps', '--format', 'json'], 30000);
    const lines = String(r.out || '').trim().split('\n').filter(Boolean);
    const containers = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const running = containers.filter((c) => /running/i.test(String(c.State || c.Status || '')));
    return {
      running: running.length >= 2 && r.code === 0,
      detail: {
        containers: containers.map((c) => `${c.Service || '?'}:${c.State || '?'}`),
        files: fs.existsSync(p.composeFile),
      },
    };
  };
  let last = await probe();
  for (let i = 0; i < retries && !last.running; i += 1) {
    await new Promise((res) => setTimeout(res, 1500));
    last = await probe();
  }
  return { ok: last.running, ...last };
}

async function remove(inst) {
  await compose(inst, ['down', '-v', '--remove-orphans'], 120000);
  const p = P.pathsOf(inst.id);
  try {
    fs.rmSync(p.dir, { recursive: true, force: true });
  } catch (err) {
    return { ok: false, detail: `目录删除失败：${err.message}` };
  }
  return { ok: true, detail: '容器已删除、数据目录已清理' };
}

async function tailLog(inst, which = 'api', lines = 60) {
  const r = await compose(inst, ['logs', '--tail', String(lines), which === 'web' ? 'web' : 'api'], 30000);
  return r.out || r.err || '';
}

module.exports = { NAME, available, create, start, stop, restart, status, remove, tailLog };
