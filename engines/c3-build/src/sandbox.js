/**
 * JAI-work · C3 引擎 · C4 沙箱 v0.1（简化版）
 * 职责：spawn 一个 Node 子进程跑内嵌静态文件 server，提供 previewUrl
 *
 * 为什么用 child_process + 内嵌 server 而不是 Docker：
 * - 本机无 Docker 守护进程
 * - 阶段 1 MVP 简化（用户态隔离足够）
 * - 子进程绑死端口，进程退出自动释放
 *
 * 端口分配 3001-3999：
 * - 避开 vite (5175) / 后端常用 3000
 * - 范围足够 demo 多个项目
 */

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');

const PORT_MIN = 3001;
const PORT_MAX = 3999;

// 端口分配器（B-109：纯递增不查占用，已废弃不再被引擎使用；保留导出仅为兼容旧引用）
const defaultPorts = {
  _next: PORT_MIN,
  next() {
    // 简化：直接递增，依赖 server 启动失败回退
    const p = this._next;
    this._next = p + 1;
    if (this._next > PORT_MAX) this._next = PORT_MIN;
    return p;
  },
};

// 内嵌的静态文件 server 脚本（写到临时文件再 spawn）
const SERVER_SCRIPT = `
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const ROOT = args[args.indexOf('--root') + 1];
const PORT = parseInt(args[args.indexOf('--port') + 1], 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const server = http.createServer((req, res) => {
  // 畸形 URL（如 /%）会让 decodeURIComponent 抛异常 → uncaughtException 打挂整个沙箱（B-110）
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch (e) {
    res.writeHead(400); res.end('Bad Request'); return;
  }
  // 防止目录穿越
  const safe = path.normalize(urlPath).replace(/^[\\\\/]+/, '');
  let filePath = path.join(ROOT, safe);
  // 前缀判定必须带 path.sep：否则 ROOT=/tmp/x 与 /tmp/xy 会被误判为「在根内」（安全审计 2026-10-14 · L-2）
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err) { res.writeHead(404); res.end('Not Found'); return; }
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'home.html');
    }
    fs.readFile(filePath, (err2, data) => {
      if (err2) { res.writeHead(404); res.end('Not Found'); return; }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('jai-c4-sandbox listening on http://127.0.0.1:' + PORT);
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
`;

/**
 * 启静态 server
 * @param {Object} args
 * @param {string} args.workdir - 静态文件根目录（一般是 src/pages）
 * @param {number} [args.port] - 端口（不传则自动探测 findFreePort；指定时占用即报错）
 * @returns {Promise<{pid, port, proc}>}
 */
async function startServer({ workdir, port }) {
  // 1) 写内嵌 server 脚本到临时文件
  const tmpDir = path.join(os.tmpdir(), 'jai-c4');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  const scriptPath = path.join(tmpDir, `server-${Date.now()}.cjs`);
  fs.writeFileSync(scriptPath, SERVER_SCRIPT, 'utf8');

  // 2) 找可用端口
  const usePort = port || (await findFreePort());
  if (port) {
    // 校验指定端口可用
    const free = await isPortFree(usePort);
    if (!free) throw new Error(`端口 ${usePort} 已被占用`);
  }

  // 3) spawn（B-113：脚本用完即删，不再在 tmp/jai-c4 堆积 server-<ts>.cjs）
  const cleanupScript = () => { try { fs.unlinkSync(scriptPath); } catch { /* 可能已被清理 */ } };
  return new Promise((resolve, reject) => {
    // B-115：用 process.execPath 而不是裸 'node' —— 双击 start-jai-work.bat 启动时
    //       PATH 里没有 node（只有 WorkBuddy 托管运行时，且不进系统 PATH）→ 裸 'node'
    //       会 ENOENT、表现为「沙箱启动失败」，与启动脚本同源的坑。
    const proc = spawn(process.execPath, [scriptPath, '--root', workdir, '--port', String(usePort)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });

    let started = false;
    const timeout = setTimeout(() => {
      if (!started) { cleanupScript(); proc.kill('SIGTERM'); reject(new Error('沙箱启动超时（5s）')); }
    }, 5000);

    proc.stdout.on('data', (d) => {
      const s = d.toString();
      if (s.includes('listening on')) {
        started = true;
        clearTimeout(timeout);
        cleanupScript();
        resolve({ pid: proc.pid, port: usePort, proc });
      }
    });
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      if (!started && s.trim()) {
        clearTimeout(timeout);
        cleanupScript();
        proc.kill('SIGTERM');
        reject(new Error(`沙箱启动失败: ${s}`));
      }
    });
    proc.on('error', (e) => { if (!started) { clearTimeout(timeout); cleanupScript(); reject(e); } });
    proc.on('exit', (code) => { if (!started) { clearTimeout(timeout); cleanupScript(); reject(new Error(`沙箱进程异常退出 code=${code}`)); } });
  });
}

/** 关闭 server（按 pid） */
function stopServer(pid) {
  if (!pid) return false;
  try { process.kill(pid, 'SIGTERM'); return true; } catch { return false; }
}

/** 找可用端口 */
function findFreePort(start = PORT_MIN) {
  return new Promise((resolve, reject) => {
    const tryNext = (p) => {
      if (p > PORT_MAX) return reject(new Error('没有可用端口（3001-3999 全部占用）'));
      const srv = net.createServer();
      srv.listen(p, '127.0.0.1', () => {
        srv.close(() => resolve(p));
      });
      srv.on('error', () => tryNext(p + 1));
    };
    tryNext(start);
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(port, '127.0.0.1', () => { srv.close(() => resolve(true)); });
    srv.on('error', () => resolve(false));
  });
}

module.exports = { startServer, stopServer, defaultPorts, findFreePort, isPortFree };
