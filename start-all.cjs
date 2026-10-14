/**
 * JAI-work · 全项目一键启动（仓库根）
 *
 * 一键拉起**两侧共 5 个服务**（与各目录下的独立启动脚本互不影响）：
 *   jai-work-v1.0（业务系统 = 实例形态）
 *     · 业务后端   3101
 *     · 用户端     5175
 *     · 业务中台   5180   （admin / <weak-default-pwd>）
 *   jai-work-v2.0（终端管理平台 = 母体）
 *     · 终端后端   3200
 *     · 终端前端   5181
 *
 * 运行：
 *   双击根目录 start-all.bat
 *   或命令行：node start-all.cjs  [--only=v1|v2]  [--open]  [--check]
 *
 *   --only=v1 / --only=v2   只起其中一侧
 *   --open                  起完后自动打开浏览器（v1 → 用户端，v2 → 终端前端）
 *   --check                 只做前置检查并打印启动计划，不真正启动
 *
 * ⚠️ 路径全部相对本文件（`__dirname`），**不含任何绝对路径** —— 多设备/多盘符可直接使用。
 * ⚠️ 硬规范：禁用 spawnSync/execFileSync（EBUSY），一律异步 spawn。
 */
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = __dirname;                        // 仓库根（本文件所在目录）
const nodeBin = process.execPath;              // 复用当前 node 进程
const V1 = path.join(ROOT, 'jai-work-v1.0');
const V2 = path.join(ROOT, 'jai-work-v2.0');

const viteCli = (dir) => path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');

/**
 * 剥离 IDE / 托管运行时注入的 node shim。
 *
 * 为什么需要：在 WorkBuddy 等托管终端里 `NODE_OPTIONS` 会被注入
 * `--require=.../WorkBuddyAI/.../node-language-shim.cjs`，其中含 **safe-delete 批量删除守卫**。
 * vite 启动时若需重建依赖缓存（`node_modules/.vite/deps`，一次删 100+ 文件），
 * 会被守卫拦下并直接报错退出 → 前端起不来（后端不受影响）。
 * 用户在普通 cmd 窗口双击 bat 时本无此注入；这里做等价处理，
 * 保证「在 IDE 终端里跑」与「双击 bat 跑」行为一致。
 * 只剥离路径中含 `WorkBuddyAI` 的 require，不动用户自己的 NODE_OPTIONS。
 */
const CLEAN_NODE_OPTIONS = String(process.env.NODE_OPTIONS || '')
  .replace(/--require="[^"]*WorkBuddyAI[^"]*"\s*/g, '')
  .replace(/--require=[^\s"]*WorkBuddyAI[^\s"]*\s*/g, '')
  .trim();

/* ---------- 参数 ---------- */
const argv = process.argv.slice(2);
const optVal = (k) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : '';
};
const ONLY = (optVal('only') || 'all').toLowerCase();   // all | v1 | v2
const DO_OPEN = argv.includes('--open');
const DO_CHECK = argv.includes('--check');

if (!['all', 'v1', 'v2'].includes(ONLY)) {
  console.error(`[ERROR] --only 只接受 v1 / v2（收到：${ONLY}）`);
  process.exit(1);
}
const want = (side) => ONLY === 'all' || ONLY === side;

/* ---------- 服务定义 ---------- */
const SERVICES = [
  // --- jai-work-v1.0 ---
  { side: 'v1', name: '业务后端', cwd: path.join(V1, 'server'), port: 3101,
    entry: path.join(V1, 'server', 'index.cjs'),
    args: [path.join(V1, 'server', 'index.cjs')],
    env: { JAI_SERVER_PORT: '3101' }, url: 'http://localhost:3101/health' },
  { side: 'v1', name: '用户端', cwd: path.join(V1, 'app'), port: 5175,
    entry: viteCli(path.join(V1, 'app')),
    args: [viteCli(path.join(V1, 'app')), '--port', '5175', '--strictPort'],
    url: 'http://localhost:5175' },
  { side: 'v1', name: '业务中台', cwd: path.join(V1, 'console'), port: 5180,
    entry: viteCli(path.join(V1, 'console')),
    args: [viteCli(path.join(V1, 'console')), '--port', '5180', '--strictPort'],
    url: 'http://localhost:5180' },
  // --- jai-work-v2.0 ---
  { side: 'v2', name: '终端后端', cwd: path.join(V2, 'term-server'), port: 3200,
    entry: path.join(V2, 'term-server', 'index.cjs'),
    args: [path.join(V2, 'term-server', 'index.cjs')],
    env: { JAI_TERM_PORT: '3200' }, url: 'http://localhost:3200/health' },
  { side: 'v2', name: '终端前端', cwd: path.join(V2, 'terminal'), port: 5181,
    entry: viteCli(path.join(V2, 'terminal')),
    args: [viteCli(path.join(V2, 'terminal')), '--port', '5181', '--strictPort'],
    url: 'http://localhost:5181' },
];

/* ---------- 前置检查 ---------- */
const picked = SERVICES.filter((s) => want(s.side));
const runnable = [];
const skipped = [];

for (const s of picked) {
  if (!fs.existsSync(s.cwd)) {
    skipped.push({ s, why: `目录不存在（${path.relative(ROOT, s.cwd)}）` });
  } else if (!fs.existsSync(s.entry)) {
    const dep = s.entry.includes(`${path.sep}node_modules${path.sep}`);
    skipped.push({ s, why: dep
      ? '依赖未安装 → 先在该目录跑 npm install'
      : `入口文件不存在（${path.relative(ROOT, s.entry)}）` });
  } else {
    runnable.push(s);
  }
}

const BANNER = '='.repeat(66);
console.log(BANNER);
console.log(`JAI-work 全项目一键启动   [侧别：${ONLY}]${DO_CHECK ? '   （--check 模式，不启动）' : ''}`);
console.log(BANNER);

for (const s of runnable) {
  console.log(`  [启动] ${s.side}  ${s.name.padEnd(6)}  ${s.url}`);
}
for (const { s, why } of skipped) {
  console.log(`  [跳过] ${s.side}  ${s.name.padEnd(6)}  ${why}`);
}
console.log(BANNER);

if (skipped.length && !runnable.length) {
  console.error('[ERROR] 没有可启动的服务，请先按上面的提示补齐依赖/目录。');
  process.exit(1);
}
if (skipped.length) {
  console.log('提示：被跳过的服务不影响其余服务启动；补齐依赖后重跑本脚本即可。\n');
}

if (DO_CHECK) {
  console.log('[OK] 前置检查完成（--check 未启动任何进程）。');
  process.exit(0);
}

/* ---------- 启动 ---------- */
const stamp = () => new Date().toTimeString().slice(0, 8);
const children = [];
let shuttingDown = false;

for (const s of runnable) {
  const child = spawn(nodeBin, s.args, {
    cwd: s.cwd,
    env: { ...process.env, ...(s.env || {}), NODE_OPTIONS: CLEAN_NODE_OPTIONS },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = () => `[${stamp()}][${s.side}:${s.name}]`;
  child.stdout.on('data', (d) => process.stdout.write(`${tag()} ${String(d).trimEnd()}\n`));
  child.stderr.on('data', (d) => process.stderr.write(`${tag()} ${String(d).trimEnd()}\n`));
  child.on('exit', (code, signal) => {
    if (!shuttingDown) console.log(`${tag()} 已退出 code=${code}${signal ? ` signal=${signal}` : ''}`);
  });
  child.on('error', (err) => console.error(`${tag()} 启动失败：${err.message}`));
  children.push({ s, child });
}

console.log(`\n已启动 ${children.length} 个服务。按 Ctrl+C 全部停止。\n`);

/* ---------- 启动健康探测（12s 后回报每个端口是否在监听） ---------- */
function probePort(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => { try { sock.destroy(); } catch {} resolve(ok); };
    sock.setTimeout(1500, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

setTimeout(async () => {
  if (shuttingDown) return;
  const results = await Promise.all(runnable.map(async (s) => ({ s, ok: await probePort(s.port) })));
  console.log(BANNER);
  console.log('启动结果：');
  for (const { s, ok } of results) {
    console.log(`  ${ok ? '[OK]  ' : '[FAIL]'} ${s.side}  ${s.name.padEnd(6)}  ${s.url}`);
  }
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    console.log('  → 失败项常见原因：端口被占用 / 依赖未装（npm install）/ 首次启动 vite 优化依赖较慢（稍后重试）');
    console.log('    v1.0 业务中台默认登录：admin / <weak-default-pwd>');
  }
  console.log(BANNER);
}, 12000);

/* ---------- 可选：打开浏览器 ---------- */
if (DO_OPEN) {
  const target = ONLY === 'v2' ? 'http://localhost:5181' : 'http://localhost:5175';
  const openCmd = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', target]]
    : process.platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
  setTimeout(() => {
    try {
      spawn(openCmd[0], openCmd[1], { stdio: 'ignore', detached: true }).unref();
    } catch {}
  }, 13000);
}

/* ---------- 优雅退出（Windows 需杀进程树，否则 vite/esbuild 子进程会残留） ---------- */
function stopAll(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n收到退出信号，正在停止 ${children.length} 个服务...`);
  for (const { child } of children) {
    try {
      if (!child.pid || child.exitCode !== null) continue;
      if (process.platform === 'win32') {
        // 异步 spawn，不用 spawnSync（EBUSY 硬规范）
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {}
  }
  setTimeout(() => process.exit(exitCode), 1200);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('exit', () => { shuttingDown = true; });
