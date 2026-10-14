/**
 * JAI-work V2.0 · 终端管理平台 · 本地一键启动
 * 运行：双击本目录 start-terminal.bat，或命令行 node start-terminal.cjs
 *
 * 启动后打开：
 *   终端平台后端： http://localhost:3200/health
 *   （终端前端 terminal/ 于 M1-07 接入，端口 5181）
 *
 * ⚠️ 终端平台**独立于业务实例**：本脚本只起终端自己的进程，
 *    与 jai-work-v1.0 的 start-jai-work.cjs（用户端 / 中台 / 业务后端）互不影响。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = __dirname;            // jai-work-v2.0/
const nodeBin = process.execPath;  // 复用当前 node（禁裸 spawn('node')）
const TERM_PORT = 3200;

const SERVICES = [
  { name: '终端后端', cwd: path.join(ROOT, 'term-server'),
    args: [path.join(ROOT, 'term-server', 'index.cjs')] },
  { name: '终端前端', cwd: path.join(ROOT, 'terminal'),
    args: [viteCli(path.join(ROOT, 'terminal')), '--port', '5181', '--strictPort'] },
];

function viteCli(dir) {
  return path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');
}

const stamp = () => new Date().toTimeString().slice(0, 8);
const children = [];

for (const s of SERVICES) {
  const child = spawn(nodeBin, s.args, {
    cwd: s.cwd,
    env: { ...process.env, JAI_TERM_PORT: String(TERM_PORT) },
  });
  const tag = `[${stamp()}]`;
  child.stdout.on('data', (d) => console.log(`${tag}[${s.name}] ${String(d).trimEnd()}`));
  child.stderr.on('data', (d) => console.error(`${tag}[${s.name}] ${String(d).trimEnd()}`));
  child.on('exit', (code) => console.log(`${tag}[${s.name}] 退出 code=${code}`));
  children.push(child);
}

process.on('SIGINT', () => {
  console.log('\n收到退出，正在关闭终端平台...');
  for (const c of children) { try { c.kill(); } catch {} }
  setTimeout(() => process.exit(0), 600);
});

console.log('='.repeat(64));
console.log('JAI-work V2.0 · 终端管理平台启动中...（Ctrl+C 停止）');
console.log('  终端前端: http://localhost:5181');
console.log(`  终端后端: http://localhost:${TERM_PORT}/health`);
console.log('  ⚠️ 本平台独立于业务实例；业务实例由本平台创建与纳管');
console.log('='.repeat(64));
