/**
 * pickai.work · 项目仓库层（2026-10-25 · 仓库化改造）
 *
 * 职责：把「用户端项目」变成**一个仓库、多个版本**。
 *   · 每个项目在磁盘上有一个 git 仓库目录（GEN_ROOT/repos/<projectId>/）
 *   · 每次构建成功 = 一个 commit + 一个 tag（版本号沿用十进制计数：v1.0.0 / v1.1.0 / …）
 *   · 交付物不带 .git（用户下载的是干净源码），但服务器端保留完整历史 → 可 diff / 可回滚
 *
 * 为什么用 isomorphic-git 而不是系统 git：
 *   ① 硬规范禁外部命令依赖（见 memory「禁 spawnSync/execFileSync」与 zip 打包的同源教训）
 *   ② 容器基镜像（node:22-alpine / 最小 Ubuntu）**不带 git 二进制** → 外部 git 在生产直接 ENOENT
 *   ③ isomorphic-git 是纯 JS，同一份代码在 Windows / Linux / macOS / 容器内行为一致
 *
 * 依赖：npm i isomorphic-git -w server（已在 server/package.json）
 */

const fs = require('node:fs');
const path = require('node:path');
const git = require('isomorphic-git');

const { GEN_ROOT } = require('./paths.cjs');

/** 仓库根目录（与源码工作目录分开：<GEN_ROOT>/repos/<projectId>/） */
const REPO_ROOT = path.join(GEN_ROOT, 'repos');

/** 提交者身份（平台统一署名；用户端产物的作者就是平台） */
const AUTHOR = { name: 'pickai.work', email: 'bot@pickai.work' };

/**
 * 仓库目录（按 projectId 命名，稳定不变 —— 同一项目的所有版本共用它）
 * @param {string} projectId
 * @returns {string}
 */
function repoDirOf(projectId) {
  return path.join(REPO_ROOT, String(projectId || '').replace(/[^a-zA-Z0-9_-]/g, '_'));
}

/** 仓库是否存在（已 init 过） */
function repoExists(projectId) {
  const dir = repoDirOf(projectId);
  return !!dir && fs.existsSync(path.join(dir, '.git'));
}

/**
 * 确保仓库存在并初始化（幂等）
 * @param {string} projectId
 * @returns {Promise<string>} 仓库目录
 */
async function ensureRepo(projectId) {
  const dir = repoDirOf(projectId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) {
    await git.init({ fs, dir, defaultBranch: 'main' });
    // .gitignore：交付物/构建产物不入库（node_modules 是最常见的一个）
    const gi = path.join(dir, '.gitignore');
    if (!fs.existsSync(gi)) {
      fs.writeFileSync(gi, ['node_modules/', '.DS_Store', '*.log', ''].join('\n'), 'utf8');
    }
  }
  return dir;
}

/**
 * 把一组文件写进仓库工作区（不提交）
 * @param {string} projectId
 * @param {Array<{path:string, content:string|Buffer}>} files 相对仓库根的路径
 */
async function writeFiles(projectId, files) {
  const dir = await ensureRepo(projectId);
  for (const f of files || []) {
    const rel = String(f.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) continue;
    const dst = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, Buffer.isBuffer(f.content) ? f.content : Buffer.from(String(f.content ?? ''), 'utf8'));
  }
  return dir;
}

/**
 * 提交一个版本并打 tag
 * @param {string} projectId
 * @param {object} o
 * @param {string} o.version 版本号（如 v1.1.0）—— 同时作为 tag 名
 * @param {string} [o.message] 提交说明（默认用版本号）
 * @param {string} [o.parent] 父提交（默认当前 HEAD —— 即上一版）
 * @returns {Promise<{oid:string, tag:string}>}
 */
async function commitVersion(projectId, { version, message, parent = null } = {}) {
  const dir = await ensureRepo(projectId);
  const tag = String(version || '').trim();
  if (!tag) throw new Error('commitVersion 缺少 version');

  // 全量加入工作区（仓库工作区就是这一版的完整内容）
  await git.add({ fs, dir, filepath: '.' });
  // statusMatrix 给的是「工作区 ↔ HEAD」逐文件对照；第 3 列非 'unmodified' 即有变化
  const matrix = await git.statusMatrix({ fs, dir });
  const changed = matrix.filter((row) => row[2] !== 'unmodified');
  if (!changed.length) {
    // 内容与上一版完全一致 → 不产生空提交，只补 tag（内容相同也算一版）
    const oid = await git.resolveRef({ fs, dir, ref: 'HEAD' });
    await ensureTag(dir, tag, oid);
    return { oid, tag, empty: true };
  }

  const commitOid = await git.commit({
    fs, dir,
    message: String(message || `发布 ${tag}`),
    author: AUTHOR,
    committer: AUTHOR,
    parent: parent || undefined,
  });
  await ensureTag(dir, tag, commitOid);
  return { oid: commitOid, tag, empty: false };
}

/** 打 tag（已存在则先删 —— 同名版本重新发布允许覆盖） */
async function ensureTag(dir, tag, object) {
  const tags = await git.listTags({ fs, dir });
  if (tags.includes(tag)) {
    await git.deleteTag({ fs, dir, ref: tag });
  }
  await git.tag({ fs, dir, ref: tag, object, force: true });
}

/**
 * 列出仓库里所有版本（按 tag 语义排序）
 * @param {string} projectId
 * @returns {Promise<Array<{tag:string, oid:string, message:string, timestamp:number}>>}
 */
async function listVersions(projectId) {
  const dir = repoDirOf(projectId);
  if (!fs.existsSync(path.join(dir, '.git'))) return [];
  const tags = await git.listTags({ fs, dir });
  const out = [];
  for (const tag of tags) {
    try {
      const oid = await git.resolveRef({ fs, dir, ref: tag });
      const c = await git.readCommit({ fs, dir, oid });
      out.push({
        tag,
        oid,
        message: String(c.commit?.message || '').trim(),
        timestamp: Number(c.commit?.timestamp || 0),
      });
    } catch { /* 损坏的 tag 跳过 */ }
  }
  // 版本号排序：v1.0.0 < v1.1.0 < v1.2.0 … < v1.10.0（十进制计数，禁 SemVer 比较器）
  out.sort((a, b) => cmpVersionTag(a.tag, b.tag));
  return out;
}

/** 版本号比较（十进制计数口径：主版本.次版本.修订） */
function cmpVersionTag(a, b) {
  const pa = String(a || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return String(a).localeCompare(String(b));
}

/**
 * 取某个 ref（tag / 分支 / commit）对应的 tree oid
 * @param {string} dir 仓库目录
 * @param {string} ref
 * @returns {Promise<string|null>}
 */
async function treeOidOf(dir, ref) {
  try {
    const oid = await git.resolveRef({ fs, dir, ref });
    const c = await git.readCommit({ fs, dir, oid });
    return c.commit?.tree || null;
  } catch {
    return null;
  }
}

/**
 * 列出某 ref 下的所有文件（路径 + blob oid）
 *
 * 实现说明：用 readTree 递归展开（isomorphic-git 的 walk map 回调拿不到 entry 的 oid，
 * 而 readTree 直接返回 {mode, path, oid, type} 条目，稳定可读）。
 * @param {string} dir
 * @param {string} ref
 * @returns {Promise<Array<{path:string, oid:string}>>}
 */
async function fileEntriesOf(dir, ref) {
  const treeOid = await treeOidOf(dir, ref);
  if (!treeOid) return [];
  const out = [];
  const walk = async (oid, prefix) => {
    const res = await git.readTree({ fs, dir, oid });
    for (const e of res.tree || []) {
      const p = prefix ? `${prefix}/${e.path}` : e.path;
      if (e.type === 'tree') {
        await walk(e.oid, p);
      } else {
        out.push({ path: p, oid: e.oid });
      }
    }
  };
  await walk(treeOid, '');
  return out;
}

/**
 * 取出某个版本的文件树（用于「以下载某一版源码」）
 * @param {string} projectId
 * @param {string} tag
 * @returns {Promise<Array<{path:string, content:Buffer}>>}
 */
async function filesAtTag(projectId, tag) {
  const dir = repoDirOf(projectId);
  if (!fs.existsSync(path.join(dir, '.git'))) return [];
  const entries = await fileEntriesOf(dir, tag);
  const out = [];
  for (const e of entries) {
    try {
      const { blob } = await git.readBlob({ fs, dir, oid: e.oid });
      out.push({ path: e.path, content: Buffer.from(blob) });
    } catch { /* 跳过读不出的条目 */ }
  }
  return out;
}

/**
 * 两个版本之间的差异摘要（供前端「这一版改了什么」展示）
 * @param {string} projectId
 * @param {string} fromTag
 * @param {string} toTag
 * @returns {Promise<{added:string[], modified:string[], removed:string[], changed:number}>}
 */
async function diffTags(projectId, fromTag, toTag) {
  const dir = repoDirOf(projectId);
  const empty = { added: [], modified: [], removed: [], changed: 0 };
  if (!fs.existsSync(path.join(dir, '.git'))) return empty;
  try {
    const a = await treeMap(dir, fromTag);
    const b = await treeMap(dir, toTag);
    const added = [];
    const modified = [];
    const removed = [];
    for (const [p, oid] of b) {
      if (!a.has(p)) added.push(p);
      else if (a.get(p) !== oid) modified.push(p);
    }
    for (const p of a.keys()) if (!b.has(p)) removed.push(p);
    return { added, modified, removed, changed: added.length + modified.length + removed.length };
  } catch {
    return empty;
  }
}

/** 取某 ref 的文件路径 → blob oid 映射 */
async function treeMap(dir, ref) {
  const map = new Map();
  if (!ref) return map;
  const entries = await fileEntriesOf(dir, ref);
  for (const e of entries) map.set(e.path, e.oid);
  return map;
}

/**
 * 取最新一版的文件树（增量迭代的基线）
 * @param {string} projectId
 * @returns {Promise<Array<{path:string, content:Buffer}>}
 */
async function latestFiles(projectId) {
  const versions = await listVersions(projectId);
  if (!versions.length) return [];
  return filesAtTag(projectId, versions[versions.length - 1].tag);
}

/**
 * 删除整个仓库目录（项目被物理删除时调用）
 * @param {string} projectId
 */
function removeRepo(projectId) {
  const dir = repoDirOf(projectId);
  try {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  REPO_ROOT,
  AUTHOR,
  repoDirOf,
  repoExists,
  ensureRepo,
  writeFiles,
  commitVersion,
  listVersions,
  filesAtTag,
  diffTags,
  latestFiles,
  removeRepo,
  cmpVersionTag,
};
