/**
 * JAI-work · 本地一键启动（同时拉起三端，Ctrl+C 全部停止）
 * 运行：双击本目录 start-jai-work.bat，或命令行 node start-jai-work.cjs
 *
 * 启动后打开：
 *   用户端（做应用）： http://localhost:5175
 *   业务中台（管理）： http://localhost:5180  登录 admin / <weak-default-pwd>
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = __dirname;            // jai-work-v1.0/
const nodeBin = process.execPath;  // 复用当前 node
const JAI_PORT = 3101;

const SERVICES = [
  { name: '共享后端', cwd: path.join(ROOT, 'server'),
    args: [path.join(ROOT, 'server', 'index.cjs')] },
  { name: '用户端', cwd: path.join(ROOT, 'app'),
    args: [viteCli(path.join(ROOT, 'app')), '--port', '5175', '--strictPort'] },
  { name: '业务中台', cwd: path.join(ROOT, 'console'),
    args: [viteCli(path.join(ROOT, 'console')), '--port', '5180', '--strictPort'] },
];

function viteCli(dir) {
  return path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');
}

const stamp = () => new Date().toTimeString().slice(0, 8);
const children = [];

for (const s of SERVICES) {
  const child = spawn(nodeBin, s.args, {
    cwd: s.cwd,
    env: { ...process.env, JAI_SERVER_PORT: String(JAI_PORT) },
  });
  const tag = `[${stamp()}]`;
  child.stdout.on('data', (d) => console.log(`${tag}[${s.name}] ${String(d).trimEnd()}`));
  child.stderr.on('data', (d) => console.error(`${tag}[${s.name}] ${String(d).trimEnd()}`));
  child.on('exit', (code) => console.log(`${tag}[${s.name}] 退出 code=${code}`));
  children.push(child);
}

process.on('SIGINT', () => {
  console.log('\n收到退出，正在关闭三端...');
  for (const c of children) { try { c.kill(); } catch {} }
  setTimeout(() => process.exit(0), 600);
});

console.log('='.repeat(60));
console.log('JAI-work 本地三端启动中...（Ctrl+C 全部停止）');
console.log('  用户端: http://localhost:5175');
console.log('  中台:   http://localhost:5180  (admin / <weak-default-pwd>)');
console.log('  后端:   http://localhost:3101/health');
console.log('='.repeat(60));
