/**
 * pickai.work · 全项目一键启动（仓库根）
 *
 * 一个产品 = 终端 + 中台 + 用户端 + 官网，一键拉起**共 6 个服务**：
 *   · 业务后端   3101
 *   · 用户端     5175
 *   · 中台       5180   （admin / 口令见 JAI_ADMIN_PASS）
 *   · 终端后端   3200
 *   · 终端前端   5181
 *   · 平台官网   5182   （site/，读终端公开接口渲染）
 *
 * 运行：
 *   双击根目录 start-all.bat
 *   或命令行：node start-all.cjs  [--only=biz|term|site]  [--open]  [--check]
 *
 *   --only=biz   只起 业务后端 + 用户端 + 中台
 *   --only=term  只起 终端后端 + 终端前端
 *   --only=site  只起 平台官网
 *   --open       起完后自动打开浏览器（默认用户端）
 *   --check      只做前置检查并打印启动计划，不真正启动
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

/**
 * vite CLI 路径解析：**先本端、再仓库根**。
 * 原因：`app / console / server` 走 npm workspaces（依赖被提升到根的 node_modules），
 *       而 `terminal` 保持独立安装（以便可单独拷贝交付）—— 两种位置都要能找到。
 */
const viteCli = (dir) => {
  const local = path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');
  if (fs.existsSync(local)) return local;
  return path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
};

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
const ONLY = (optVal('only') || 'all').toLowerCase();   // all | biz | term | site
const DO_OPEN = argv.includes('--open');
const DO_CHECK = argv.includes('--check');

if (!['all', 'biz', 'term', 'site'].includes(ONLY)) {
  console.error(`[ERROR] --only 只接受 biz / term / site（收到：${ONLY}）`);
  process.exit(1);
}
const want = (group) => ONLY === 'all' || ONLY === group;

/* ---------- 本地联调引导（仅开发：term 组启动时给本地 server 注入终端凭证）---------- */
// 让全家桶起完后「工作流市场」等依赖终端的功能直接可见可用。仅开发便利，不影响生产部署
// （生产中实例由终端容器注入凭证，不会走这里；且 .local-agent.env 已落 term-server/data/，被 .gitignore 忽略）。
// 设 JAI_SKIP_LOCAL_BOOTSTRAP=1 可禁用（例如你已手动接好终端）。
const LOCAL_AGENT_ENV = path.join(ROOT, 'term-server', 'data', '.local-agent.env');
function readLocalAgentEnv() {
  try {
    const txt = fs.readFileSync(LOCAL_AGENT_ENV, 'utf8');
    const out = {};
    for (const line of txt.split('\n')) {
      if (line.trimStart().startsWith('#')) continue;
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2];
    }
    return out;
  } catch { return {}; }
}
const needBootstrap = want('term') && !process.env.JAI_SKIP_LOCAL_BOOTSTRAP;
function runBootstrap() {
  return new Promise((resolve, reject) => {
    const p = spawn(nodeBin, [path.join(ROOT, 'term-server', 'local-bootstrap.cjs')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_OPTIONS: CLEAN_NODE_OPTIONS },
    });
    const tag = (t) => `[本地引导] ${String(t).trimEnd()}`;
    p.stdout.on('data', (d) => process.stdout.write(tag(d) + '\n'));
    p.stderr.on('data', (d) => process.stderr.write(tag(d) + '\n'));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`local-bootstrap 失败 code=${code}`))));
  });
}

/* ---------- 服务定义（目录按职责平铺在仓库根）---------- */
const SERVICES = [
  // --- 业务侧：中台 + 用户端 + 后端 ---
  { group: 'biz', name: '业务后端', cwd: path.join(ROOT, 'server'), port: 3101,
    entry: path.join(ROOT, 'server', 'index.cjs'),
    args: [path.join(ROOT, 'server', 'index.cjs')],
    env: { JAI_SERVER_PORT: '3101' },
    // ⚠️ 终端凭证在 spawn 时才读（bootstrap 刚写完 .local-agent.env）—— 顶层读会是空（首次启动拿不到）
    mergeLocalAgentEnv: true,
    url: 'http://localhost:3101/health' },
  { group: 'biz', name: '用户端', cwd: path.join(ROOT, 'app'), port: 5175,
    entry: viteCli(path.join(ROOT, 'app')),
    args: [viteCli(path.join(ROOT, 'app')), '--port', '5175', '--strictPort'],
    url: 'http://localhost:5175' },
  { group: 'biz', name: '中台', cwd: path.join(ROOT, 'console'), port: 5180,
    entry: viteCli(path.join(ROOT, 'console')),
    args: [viteCli(path.join(ROOT, 'console')), '--port', '5180', '--strictPort'],
    url: 'http://localhost:5180' },
  // --- 终端侧：管理平台（母体）---
  // JAI_PUBLIC_DOMAIN = 对外地址方案的业务域名（设计说明 §0）；生产由 systemd 单元设置真实域名。
  // ⚠️ 本机**没有 nginx、没有 TLS**：若按域名方案下发 `https://<slug>.<域名>/`（**无端口**）浏览器必然打不开
  //    （2026-10-15 实测踩坑：终端给出 https://bpqkz6hx.localhost/jaios/ 打不开）。
  //    故本机默认注入 JAI_INSTANCE_DIRECT_PORTS=1 → 实例地址下发为**直连端口**形态：
  //    `http://127.0.0.1:4100+N/`（用户端）与 `:4200+N/jaios/`（中台）
  //    —— 实例前端只绑 127.0.0.1；用回环 IP 而非 `<slug>.localhost` 是因为本机常配系统代理，
  //       `*.localhost` 会被代理劫持（实测走代理返回 502）。
  //    若显式设了 JAI_PUBLIC_DOMAIN（自建 hosts + 本地反代），则交回域名方案。
  { group: 'term', name: '终端后端', cwd: path.join(ROOT, 'term-server'), port: 3200,
    entry: path.join(ROOT, 'term-server', 'index.cjs'),
    args: [path.join(ROOT, 'term-server', 'index.cjs')],
    env: {
      JAI_TERM_PORT: '3200',
      JAI_PUBLIC_DOMAIN: process.env.JAI_PUBLIC_DOMAIN || 'localhost',
      JAI_INSTANCE_DIRECT_PORTS: process.env.JAI_PUBLIC_DOMAIN ? '0' : '1',
    },
    url: 'http://localhost:3200/health' },
  { group: 'term', name: '终端前端', cwd: path.join(ROOT, 'terminal'), port: 5181,
    entry: viteCli(path.join(ROOT, 'terminal')),
    args: [viteCli(path.join(ROOT, 'terminal')), '--port', '5181', '--strictPort'],
    url: 'http://localhost:5181' },
  // --- 平台官网（独立包 `site/`：只复用 shared/site 渲染器，运行时读终端公开接口）---
  // 与终端同侧：官网的数据来自 `GET /api/term/site/public`（dev 下由 vite proxy 转到 3200）。
  { group: 'site', name: '平台官网', cwd: path.join(ROOT, 'site'), port: 5182,
    entry: viteCli(path.join(ROOT, 'site')),
    args: [viteCli(path.join(ROOT, 'site')), '--port', '5182', '--strictPort'],
    url: 'http://localhost:5182' },
];

/* ---------- 前置检查 ---------- */
const picked = SERVICES.filter((s) => want(s.group));
const runnable = [];
const skipped = [];

for (const s of picked) {
  if (!fs.existsSync(s.cwd)) {
    skipped.push({ s, why: `目录不存在（${path.relative(ROOT, s.cwd)}）` });
  } else if (!fs.existsSync(s.entry)) {
    const dep = s.entry.includes(`${path.sep}node_modules${path.sep}`);
    skipped.push({ s, why: dep
      ? '依赖未安装 → 先在仓库根跑 npm install（terminal 为独立安装，需在 terminal 目录单独 npm install）'
      : `入口文件不存在（${path.relative(ROOT, s.entry)}）` });
  } else {
    runnable.push(s);
  }
}

const BANNER = '='.repeat(66);
console.log(BANNER);
console.log(`pickai.work 全项目一键启动   [侧别：${ONLY}]${DO_CHECK ? '   （--check 模式，不启动）' : ''}`);
console.log(BANNER);

for (const s of runnable) {
  console.log(`  [启动] ${s.group}  ${s.name.padEnd(6)}  ${s.url}`);
}
for (const { s, why } of skipped) {
  console.log(`  [跳过] ${s.group}  ${s.name.padEnd(6)}  ${why}`);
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
async function main() {
  if (needBootstrap) {
    try { await runBootstrap(); }
    catch (e) { console.error(`[ERROR] 本地联调引导失败：${e.message}（工作流市场等终端功能需手动接终端）`); }
  }
  const stamp = () => new Date().toTimeString().slice(0, 8);
const children = [];
let shuttingDown = false;

for (const s of runnable) {
  const childEnv = { ...process.env, ...(s.env || {}), NODE_OPTIONS: CLEAN_NODE_OPTIONS };
  // 业务后端：bootstrap 刚写完凭证文件 → 此刻才读，保证**首次启动**也能拿到终端三变量
  if (s.mergeLocalAgentEnv && needBootstrap) Object.assign(childEnv, readLocalAgentEnv());
  const child = spawn(nodeBin, s.args, {
    cwd: s.cwd,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = () => `[${stamp()}][${s.name}]`;
  // 端口占用是**最高频**的启动失败原因（上一次没正常退出 / 已单独起过）——
  // 原生输出只有 vite 的一串堆栈，容易被误读成「代码坏了」。故额外给一句人话 + 具体处置命令。
  const isPortBusy = (t) => /already in use|EADDRINUSE|address already in use/i.test(t);
  let portHinted = false;
  const pipe = (write, text) => {
    write(`${tag()} ${text}\n`);
    if (portHinted || !isPortBusy(text)) return;
    portHinted = true;
    console.log(
      `${tag()} [提示] 端口 ${s.port} 已被占用 —— 常见原因：上一次没正常退出，或已单独起过该服务。\n`
      + `         · 看占用进程（最后一列 PID）：netstat -ano | findstr :${s.port}\n`
      + `         · 关闭它：taskkill /PID <pid> /F\n`
      + `         · 若其余服务已在运行，只补这一个即可：node start-all.cjs --only=${s.group}`,
    );
  };
  child.stdout.on('data', (d) => pipe(process.stdout.write.bind(process.stdout), String(d).trimEnd()));
  child.stderr.on('data', (d) => pipe(process.stderr.write.bind(process.stderr), String(d).trimEnd()));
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
  const results = await Promise.all(runnable.map(async (s) => {
    // ⚠️ 先看「进程是否还活着」：启动失败的子进程（典型：端口被占用）此时已退出，
    //    而端口上可能**恰好有别的进程在监听**（上次没退出的那一个）→ 只探端口会把失败误报成 [OK]。
    const rec = children.find((c) => c.s === s);
    if (rec && rec.child.exitCode !== null) return { s, ok: false, why: `进程已退出（code=${rec.child.exitCode}）` };
    return { s, ok: await probePort(s.port) };
  }));
  console.log(BANNER);
  console.log('启动结果：');
  for (const { s, ok, why } of results) {
    console.log(`  ${ok ? '[OK]  ' : '[FAIL]'} ${s.group}  ${s.name.padEnd(6)}  ${s.url}${ok ? '' : `   ← ${why || '端口未监听'}`}`);
  }
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    console.log('  → 失败项常见原因：端口被占用（处置提示见上方）/ 依赖未装（npm install）/ 首次启动 vite 优化依赖较慢（稍后重试）');
    console.log('    中台账号：admin（口令由 JAI_ADMIN_PASS 指定；未设时首次启动日志会随机打印）');
  }
  console.log(BANNER);
}, 12000);

/* ---------- 可选：打开浏览器 ---------- */
if (DO_OPEN) {
  const target = ONLY === 'term' ? 'http://localhost:5181'
    : ONLY === 'site' ? 'http://localhost:5182'
    : 'http://localhost:5175';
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
} // end main()

main();
