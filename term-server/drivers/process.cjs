/**
 * pickai.work V2.0 · 实例驱动 · 本机多进程（process）
 *
 * 与 container 驱动实现同一接口（见 drivers/index.cjs）。
 * 隔离方式：**独立端口 + 独立数据目录 + 独立库 + 独立进程**（满足设计说明 §10 的隔离硬约束；
 * 容器化是打包方式，在有 Docker 的环境优先走 container 驱动）。
 *
 * 进程模型（每实例 2 个进程）：
 *   server  node <v1.0>/server/index.cjs          env: JAI_SERVER_PORT / JAI_DATA_DIR
 *   web     node instance-runtime/web.cjs <dir>   （托管用户端 + 中台产物，并把 /api 反代到 server）
 *
 * ⚠️ 项目硬规范：**禁用 spawnSync / execFileSync**（本机 EBUSY）——这里全部用 spawn + 事件回调。
 * ⚠️ 子进程 `detached: true` + `unref()`：实例要能在终端平台重启/退出后**继续存活**。
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const P = require('./runtime-paths.cjs');
const box = require('../secret-box.cjs');   // 初始管理员密码解密（注入 JAI_ADMIN_PASS）

const NAME = 'process';

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 端口是否已被监听 */
function portOpen(port, host = '127.0.0.1', timeout = 800) {
  return new Promise((resolve) => {
    if (!port) return resolve(false);
    const sock = net.connect({ port, host });
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; try { sock.destroy(); } catch { /* 忽略 */ } resolve(v); };
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
    sock.setTimeout(timeout, () => done(false));
    return undefined;
  });
}

/** 等端口就绪（轮询） */
async function waitPort(port, ms = 25000) {
  const t0 = Date.now();
  for (;;) {
    if (await portOpen(port)) return true;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** 进程是否存活 */
function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM'; // 存在但无权限 → 视为存活
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readPids(instanceId) {
  return readJson(P.pathsOf(instanceId).pidsFile, {});
}

function writePids(instanceId, pids) {
  fs.writeFileSync(P.pathsOf(instanceId).pidsFile, JSON.stringify(pids, null, 2));
}

/** 启动一个后台进程（日志落文件；detached 使其独立于终端平台存活） */
function startProc({ entry, args = [], cwd, env, logFile }) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  const child = spawn(P.NODE_BIN, [entry, ...args], {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  child.unref();
  return child.pid;
}

/** 结束进程（Windows 杀进程树；Unix 杀进程组） */
function killTree(pid) {
  return new Promise((resolve) => {
    if (!pid || !isAlive(pid)) return resolve();
    if (process.platform === 'win32') {
      const c = spawn('taskkill', ['/PID', String(pid), '/F', '/T'], { stdio: 'ignore', windowsHide: true });
      c.on('exit', () => resolve());
      c.on('error', () => resolve());
      return undefined;
    }
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* 忽略 */ } }
    setTimeout(resolve, 300);
    return undefined;
  });
}

/** 写实例运行配置（web.cjs 读它） */
function writeInstanceConfig(inst) {
  const p = P.pathsOf(inst.id);
  const cfg = {
    id: inst.id,
    name: inst.name,
    serverPort: inst.server_port,
    sites: [
      // 实例内路径恒定：`/u` 用户端、`/admin/` 中台（产物构建期 base 已固化，
      // 见 app|console/scripts/build-base.mjs 与对外地址方案设计说明）
      // ⚠️ 本阶段仍是「双端口各挂一站」；V22-S2 会改为单端口按路径分流 + 根路径入口页
      { name: 'app', port: inst.app_port, root: P.APP_DIST, basePath: '/u/' },
      { name: 'console', port: inst.console_port, root: P.CONSOLE_DIST, basePath: '/admin/' },
    ],
  };
  fs.writeFileSync(p.configFile, JSON.stringify(cfg, null, 2));
  return cfg;
}

// ---------------------------------------------------------------------------
// 驱动接口
// ---------------------------------------------------------------------------

/** 环境是否可用（本机 node 恒可用） */
async function available() {
  const sc = P.selfCheck();
  return { ok: sc.ok, reason: sc.ok ? '' : `缺少：${sc.missing.map((m) => m.label).join('、')}`, detail: sc };
}

/** 创建：建目录 + 写配置 + 启动 */
async function create(inst) {
  const p = P.pathsOf(inst.id);
  fs.mkdirSync(p.dataDir, { recursive: true });
  fs.mkdirSync(p.logsDir, { recursive: true });
  fs.writeFileSync(path.join(p.dir, 'README.txt'),
    `pickai.work V2.0 实例目录\n\n实例：${inst.name}（${inst.id}）\n`
    + `用户端端口：${inst.app_port}\n中台端口：${inst.console_port}\n后端端口：${inst.server_port}\n`
    + '本目录由终端管理平台创建与维护；请勿手工改动 instance.json / pids.json。\n');
  writeInstanceConfig(inst);
  return start(inst);
}

/** 启动（幂等：已在运行则直接返回） */
async function start(inst) {
  const p = P.pathsOf(inst.id);
  const pids = readPids(inst.id);
  if (isAlive(pids.server) && isAlive(pids.web)) {
    return { ok: true, detail: '已在运行', pids };
  }
  fs.mkdirSync(p.dataDir, { recursive: true });
  writeInstanceConfig(inst);

  // 业务后端：独立端口 + 独立数据目录（JAI_DATA_DIR 是 V2.0 多实例隔离的关键）
  // 初始管理员账号/密码来自实例配置（JAI_ADMIN_USER / JAI_ADMIN_PASS）——实例侧 ensureAdminSeed 首次创建
  const serverPid = startProc({
    entry: P.SERVER_ENTRY,
    cwd: path.dirname(P.SERVER_ENTRY),
    env: {
      JAI_SERVER_PORT: String(inst.server_port),
      JAI_DATA_DIR: p.dataDir,
      JAI_DELIVER_ROOT: path.join(p.dir, 'tmp', 'deliver'),
      JAI_GEN_ROOT: path.join(p.dir, 'tmp', 'gen'),
      NODE_ENV: 'production',
      TZ: 'Asia/Shanghai',
      ...box.adminEnvOf(inst),
      ...box.agentEnvOf(inst), // M3：终端地址 + 实例 id + 通道密钥（实例侧 Agent 出站注册/心跳）
    },
    logFile: path.join(p.logsDir, 'server.log'),
  });

  // Web 层：托管产物 + 反代 /api
  const webPid = startProc({
    entry: P.WEB_ENTRY,
    args: [p.dir],
    cwd: P.TERM_SERVER_DIR,
    env: {},
    logFile: path.join(p.logsDir, 'web.log'),
  });

  writePids(inst.id, { server: serverPid, web: webPid, startedAt: new Date().toISOString() });

  const okServer = await waitPort(inst.server_port, 30000);
  const okApp = await waitPort(inst.app_port, 15000);
  const okConsole = await waitPort(inst.console_port, 15000);
  const ok = okServer && okApp && okConsole;
  return {
    ok,
    pids: { server: serverPid, web: webPid },
    detail: ok
      ? `已启动（用户端 :${inst.app_port} / 中台 :${inst.console_port} / 后端 :${inst.server_port}）`
      : `启动异常：后端 ${okServer ? '就绪' : '超时'}、用户端 ${okApp ? '就绪' : '超时'}、中台 ${okConsole ? '就绪' : '超时'}（详见 logs/）`,
  };
}

/** 停止：杀进程树（不动数据） */
async function stop(inst) {
  const pids = readPids(inst.id);
  await killTree(pids.web);
  await killTree(pids.server);
  // 二次确认端口已释放（避免端口占用导致下次启动失败）
  for (const port of [inst.app_port, inst.console_port, inst.server_port]) {
    for (let i = 0; i < 10; i += 1) {
      if (!(await portOpen(port))) break;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  writePids(inst.id, {});
  return { ok: true, detail: '已停止' };
}

/** 重启 = 停止 + 启动 */
async function restart(inst) {
  await stop(inst);
  return start(inst);
}

/** 状态采集：进程存活 + 端口监听（两者都看，避免"显示运行中但打不开"） */
async function status(inst) {
  const pids = readPids(inst.id);
  const serverAlive = isAlive(pids.server);
  const webAlive = isAlive(pids.web);
  const serverPort = await portOpen(inst.server_port);
  const appPort = await portOpen(inst.app_port);
  const consolePort = await portOpen(inst.console_port);
  const running = serverPort && appPort && consolePort;
  return {
    running,
    detail: {
      processes: { server: serverAlive, web: webAlive },
      ports: { app: appPort, console: consolePort, server: serverPort },
    },
  };
}

/** 销毁：停止进程 + 删除实例目录（**含数据**——调用方必须已做二次确认） */
async function remove(inst) {
  await stop(inst);
  const p = P.pathsOf(inst.id);
  try {
    fs.rmSync(p.dir, { recursive: true, force: true });
  } catch (err) {
    return { ok: false, detail: `目录删除失败：${err.message}` };
  }
  return { ok: true, detail: '进程已停止、目录已删除' };
}

/** 日志尾部（排障用） */
function tailLog(inst, which = 'server', lines = 60) {
  const p = P.pathsOf(inst.id);
  const file = path.join(p.logsDir, `${which === 'web' ? 'web' : 'server'}.log`);
  try {
    const all = fs.readFileSync(file, 'utf8').split('\n');
    return all.slice(Math.max(0, all.length - lines)).join('\n');
  } catch {
    return '';
  }
}

module.exports = { NAME, available, create, start, stop, restart, status, remove, tailLog };
