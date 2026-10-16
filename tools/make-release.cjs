/**
 * pickai.work V2.1 · 发布包生成器（远程部署 + 升级通道）
 *
 * 用法（在仓库根执行）：
 *   node tools/make-release.cjs                   # 版本取 package.json，同时生成 code + deps
 *   node tools/make-release.cjs --code-only       # 只生成 code 包（依赖没变时；升级只需这个）
 *   node tools/make-release.cjs --deps-only
 *   node tools/make-release.cjs --version 2.1.1
 *   node tools/make-release.cjs --list            # 列出已登记的发布包
 *
 * 产出（落在 `term-server/releases/`，元数据落 `term.db` 的 `releases` 表）：
 *   code-<version>.tar.gz    代码包：server/ engines/ app/dist/ console/dist/ term-server/instance-runtime/
 *   deps-<lockhash>.tar.gz   依赖包：server 的生产依赖树（按 package-lock 哈希命名 → **可复用**）
 *
 * ⚠️ 安全（设计说明 §5 硬约束）：包内**绝不包含** `.secret` / `license_ed25519*` / `*.db` /
 *    `agent.json` / `instances/` —— 打包后强制校验，命中即删包并报错。
 * ⚠️ 硬规范：禁 spawnSync / execFileSync（本机 EBUSY），一律异步 spawn。
 */

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const RELEASES_DIR = path.join(ROOT, 'term-server', 'releases');
const SERVER_DIR = path.join(ROOT, 'server');

/** code 包内容（相对仓库根）—— 实例运行所需的一切 */
const CODE_PATHS = [
  'server',
  'engines',
  'app/dist',
  'console/dist',
  'term-server/instance-runtime',
  'package.json',
];

/** code 包排除项（⚠️ `server/data` 含业务库与 .secret，必须排除） */
const CODE_EXCLUDES = [
  '--exclude=server/data',
  '--exclude=server/data/*',
  '--exclude=*.log',
  '--exclude=*.bak*',
  '--exclude=.DS_Store',
  '--exclude=*/node_modules',
  '--exclude=*/node_modules/*',
];

/** 包内**禁止出现**的路径片段（命中即判定打包失败） */
const BANNED = [
  '.secret', 'license_ed25519', '/keys/', 'term.db', 'jai-work.db',
  'agent.json', 'node_modules/.cache', 'docker-compose.yml',
];

/** 保留的发布包数量（每种 kind） */
const KEEP = 3;

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true, ...opts });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += String(d); });
    child.stderr?.on('data', (d) => { err += String(d); });
    child.on('error', (e) => resolve({ code: -1, out, err: err + e.message }));
    child.on('exit', (code) => resolve({ code, out, err }));
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}

function sha256Text(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/** 依赖包标识：package-lock.json 内容哈希前 16 位（lock 不变 → 复用同一个 deps 包） */
function lockHash() {
  const lock = path.join(ROOT, 'package-lock.json');
  if (!fs.existsSync(lock)) return 'nolock';
  return sha256Text(fs.readFileSync(lock)).slice(0, 16);
}

function version() {
  const i = process.argv.indexOf('--version');
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1]).trim();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return String(pkg.version || '0.0.0');
}

/** 列出 tar 包内容（用于安全校验；⚠️ 必须传**相对仓库根**的路径，Windows tar 不认 `E:\...`） */
async function listArchive(relFile) {
  const r = await run('tar', ['-tzf', relFile], { cwd: ROOT });
  return String(r.out || '').split('\n').filter(Boolean);
}

/** 打包后强制安全校验：命中禁项 → 删包并抛错（绝不把含密钥的包交付出去） */
async function assertClean(relFile, absFile) {
  const entries = await listArchive(relFile);
  const hits = entries.filter((e) => BANNED.some((b) => e.includes(b)));
  if (hits.length) {
    try { fs.rmSync(absFile, { force: true }); } catch { /* 忽略 */ }
    throw new Error(`发布包包含禁止内容（已删除该包）：\n    ${hits.slice(0, 8).join('\n    ')}`);
  }
  return entries.length;
}

async function packCode(ver) {
  const file = `code-${ver}.tar.gz`;
  const dest = path.join(RELEASES_DIR, file);
  // ⚠️ 传给 tar 的路径必须是**相对 cwd** 的：Windows 的 tar 会把 `E:\...` 当成 `host:path`
  //    （报 "Cannot connect to E: resolve failed"）。
  const relDest = path.join('term-server', 'releases', file).replace(/\\/g, '/');
  const missing = CODE_PATHS.filter((p) => !fs.existsSync(path.join(ROOT, p)));
  if (missing.length) {
    throw new Error(`缺少打包内容：${missing.join('、')}（前端是否已构建？先跑 npm run build）`);
  }
  const r = await run('tar', ['-czf', relDest, ...CODE_EXCLUDES, ...CODE_PATHS], { cwd: ROOT });
  if (r.code !== 0) throw new Error(`tar 打包失败：${String(r.err || r.out).slice(0, 300)}`);
  const n = await assertClean(relDest, dest);
  return { file, dest, entries: n };
}

/**
 * deps 包：**server 的生产依赖树**（不打包 app/console/terminal 的前端依赖 —— 它们的产物已在 code 包里）。
 * 用 `npm ls --omit=dev --parseable --all` 拿到实际落盘路径（含被提升到根 node_modules 的），
 * 再转成相对仓库根的路径交给 tar。
 */
async function depsPathList() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = await run(npm, ['ls', '--omit=dev', '--parseable', '--all'], { cwd: SERVER_DIR, shell: process.platform === 'win32' });
  const lines = String(r.out || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const rel = [];
  for (const abs of lines) {
    const p = path.relative(ROOT, abs).replace(/\\/g, '/');
    if (!p || p === '.') continue;                 // 跳过仓库根自身
    if (!p.startsWith('node_modules/')) continue;  // 只取依赖目录
    if (!fs.existsSync(path.join(ROOT, p))) continue;
    rel.push(p);
  }
  return [...new Set(rel)];
}

async function packDeps(hash) {
  const file = `deps-${hash}.tar.gz`;
  const dest = path.join(RELEASES_DIR, file);
  const relDest = path.join('term-server', 'releases', file).replace(/\\/g, '/');
  const list = await depsPathList();
  if (!list.length) throw new Error('未解析到任何生产依赖（npm ls 输出为空？）');

  // listFile 同样要相对 cwd（Windows tar 不认 `E:\...`）
  const listName = `.deps-${hash}.list`;
  const listFile = path.join(RELEASES_DIR, listName);
  const relList = path.join('term-server', 'releases', listName).replace(/\\/g, '/');
  fs.writeFileSync(listFile, list.join('\n'));
  try {
    const r = await run('tar', ['-czf', relDest, '-T', relList], { cwd: ROOT });
    if (r.code !== 0) throw new Error(`tar 打包失败：${String(r.err || r.out).slice(0, 300)}`);
  } finally {
    try { fs.rmSync(listFile, { force: true }); } catch { /* 忽略 */ }
  }
  const n = await assertClean(relDest, dest);
  return { file, dest, entries: n, packages: list.length };
}

/** 清理同 kind 的旧包（保留最近 KEEP 个；元数据表也一并清） */
function prune(db, kind) {
  const rows = db.listReleases().filter((r) => r.kind === kind);
  const stale = rows.slice(KEEP);
  for (const r of stale) {
    const f = path.join(RELEASES_DIR, r.file_name);
    try { fs.rmSync(f, { force: true }); } catch { /* 忽略 */ }
    db.deleteRelease(r.id);
  }
  return stale.map((r) => r.file_name);
}

async function register(db, { kind, ver, file, dest, lock }) {
  const sha = await sha256File(dest);
  const size = fs.statSync(dest).size;
  const row = db.saveRelease({
    version: kind === 'code' ? ver : '-',
    kind,
    file_name: file,
    sha256: sha,
    size,
    lock_hash: kind === 'deps' ? lock : (lock || null),
    note: `由 tools/make-release.cjs 生成于 ${new Date().toISOString()}`,
  });
  return { row, sha, size };
}

function human(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  const mb = bytes / 1024 / 1024;
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

async function main() {
  const db = require('../term-server/db.cjs');
  const argv = process.argv.slice(2);

  if (argv.includes('--list')) {
    const rows = db.listReleases();
    if (!rows.length) {
      console.log('（还没有任何发布包；先执行 node tools/make-release.cjs）');
      return;
    }
    console.log('kind   version    file                              size       sha256(前12)');
    for (const r of rows) {
      console.log([
        String(r.kind).padEnd(6),
        String(r.version).padEnd(10),
        String(r.file_name).padEnd(33),
        human(r.size).padEnd(10),
        String(r.sha256).slice(0, 12),
      ].join(' '));
    }
    return;
  }

  const ver = version();
  const lock = lockHash();
  const codeOnly = argv.includes('--code-only');
  const depsOnly = argv.includes('--deps-only');

  fs.mkdirSync(RELEASES_DIR, { recursive: true });
  console.log(`仓库根：${ROOT}`);
  console.log(`版本：${ver}　依赖标识(lockhash)：${lock}\n`);

  if (!depsOnly) {
    const c = await packCode(ver);
    const { sha, size } = await register(db, { kind: 'code', ver, file: c.file, dest: c.dest, lock });
    console.log(`[code] ${c.file}`);
    console.log(`       ${human(size)}　${c.entries} 个条目　sha256=${sha}`);
    const pruned = prune(db, 'code');
    if (pruned.length) console.log(`       已清理旧包：${pruned.join('、')}`);
  }

  if (!codeOnly) {
    const existing = db.findDepsReleaseByLock(lock);
    if (existing && fs.existsSync(path.join(RELEASES_DIR, existing.file_name))) {
      console.log(`[deps] 复用已有依赖包 ${existing.file_name}（lock 未变，无需重传）`);
    } else {
      const d = await packDeps(lock);
      const { sha, size } = await register(db, { kind: 'deps', ver, file: d.file, dest: d.dest, lock });
      console.log(`[deps] ${d.file}`);
      console.log(`       ${human(size)}　${d.packages} 个依赖　${d.entries} 个条目　sha256=${sha}`);
      const pruned = prune(db, 'deps');
      if (pruned.length) console.log(`       已清理旧包：${pruned.join('、')}`);
    }
  }

  const latest = db.latestCodeRelease();
  console.log(`\n当前可交付版本：${latest ? latest.version : '（无）'}`);
}

main().catch((e) => {
  console.error(`\n[失败] ${String((e && e.message) || e)}`);
  process.exitCode = 1;
});
