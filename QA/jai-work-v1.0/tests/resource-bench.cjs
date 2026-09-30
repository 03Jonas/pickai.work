/**
 * QA · 资源占用基准（内存）—— Node 运行时基线 / 后端加载后 / 单沙箱进程近似
 * 运行：node QA/jai-work-v1.0/tests/resource-bench.cjs
 * 方案：被测进程自行上报 process.memoryUsage().rss（不依赖 tasklist/powershell，跨平台可靠）
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const IDX = path.join(ROOT, 'server', 'index.cjs');

function measure(code, waitMs, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'], env: env || process.env });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; });
    const timer = setTimeout(() => { try { p.kill(); } catch { /* 已退出 */ } }, waitMs + 5000);
    p.on('exit', () => {
      clearTimeout(timer);
      const m = buf.match(/(\d+)/);
      resolve(m ? Math.round(Number(m[1]) / 1024) : null);
    });
  });
}

const mb = (kb) => (kb == null ? 'n/a' : `${kb} KB  (${(kb / 1024).toFixed(0)} MB)`);

(async () => {
  const m0 = await measure(
    'setTimeout(()=>{process.stdout.write(String(process.memoryUsage().rss));process.exit(0)},1200)', 1500);
  console.log(`[空 Node 运行时]    ${mb(m0)}`);

  const m1 = await measure(
    `require(${JSON.stringify(IDX)});setTimeout(()=>{process.stdout.write(String(process.memoryUsage().rss));process.exit(0)},2500)`,
    3000, { ...process.env, JAI_SERVER_PORT: '3199' });
  console.log(`[后端应用加载后]    ${mb(m1)}`);
  if (m0 && m1) console.log(`                    → 应用本身增量 ≈ ${m1 - m0} KB (${((m1 - m0) / 1024).toFixed(0)} MB)`);

  const m2 = await measure(
    "require('http').createServer((q,s)=>s.end('ok')).listen(0);setTimeout(()=>{process.stdout.write(String(process.memoryUsage().rss));process.exit(0)},1000)",
    1500);
  console.log(`[单沙箱进程近似]    ${mb(m2)}`);

  console.log('\n注：RSS 为进程常驻内存实测（本机 Windows）；Linux 通常更省。前端由 Nginx 托管静态文件，不占 Node 内存。');
  process.exit(0);
})();
