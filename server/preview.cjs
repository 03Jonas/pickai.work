/**
 * pickai.work · 产物预览服务（2026-10-27）
 *
 * 解决什么：项目型工作流的产物是静态站点（src/pages/*.html），用户希望在版本详情页
 * **先把它跑起来看**，满意了再打包下载 —— 而不是一上来只给一个 zip。
 *
 * 三条设计红线：
 *   ① **独立源**：预览必须跑在**另一个端口**（默认 3103），不能挂在主站 3101 的路径下。
 *      生成代码是不可信的（AI 写的 JS），同源时它能读到主站的 localStorage / token。
 *      端口不同即 origin 不同 —— 这是**网络边界**层面的隔离，不依赖 iframe 属性写对。
 *   ② **数据源是 git tag，不是磁盘产物**：交付 zip 有 72h TTL（gc.cjs），磁盘 workdir 每版还会被覆盖；
 *      项目仓库里每版一个 tag（project-repo.filesAtTag 纯 JS 读 blob）才是唯一长期可靠来源。
 *      材料化到 <DATA_DIR>/preview-cache/<projectId>/<version>/，命中即复用。
 *   ③ **票据而非会话**：iframe 是跨源请求，主站 Cookie 不该进这个进程。
 *      主站签一张短期 HMAC 票据塞进 URL（/v/<ticket>/...），预览进程只验签、只读文件。
 *
 * 安全兜底（都在本文件内）：
 *   · 只允许 GET / HEAD；路径规范化后必须留在版本目录内（防 ../ 穿越）
 *   · 响应头带 CSP：禁外连（connect-src 'self'）、禁 base 劫持、禁 object
 *   · 不设 X-Frame-Options（就是要被主站 iframe 嵌），也不设 frame-ancestors
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { DATA_DIR, GEN_ROOT } = require('./paths.cjs');
const projectRepo = require('./project-repo.cjs');
const logger = require('./logger.cjs');

/** 材料化缓存根：<DATA_DIR>/preview-cache/<projectId>/<version>/ */
const CACHE_ROOT = path.join(DATA_DIR, 'preview-cache');
/** 缓存有效期：超过即视为过期，下次预览重新材料化（GC 也会扫） */
const CACHE_TTL_MS = 30 * 60 * 1000;
/** 票据有效期：一次预览会话足够长（只读权限，风险可控） */
const TICKET_TTL_MS = 6 * 3600 * 1000;

const BIND = process.env.JAI_PREVIEW_BIND || '0.0.0.0';
const PORT_BASE = Number(process.env.JAI_PREVIEW_PORT || 3103);

// ---- 签名密钥：与主站共用 server/data/.secret（重启不失效；不 require auth.cjs 避免循环依赖）----
const SECRET = (() => {
  const f = path.join(DATA_DIR, '.secret');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s) return s;
  } catch { /* 首次：由 auth.cjs 创建；这里先随机，重启后票据自然失效（可接受） */ }
  return crypto.randomBytes(32).toString('hex');
})();

const b64u = (buf) => Buffer.from(buf).toString('base64url');

/** 票据签名：HMAC-SHA256(payload) */
function signPayload(payload) {
  return crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}

/**
 * 签发预览票据
 * @param {{projectId:string, version:string}} o
 * @returns {string} ticket（payload.sig）
 */
function issueTicket({ projectId, version }) {
  const payload = b64u(JSON.stringify({
    p: String(projectId || ''),
    v: String(version || ''),
    e: Date.now() + TICKET_TTL_MS,
  }));
  return `${payload}.${signPayload(payload)}`;
}

/**
 * 验票 → 解出 projectId / version；无效或过期返回 null
 * @param {string} ticket
 */
function verifyTicket(ticket) {
  try {
    const [payload, sig] = String(ticket || '').split('.');
    if (!payload || !sig) return null;
    const want = signPayload(payload);
    // 定长比较，避免时序侧信道（长度不等直接判否）
    if (sig.length !== want.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    const o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!o?.p || !o?.v || !o?.e || Number(o.e) < Date.now()) return null;
    return { projectId: String(o.p), version: String(o.v) };
  } catch {
    return null;
  }
}

const safeSeg = (s) => String(s || '').replace(/[^a-zA-Z0-9._-]/g, '_');

/** 某版本的缓存目录 */
function cacheDirOf(projectId, version) {
  return path.join(CACHE_ROOT, safeSeg(projectId), safeSeg(version));
}

/**
 * 材料化：把某个 tag 的站点文件落到预览缓存（幂等，带 .ready 标记防半成品）
 *
 * 只取仓库里 `src/pages/**`（那是部署根，DEPLOY.md 里也是这么说的），
 * 去掉 `src/pages/` 前缀后平铺 —— 与用户解压 zip 后「把 src/pages 部署到静态服务器」完全同构。
 *
 * @param {string} projectId
 * @param {string} version
 * @returns {Promise<string|null>} 目录；无仓库/无该 tag 返回 null
 */
async function materialize(projectId, version) {
  const dir = cacheDirOf(projectId, version);
  const ready = path.join(dir, '.ready');
  if (fs.existsSync(ready)) {
    // 超过 TTL 视为过期（内容可能已随版本重建变化）→ 重做
    const age = Date.now() - fs.statSync(ready).mtimeMs;
    if (age < CACHE_TTL_MS) return dir;
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const files = await projectRepo.filesAtTag(projectId, version).catch(() => []);
  if (!files.length) return null;

  const tmp = `${dir}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  let count = 0;
  for (const f of files) {
    const rel = String(f.path || '').replace(/\\/g, '/');
    const m = /^src\/pages\/(.+)$/.exec(rel);
    if (!m) continue; // 只要部署根内的文件
    const out = path.join(tmp, ...m[1].split('/'));
    const relCheck = path.relative(tmp, out);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue; // 防御：不许逃出目录
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, f.content);
    count += 1;
  }
  if (!count) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return null;
  }
  fs.writeFileSync(path.join(tmp, '.ready'), String(Date.now()), 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.renameSync(tmp, dir);
  logger.info('预览材料化完成', { projectId, version, files: count });
  return dir;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/** 生成站点用的安全头：禁外连、禁 object 嵌入、禁 base 劫持（不限制被谁 iframe 嵌入） */
const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

function sendText(res, code, text) {
  res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

/**
 * 请求处理：/v/<ticket>/<相对路径>
 * 相对路径为空 → home.html（与 DEPLOY.md 的「默认首页设为 home.html」一致）
 */
async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendText(res, 405, 'Method Not Allowed');
  }
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }
  const m = /^\/v\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m) return sendText(res, 404, 'Not Found');
  const claim = verifyTicket(m[1]);
  if (!claim) return sendText(res, 403, '预览链接已失效，请回到版本详情页重新打开');

  const rel = String(m[2] || '/').replace(/^\/+/, '');
  const dir = await materialize(claim.projectId, claim.version).catch(() => null);
  if (!dir) return sendText(res, 404, '该版本的产物不存在（可能早于仓库化改造，请重新生成）');

  // 目录请求 → 默认首页
  let target = path.join(dir, ...(rel || 'home.html').split('/'));
  try {
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      const home = fs.existsSync(path.join(target, 'home.html'))
        ? path.join(target, 'home.html')
        : path.join(target, 'index.html');
      target = home;
    }
  } catch { /* 下游统一 404 */ }

  const relCheck = path.relative(dir, target);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) return sendText(res, 403, 'Forbidden');
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    // 单页应用兜底：找不到文件又没有扩展名 → 回 home.html（避免生成站点用 pushState 时白屏）
    if (!path.extname(target) && fs.existsSync(path.join(dir, 'home.html'))) {
      target = path.join(dir, 'home.html');
    } else {
      return sendText(res, 404, 'Not Found');
    }
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': fs.statSync(target).size,
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(target).pipe(res);
}

let server = null;
let listeningPort = 0;

/** 在 base 附近找一个能监听的端口（被占用就 +1，最多试 20 个） */
function listenAt(base) {
  return new Promise((resolve, reject) => {
    let port = base;
    let tries = 0;
    const attempt = () => {
      const s = http.createServer(handler);
      const onErr = () => {
        s.removeListener('listening', onOk);
        try { s.close(); } catch { /* 未起来，忽略 */ }
        port += 1;
        tries += 1;
        if (tries > 20) return reject(new Error(`预览端口从 ${base} 起连续 20 个都被占用`));
        attempt();
      };
      const onOk = () => {
        s.removeListener('error', onErr);
        s.on('error', (e) => logger.warn('预览服务运行时错误', { message: e.message }));
        resolve({ server: s, port });
      };
      s.once('error', onErr);
      s.once('listening', onOk);
      s.listen(port, BIND);
    };
    attempt();
  });
}

/**
 * 启动预览服务（幂等：已启动直接返回当前端口）
 * @returns {Promise<number>} 实际监听端口
 */
async function start() {
  if (server && listeningPort) return listeningPort;
  const r = await listenAt(PORT_BASE);
  server = r.server;
  listeningPort = r.port;
  logger.info('预览服务已启动', { port: listeningPort, bind: BIND, cache: CACHE_ROOT });
  if (listeningPort !== PORT_BASE) {
    logger.warn('预览端口被占用，已顺延', { want: PORT_BASE, actual: listeningPort });
  }
  return listeningPort;
}

function stop() {
  if (!server) return;
  try { server.close(); } catch { /* 忽略 */ }
  server = null;
  listeningPort = 0;
}

/** 当前端口（未启动返回 0） */
function port() {
  return listeningPort;
}

/**
 * 清理过期缓存（供 gc.cjs 定时调用；也可单独跑）
 * @param {number} [maxAgeMs]
 * @returns {number} 删除的版本目录数
 */
function sweep(maxAgeMs = 2 * 3600 * 1000) {
  if (!fs.existsSync(CACHE_ROOT)) return 0;
  let removed = 0;
  for (const pid of fs.readdirSync(CACHE_ROOT)) {
    const pdir = path.join(CACHE_ROOT, pid);
    let versions = [];
    try { versions = fs.readdirSync(pdir); } catch { continue; }
    for (const v of versions) {
      const vdir = path.join(pdir, v);
      try {
        if (Date.now() - fs.statSync(vdir).mtimeMs > maxAgeMs) {
          fs.rmSync(vdir, { recursive: true, force: true });
          removed += 1;
        }
      } catch { /* 忽略单个目录 */ }
    }
    try {
      if (!fs.readdirSync(pdir).length) fs.rmdirSync(pdir);
    } catch { /* 非空/权限，忽略 */ }
  }
  return removed;
}

module.exports = {
  CACHE_ROOT,
  TICKET_TTL_MS,
  issueTicket,
  verifyTicket,
  materialize,
  start,
  stop,
  port,
  sweep,
  cacheDirOf,
};
