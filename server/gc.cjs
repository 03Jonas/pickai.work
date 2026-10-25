/**
 * pickai.work · 产物垃圾回收 + 用户配额（R-2，零依赖）
 *
 * 背景（优化/安全审计 M-2）：构建产物（workdir 源码目录 + 交付 zip）**永不清理** ——
 * 用户越多、版本越多，磁盘只增不减；且没有单用户配额，一个人可以把磁盘刷满。
 *
 * 本模块做两件事：
 *   1) **TTL 清理**：删除超过 `JAI_ARTIFACT_TTL_HOURS`（默认 **72**）未改动的产物，
 *      并同步清掉 DB 里的 `packagePath` / `packageName`（否则前端仍显示「有交付包」但下载 404）。
 *   2) **配额查询**：统计单用户产物占用，供构建前拦截（`JAI_USER_QUOTA_MB`，默认 1024MB，0 = 不限）。
 *
 * 产物位置（与 build-orchestrator 保持一致）：
 *   - 交付包：`<os.tmpdir()>/jai-work-deliver/<taskId>/<项目名>.zip`（**目录名即 taskId**）
 *   - 源码目录：`<os.tmpdir()>/jai-gen/<projectId>/`
 *
 * 安全边界：
 *   - **只清理上面两个目录**，绝不碰 `server/data/uploads`（品牌图 / 工单附件）等其他路径；
 *   - 调用方通过 `isActive(taskId)` 让正在构建的任务免于被清（默认不清任何活动任务）；
 *   - 单个条目清理失败不影响其余（循环内 try/catch）。
 *
 * 注意：require 必须带 .cjs 后缀（项目硬规范）；改本文件后需重启 3101 才生效。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const db = require('./db.cjs');
const logger = require('./logger.cjs');

// V2.0：多实例必须隔离产物目录（可由终端平台注入）；默认值与改造前一致
const { DELIVER_ROOT, GEN_ROOT } = require('./paths.cjs');

const DEFAULT_TTL_HOURS = 72;
const DEFAULT_QUOTA_MB = 1024; // 0 = 不限
const GC_INTERVAL_MS = 30 * 60 * 1000; // 每 30 分钟扫一次

/**
 * 读一个非负整数配置：**DB（中台可改）优先 → 环境变量 → 默认值**。
 * 之所以运行时读而不是模块加载时读：中台「空间设置」改完要立即生效，不能等重启。
 */
function readIntConfig(kvKey, envKey, def) {
  try {
    const raw = db.kvGet(kvKey);
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  } catch { /* DB 异常 → 走环境变量 */ }
  if (process.env[envKey] !== undefined) {
    const env = Number(process.env[envKey]);
    if (Number.isFinite(env) && env >= 0) return env;
  }
  return def;
}

/**
 * 当前生效的产物策略（**运行时读取**）。
 * @returns {{ttlHours:number, quotaMb:number}} quotaMb = 0 表示不限
 */
function getConfig() {
  return {
    ttlHours: Math.max(1, readIntConfig('storage_ttl_hours', 'JAI_ARTIFACT_TTL_HOURS', DEFAULT_TTL_HOURS)),
    quotaMb: Math.max(0, readIntConfig('storage_quota_mb', 'JAI_USER_QUOTA_MB', DEFAULT_QUOTA_MB)),
  };
}

/** 保存产物策略（中台「账号管理 → 空间设置」调用）；返回保存后的生效值 */
function setConfig({ ttlHours, quotaMb }) {
  db.kvSet('storage_ttl_hours', String(ttlHours));
  db.kvSet('storage_quota_mb', String(quotaMb));
  return getConfig();
}

/** 递归统计目录字节数；不存在 / 无权限返回 0 */
function dirSize(dir) {
  let total = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += dirSize(p);
      else if (e.isFile()) total += fs.statSync(p).size;
    } catch { /* 单个条目失败不影响整体 */ }
  }
  return total;
}

/** 列出目录下的条目名；目录不存在返回空数组 */
function safeList(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** 是否已超过 TTL（用 mtime 判断「最后写入时间」） */
function isExpired(p, now, ttlMs) {
  try { return now - fs.statSync(p).mtimeMs >= ttlMs; } catch { return false; }
}

/**
 * 执行一次清理。
 * @param {object} [opts]
 * @param {(taskId:string)=>boolean} [opts.isActive] 返回 true 则跳过（如正在构建的任务）
 * @param {string} [opts.deliverRoot] 覆盖交付包根目录（测试用）
 * @param {string} [opts.genRoot] 覆盖源码根目录（测试用）
 * @param {boolean} [opts.touchDb] 是否同步清 DB 引用（默认 true；测试可置 false）
 * @returns {{removedDeliver:number, removedWorkdirs:number, freedBytes:number}}
 */
function runGc({ isActive = () => false, deliverRoot = DELIVER_ROOT, genRoot = GEN_ROOT, touchDb = true } = {}) {
  const now = Date.now();
  const ttlMs = getConfig().ttlHours * 3600 * 1000; // 运行时读取：中台改完立即生效
  let removedDeliver = 0, removedWorkdirs = 0, freedBytes = 0;

  // 1) 交付包：<deliverRoot>/<taskId>/（目录名即 taskId）
  for (const taskId of safeList(deliverRoot)) {
    const dir = path.join(deliverRoot, taskId);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      if (!isExpired(dir, now, ttlMs)) continue;
      if (isActive(taskId)) continue; // 构建中，跳过
      const size = dirSize(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      freedBytes += size;
      removedDeliver += 1;
      // 同步清 DB 引用（否则前端仍显示「有交付包」但点下载 404）
      if (touchDb) {
        try {
          const t = db.loadTask(taskId);
          if (t && (t.packagePath || t.packageName)) {
            t.packagePath = null;
            t.packageName = null;
            db.saveTask(t);
          }
        } catch { /* 忽略：DB 引用清理失败不影响文件清理 */ }
      }
    } catch { /* 单个条目失败不影响整体 */ }
  }

  // 2) 源码目录：<genRoot>/<projectId>/
  //    （构建中的 workdir mtime 是新的，天然不会被清；无需 taskId 映射）
  // ⚠️ 仓库化后 <genRoot>/repos/ 是**所有项目共用的父目录**（每个项目一个 <repos>/<projectId>/），
  //    不能整目录删 —— 否则一次 GC 把所有项目的版本历史清空。只清它下面的单个项目目录。
  for (const name of safeList(genRoot)) {
    const dir = path.join(genRoot, name);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      if (name === 'repos') {
        // 仓库根：逐个项目目录清（mtime 过期才清）
        for (const pid of safeList(dir)) {
          const pdir = path.join(dir, pid);
          try {
            if (!fs.statSync(pdir).isDirectory()) continue;
            if (!isExpired(pdir, now, ttlMs)) continue;
            const size = dirSize(pdir);
            fs.rmSync(pdir, { recursive: true, force: true });
            freedBytes += size;
            removedWorkdirs += 1;
          } catch { /* 忽略 */ }
        }
        continue;
      }
      if (!isExpired(dir, now, ttlMs)) continue;
      const size = dirSize(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      freedBytes += size;
      removedWorkdirs += 1;
    } catch { /* 忽略 */ }
  }

  if (removedDeliver || removedWorkdirs) {
    logger.info('gc 清理完成', {
      ttlHours: getConfig().ttlHours, removedDeliver, removedWorkdirs,
      freedMB: Math.round((freedBytes / 1048576) * 100) / 100,
    });
  }
  return { removedDeliver, removedWorkdirs, freedBytes };
}

/** 任务创建时间（毫秒）；用于「同一 workdir 归到最新版本」的比较 */
function taskTime(t) {
  const v = new Date(t.startedAt || t.createdAt || 0).getTime();
  return Number.isFinite(v) ? v : 0;
}

// 按 owner 的短缓存：/api/my/tasks 每次切项目/点版本都会重拉，而 dirSize 要递归遍历源码目录，
// 不缓存会让首页在高频交互下反复扫盘。10s 足够新（删除版本后最多 10s 反映），也足够省。
let taskUsageCache = new Map(); // ownerKey → { at, map }
const TASK_USAGE_CACHE_MS = 10 * 1000;
const TASK_USAGE_CACHE_MAX = 500; // 私有化部署量级下的保守上限，超出整体清空

/**
 * 单用户**按版本**占用（字节）：Map<taskId, bytes>。
 *
 * 口径与 /api/me/storage 完全一致（交付 zip + workdir 源码），分两项计：
 *   - 交付包 zip：`packagePath` 按 taskId 独立 → 直接计入该版本；
 *   - 源码目录 workdir：**按 projectId 命名且同项目多版本共享**（build 前会 rmSync 重建，
 *     内容 = 该项目最近一次构建的产物）。若逐 task 累加会把**同一个目录重复计多次**，
 *     使「已用空间」虚高 → 故按 workdir **路径去重**，只计一次，归到该目录下**最新的那个版本**
 *     （最贴近事实：目录内容就是最新版本构建出来的）。
 *
 * 用 `loadTasksByOwner`（SQL 侧过滤）避免全表扫描。
 * @param {{maxAgeMs?:number}} [opts] maxAgeMs = 0 可强制重算（测试用）
 * @returns {Map<string, number>} taskId → 字节数（无占用的版本也返回 0，便于前端直接取值）
 */
function taskUsageByOwner(userId, username, { maxAgeMs = TASK_USAGE_CACHE_MS } = {}) {
  const key = `${userId}|${username || ''}`;
  const now = Date.now();
  const hit = taskUsageCache.get(key);
  if (hit && now - hit.at < maxAgeMs) return hit.map;

  const sizes = new Map();
  let tasks;
  try { tasks = db.loadTasksByOwner(userId, username); } catch { return sizes; }
  const byWorkdir = new Map(); // workdir 路径 → { taskId, at }
  for (const t of tasks) {
    const id = String(t.taskId);
    let size = 0;
    if (t.packagePath) {
      try { size += fs.statSync(t.packagePath).size; } catch { /* 已被清理 */ }
    }
    sizes.set(id, size);
    const wd = t.c3Result && t.c3Result.workdir;
    if (!wd) continue;
    const at = taskTime(t);
    const cur = byWorkdir.get(wd);
    if (!cur || at > cur.at) byWorkdir.set(wd, { taskId: id, at });
  }
  for (const [wd, v] of byWorkdir) {
    sizes.set(v.taskId, (sizes.get(v.taskId) || 0) + dirSize(wd));
  }
  if (taskUsageCache.size >= TASK_USAGE_CACHE_MAX) taskUsageCache = new Map();
  taskUsageCache.set(key, { at: now, map: sizes });
  return sizes;
}

/**
 * 单用户产物占用（字节）= 交付 zip + workdir 源码（同 projectId 共享目录**只计一次**）。
 * 与「按版本」统计同源，保证头像菜单「空间使用」= 该项目各版本占用之和，两处数字自洽。
 */
function userUsageBytes(userId, username) {
  let total = 0;
  for (const n of taskUsageByOwner(userId, username).values()) total += n;
  return total;
}

/**
 * 配额检查（构建前调用）。
 * @returns {{ok:boolean, usedBytes:number, quotaBytes:number}}
 */
function checkQuota(userId, username) {
  const quotaBytes = getConfig().quotaMb * 1024 * 1024; // 运行时读取（中台改完立即生效）
  if (!quotaBytes) return { ok: true, usedBytes: 0, quotaBytes: 0 };
  const used = userUsageBytes(userId, username);
  return { ok: used < quotaBytes, usedBytes: used, quotaBytes };
}

// ---- 全量占用统计（中台「用户管理」列表用；带短缓存）----
let usageCache = { at: 0, byUserId: null, byUsername: null };
const USAGE_CACHE_MS = 30 * 1000;

/**
 * 一次性统计**所有用户**的产物占用。
 *
 * 相比逐个用户调用 `userUsageBytes()`：只遍历一次任务表与文件系统，且带 30 秒缓存 ——
 * 用户管理页每次打开都要展示全部用户的占用，逐个算会随用户数线性变慢。
 *
 * 归属键：任务有 `userId` → 记到 byUserId；存量任务只有 `sessionUsername` → 记到 byUsername。
 * 调用方两者都查一次即可（`byUserId.get(id) || byUsername.get(username) || 0`）。
 *
 * @param {{maxAgeMs?:number}} [opts] maxAgeMs = 0 可强制重算（测试用）
 * @returns {{byUserId: Map<string, number>, byUsername: Map<string, number>}}
 */
function usageByOwner({ maxAgeMs = USAGE_CACHE_MS } = {}) {
  const now = Date.now();
  if (usageCache.byUserId && now - usageCache.at < maxAgeMs) {
    return { byUserId: usageCache.byUserId, byUsername: usageCache.byUsername };
  }
  const byUserId = new Map();
  const byUsername = new Map();
  let tasks = [];
  try { tasks = db.loadTasks(); } catch { /* 读失败 → 返回空统计 */ }
  // workdir 按路径去重（同项目多版本共享同一目录）：只计一次，归到最新的版本 ——
  // 否则「用户管理」列表里每个用户的空间占用会随版本数翻倍虚高（与 userUsageBytes 同口径）。
  const byWorkdir = new Map(); // wd → { taskId, at }
  for (const t of tasks) {
    const wd = t.c3Result && t.c3Result.workdir;
    if (!wd) continue;
    const at = taskTime(t);
    const cur = byWorkdir.get(wd);
    if (!cur || at > cur.at) byWorkdir.set(wd, { taskId: String(t.taskId), at });
  }
  const workdirOf = new Map(); // taskId → wd（该 task 承担该 workdir 的容量）
  for (const [wd, v] of byWorkdir) workdirOf.set(v.taskId, wd);
  for (const t of tasks) {
    let size = 0;
    if (t.packagePath) {
      try { size += fs.statSync(t.packagePath).size; } catch { /* 已被清理 */ }
    }
    const wd = workdirOf.get(String(t.taskId));
    if (wd) size += dirSize(wd);
    if (!size) continue;
    if (t.userId) {
      const k = String(t.userId);
      byUserId.set(k, (byUserId.get(k) || 0) + size);
    } else if (t.sessionUsername) {
      const k = String(t.sessionUsername);
      byUsername.set(k, (byUsername.get(k) || 0) + size);
    }
  }
  usageCache = { at: now, byUserId, byUsername };
  return { byUserId, byUsername };
}

let timer = null;
/**
 * 启动定时清理（幂等）：启动时先跑一次，之后每 30 分钟一次。
 * @param {object} [opts] 透传给 runGc（通常传 { isActive }）
 */
function startGc(opts = {}) {
  if (timer) return timer;
  runGc(opts);
  timer = setInterval(() => runGc(opts), GC_INTERVAL_MS);
  if (timer.unref) timer.unref(); // 不阻止进程退出
  const c = getConfig();
  logger.info('gc 定时器已启动', { ttlHours: c.ttlHours, quotaMB: c.quotaMb, intervalMin: GC_INTERVAL_MS / 60000 });
  return timer;
}

module.exports = {
  runGc, startGc, userUsageBytes, taskUsageByOwner, checkQuota, usageByOwner, dirSize,
  getConfig, setConfig, DEFAULT_TTL_HOURS, DEFAULT_QUOTA_MB,
  DELIVER_ROOT, GEN_ROOT,
};
