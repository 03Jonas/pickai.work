/**
 * JAI-work · C4 容器沙箱（T10 · B-102 · 阶段 2）
 * 职责：用 Docker 容器隔离运行 LLM 生成的静态站（不可信代码），提供 previewUrl
 *
 * 设计（docs/jai-work-v1.0/07-LLM生成闭环-技术方案/07-LLM生成闭环-技术方案.md §7 + 06 开发任务表 T10）：
 * 1. 检测优先：isDockerAvailable() 为 false 时调用方应回退简式沙箱（c3-build/src/sandbox.js）
 * 2. 静态站容器：nginx:alpine + 只读挂载 workdir（LLM 产物不可信，:ro 防篡改宿主机）
 * 3. 资源限制：--memory / --cpus，防失控
 * 4. 健康检查：端口探活轮询（复用简式沙箱的探活思路）
 * 5. 超时回收：定时器到点自动 stop（防孤儿容器吃资源）
 * 6. 孤儿清理：启动前清理 jai-c4- 前缀的遗留容器（对齐简式沙箱 pid 校验/清孤儿逻辑）
 * 7. 命名规范：容器名 jai-c4-<projectId>（与 B-111 的 jai-c4 标识对齐，便于识别归属）
 *
 * ⚠️ 状态（2026-09-30）：本机 Docker 未安装（T9 止步评估：wsl.exe 被安全策略拦截，
 *    Docker Desktop 需管理员 + 重启），代码层完成、回退路径已测，**容器真跑待 Docker 就绪后验证**
 *    （验证命令见文件底部注释）。
 */

const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const IMAGE = 'nginx:alpine';
// T11：带后端产物（runtime=node）用 node 镜像；容器内监听端口由 -e PORT 注入
const NODE_IMAGE = 'node:22-alpine';
const NODE_CONTAINER_PORT = 3000;
const CONTAINER_PREFIX = 'jai-c4-';
const PORT_MIN = 3001;
const PORT_MAX = 3999;
const START_TIMEOUT_MS = 20000;   // 容器启动+探活上限
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000; // 运行超时回收（30 分钟）

// ---- 底层：异步 docker CLI（B-114：禁 spawnSync，统一异步 spawn）----
function dockerRun(args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const proc = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch { /* 已退出 */ }
      resolve({ ok: false, error: `docker ${args[0]} 超时（${timeoutMs}ms）` });
    }, timeoutMs);
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ ok: true, stdout: stdout.trim() });
      else resolve({ ok: false, error: (stderr || stdout || `exit ${code}`).slice(0, 500) });
    });
  });
}

/** Docker 是否可用（daemon 就绪） */
async function isDockerAvailable() {
  const r = await dockerRun(['version', '--format', '{{.Server.Version}}'], 8000);
  return r.ok;
}

/** 确保镜像存在（无则拉取；拉取失败返回 false，调用方回退简式沙箱） */
async function ensureImage(image = IMAGE) {
  const has = await dockerRun(['image', 'inspect', image], 8000);
  if (has.ok) return true;
  const pulled = await dockerRun(['pull', image], 300000); // 首次拉取可能较慢
  return pulled.ok;
}

/** 清理孤儿容器（jai-c4- 前缀、已退出或遗留的） */
async function cleanupOrphans() {
  const list = await dockerRun(['ps', '-a', '--filter', `name=${CONTAINER_PREFIX}`, '--format', '{{.Names}}'], 10000);
  if (!list.ok || !list.stdout) return 0;
  const names = list.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  let n = 0;
  for (const name of names) {
    const stopped = await dockerRun(['rm', '-f', name], 10000);
    if (stopped.ok) n += 1;
  }
  return n;
}

/** 找宿主机可用端口（与简式沙箱同款探测逻辑） */
function findFreePort(start = PORT_MIN) {
  return new Promise((resolve, reject) => {
    const tryNext = (p) => {
      if (p > PORT_MAX) return reject(new Error('没有可用端口（3001-3999 全部占用）'));
      const srv = net.createServer();
      srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(p)));
      srv.on('error', () => tryNext(p + 1));
    };
    tryNext(start);
  });
}

function probePort(port, pathName = '/home.html', timeoutMs = 3000) {
  return new Promise((resolve) => {
    const http = require('node:http');
    const req = http.get(`http://127.0.0.1:${port}${pathName}`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false); });
  });
}

/**
 * 启动容器沙箱（静态站）
 * @param {Object} args
 * @param {string} args.workdir - 静态文件根目录（src/pages，只读挂载）
 * @param {string} args.projectId - 项目 ID（容器名后缀）
 * @param {number} [args.port] - 宿主机端口（默认自动探测）
 * @param {number} [args.timeoutMs] - 运行超时回收（默认 30 分钟）
 * @param {string} [args.image] - 镜像（默认 nginx:alpine）
 * @returns {Promise<{ok:true, containerId, name, port, previewUrl, pidHandle}>}
 *          | {ok:false, error}
 */
async function startContainer({ workdir, projectId, port, timeoutMs = DEFAULT_TIMEOUT_MS, image, runtime = 'static' }) {
  if (!workdir || typeof workdir !== 'string') return { ok: false, error: 'workdir 缺失' };
  if (!path.isAbsolute(workdir)) return { ok: false, error: 'workdir 必须为绝对路径' };
  const isNode = runtime === 'node';
  const useImage = image || (isNode ? NODE_IMAGE : IMAGE);
  const containerPort = isNode ? NODE_CONTAINER_PORT : 80;
  const startTimeout = isNode ? 180000 : START_TIMEOUT_MS; // 带后端要装依赖，首次可达 1 分钟以上
  const name = `${CONTAINER_PREFIX}${projectId || Date.now().toString(36)}`;
  const usePort = port || (await findFreePort());

  // 宿主机路径给 -v：Windows 下 Docker Desktop 接受 /e/xxx 或 E:\xxx（Git Bash 风格需转换）。
  // 用原生反斜杠绝对路径（Docker Desktop on Windows 均支持）。
  const hostPath = path.resolve(workdir);

  const args = [
    'run', '-d', '--rm',
    '--name', name,
    '-p', `127.0.0.1:${usePort}:${containerPort}`,
  ];
  if (isNode) {
    // 带后端产物：
    //  · 源码挂载**必须可写**：Docker 要在 /app 下创建 node_modules 挂载点，只读挂载会失败（实测踩过）；
    //  · node_modules 挂到容器内**匿名卷** —— 若让它落在宿主挂载目录，
    //    Windows 上 npm 创建的 .bin 软链会 EACCES，且会污染宿主机目录；
    //  · npm 缓存用命名卷复用，首次装依赖约 1 分钟、后续几秒；
    //  · workdir 本身是每次构建重建的临时目录，容器写它无副作用。
    args.push(
      '-v', `${hostPath}:/app`,
      '-v', '/app/node_modules',
      '-v', 'jai-npm-cache:/root/.npm',
      '-w', '/app',
      '-e', `PORT=${containerPort}`,
      '--memory', '512m',
      '--cpus', '1',
      '--network', 'bridge',
      useImage,
      'sh', '-c', 'npm install --omit=dev --no-audit --no-fund --no-package-lock && node server.js',
    );
  } else {
    args.push(
      '-v', `${hostPath}:/usr/share/nginx/html:ro`,
      '--memory', '256m',
      '--cpus', '0.5',
      '--network', 'bridge',
      useImage,
    );
  }
  const r = await dockerRun(args, startTimeout);
  if (!r.ok) return { ok: false, error: `docker run 失败: ${r.error}` };
  const containerId = r.stdout;

  // 健康检查：静态站探页面（nginx 首页可能不是 home.html，先探 /home.html 再探 /）；
  // 带后端探 /api/health（生成协议强制要求实现，缺了就是产物不合格）
  const healthPaths = isNode ? ['/api/health'] : ['/home.html', '/'];
  const t0 = Date.now();
  let healthy = false;
  while (Date.now() - t0 < startTimeout) {
    for (const hp of healthPaths) {
      if (await probePort(usePort, hp, isNode ? 5000 : 3000)) { healthy = true; break; }
    }
    if (healthy) break;
    await new Promise((res) => setTimeout(res, 800));
  }
  if (!healthy) {
    await dockerRun(['rm', '-f', name], 10000);
    return { ok: false, error: `容器健康检查未通过（${startTimeout}ms）：${name}` };
  }

  // 超时回收（防孤儿容器）
  const recycleTimer = setTimeout(() => {
    dockerRun(['rm', '-f', name], 10000);
  }, timeoutMs);
  if (typeof recycleTimer.unref === 'function') recycleTimer.unref();

  return {
    ok: true,
    containerId,
    name,
    port: usePort,
    previewUrl: `http://127.0.0.1:${usePort}`,
    pidHandle: { type: 'docker', containerId, name, port: usePort }, // 与编排器 stopBuild 兼容的句柄
  };
}

/** 停容器（按句柄） */
async function stopContainer(pidHandle) {
  const name = typeof pidHandle === 'string' ? pidHandle : pidHandle?.name;
  if (!name) return false;
  const r = await dockerRun(['rm', '-f', name], 10000);
  return r.ok;
}

module.exports = {
  isDockerAvailable, ensureImage, cleanupOrphans, startContainer, stopContainer, findFreePort,
  CONTAINER_PREFIX, IMAGE, NODE_IMAGE, NODE_CONTAINER_PORT,
};

/**
 * 待 Docker 就绪后的真验证步骤（T9 完成后执行）：
 * 1. docker version 确认 daemon
 * 2. node -e "require('.../c4-docker').startContainer({workdir:'<某 src/pages>', projectId:'verify1'}).then(console.log)"
 * 3. 浏览器开 previewUrl 验证页面
 * 4. 将 build-orchestrator 的 materializeLlmFiles 切到 startSandboxFor（Docker 可用走容器）
 */
