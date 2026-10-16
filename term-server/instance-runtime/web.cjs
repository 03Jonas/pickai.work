/**
 * pickai.work V2.0 · 实例运行时 · Web 层
 *
 * 每个实例的「前端」由本进程承担：一个进程监听 N 个端口（用户端 / 中台），每个端口做两件事——
 *   1) 托管对应的前端构建产物（SPA fallback 到 index.html）；
 *   2) 把 /api/* 反代到该实例自己的业务后端（127.0.0.1:<serverPort>）。
 *
 * 为什么不用 nginx：V2.0 的实例要能"本机多开且零配置"；nginx 会引入额外的配置与重载步骤。
 * 容器模式下前端由 nginx 承担（见 drivers/container.cjs），本文件服务于 process 模式。
 *
 * 用法：node web.cjs <实例目录>
 * 读取：<实例目录>/instance.json
 *   {
 *     "id": "inst-0001",
 *     "serverPort": 4301,
 *     "sites": [ { "name": "app", "port": 4101, "root": "<app dist 绝对路径>" },
 *                { "name": "console", "port": 4201, "root": "<console dist 绝对路径>" } ]
 *   }
 *
 * 安全：只监听 127.0.0.1（不直接对外；对外由终端平台/nginx 决定）。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const INSTANCE_DIR = process.argv[2] || process.env.JAI_INSTANCE_DIR;
if (!INSTANCE_DIR) {
  console.error('[web] 缺少实例目录参数：node web.cjs <实例目录>');
  process.exit(1);
}

let cfg;
try {
  cfg = JSON.parse(fs.readFileSync(path.join(INSTANCE_DIR, 'instance.json'), 'utf8'));
} catch (err) {
  console.error(`[web] 读取 instance.json 失败：${err.message}`);
  process.exit(1);
}

const MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (msg) => console.log(`[${stamp()}] [web:${cfg.id || '?'}] ${msg}`);

/**
 * 静态文件：命中文件直接返回；未命中的非资源请求回退 index.html（SPA 路由）。
 *
 * ⚠️ 基路径：产物构建期 base 已固化（用户端 /u/、中台 /admin/，见 app|console/scripts/build-base.mjs），
 *    用户端是 `/u/`。所以站点支持 `basePath`：以它开头的请求剥离前缀后取文件；
 *    其它请求 302 回到 basePath（否则相对资源路径会算错，页面白屏）。
 */
function serveStatic(site, req, res) {
  const root = path.resolve(site.root);
  const base = site.basePath || '/';
  let rel = decodeURIComponent(String(req.url || '/').split('?')[0]);

  if (base !== '/') {
    const bare = base.replace(/\/$/, '');
    if (rel === bare || !rel.startsWith(base)) {
      res.statusCode = 302;
      res.setHeader('Location', base);
      return res.end();
    }
    rel = rel.slice(base.length - 1); // '/u/assets/x.js' → '/assets/x.js'
  }

  if (rel.endsWith('/')) rel += 'index.html';
  // 防目录穿越：解析后必须仍在 root 之内
  const filePath = path.resolve(root, '.' + rel);
  if (!filePath.startsWith(root)) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = filePath.split('.').pop().toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    // 构建产物带 hash → 长缓存；index.html 不缓存（避免升级后拿到旧壳）
    res.setHeader('Cache-Control', ext === 'html' ? 'no-cache' : 'public, max-age=86400');
    return res.end(fs.readFileSync(filePath));
  }
  const indexHtml = path.join(root, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME.html);
    res.setHeader('Cache-Control', 'no-cache');
    return res.end(fs.readFileSync(indexHtml));
  }
  res.statusCode = 404;
  return res.end('Not Found');
}

/** 反代 /api/* 到本实例的业务后端 */
function proxyApi(req, res, serverPort) {
  const opts = {
    hostname: '127.0.0.1',
    port: serverPort,
    path: req.url,
    method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${serverPort}` },
  };
  const upstream = http.request(opts, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', (err) => {
    if (res.headersSent) return res.end();
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: `实例后端不可达（${err.code || err.message}）` }));
  });
  // 请求体原样转发（JSON / 上传）
  req.pipe(upstream);
}

const servers = [];
const sites = Array.isArray(cfg.sites) ? cfg.sites : [];
if (sites.length === 0) {
  console.error('[web] instance.json 的 sites 为空，无端口可监听');
  process.exit(1);
}

for (const site of sites) {
  const root = path.resolve(site.root);
  const server = http.createServer((req, res) => {
    if (String(req.url || '').startsWith('/api/')) return proxyApi(req, res, cfg.serverPort);
    return serveStatic(site, req, res);
  });
  server.on('error', (err) => {
    console.error(`[${stamp()}] [web:${cfg.id}] 端口 ${site.port} 监听失败：${err.message}`);
    process.exit(1);
  });
  server.listen(site.port, '127.0.0.1', () => {
    log(`${site.name} 就绪 → http://localhost:${site.port}${site.basePath || '/'}（产物 ${root}）`);
  });
  servers.push(server);
}

log(`共 ${servers.length} 个站点；API 反代 → 127.0.0.1:${cfg.serverPort}`);

function shutdown(sig) {
  log(`收到 ${sig}，关闭 Web 层…`);
  for (const s of servers) { try { s.close(); } catch { /* 忽略 */ } }
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
