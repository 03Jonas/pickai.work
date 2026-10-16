/**
 * pickai.work V2.0 · 实例驱动选择器
 *
 * 两个驱动实现同一接口（available / create / start / stop / restart / status / remove / tailLog）：
 *   · container —— 每实例两个容器（node api + nginx web），**优先**
 *   · process   —— 本机多进程（独立端口 / 数据目录 / 库），Docker 不可用时回退
 *
 * 选择口径：
 *   JAI_INSTANCE_DRIVER=process    → 强制本机进程
 *   JAI_INSTANCE_DRIVER=container  → 强制容器（不可用则报错，不静默回退）
 *   未设置（auto）                 → **容器优先，不可用则回退进程**（并在结果里说明原因）
 *
 * 为什么允许回退：V2.0 的隔离硬约束是「独立端口 + 独立数据目录 + 独立库 + 独立进程」，
 * 容器只是打包方式；本机没有 Docker 时仍可完整跑通（2.5 在服务器上默认走容器）。
 */

const processDriver = require('./process.cjs');
const containerDriver = require('./container.cjs');

let cached = null;
let cachedReason = '';

async function pick() {
  if (cached) return cached;
  const want = String(process.env.JAI_INSTANCE_DRIVER || 'auto').toLowerCase();

  if (want === 'process') {
    cached = processDriver;
    cachedReason = '显式指定：本机多进程';
    return cached;
  }
  if (want === 'container') {
    const a = await containerDriver.available();
    if (!a.ok) throw new Error(`已指定 container 驱动但环境不可用：${a.reason}`);
    cached = containerDriver;
    cachedReason = `显式指定：Docker 容器（v${a.version}）`;
    return cached;
  }

  const a = await containerDriver.available();
  if (a.ok) {
    cached = containerDriver;
    cachedReason = `自动选择：Docker 容器（v${a.version}）`;
  } else {
    cached = processDriver;
    cachedReason = `自动选择：本机多进程（Docker 不可用 —— ${a.reason}）`;
  }
  return cached;
}

/** 当前已选驱动（pick 之前为 null） */
function current() {
  return cached;
}

function reason() {
  return cachedReason;
}

/** 清空缓存（排障 / 环境变化时用） */
function reset() {
  cached = null;
  cachedReason = '';
}

module.exports = { pick, current, reason, reset, processDriver, containerDriver };
