/**
 * pickai.work · 向导「上传文档」入口 · 文档解析（**worker 隔离执行**）
 *
 * 支持：md/markdown/txt 直读；docx（mammoth）；pdf（pdf-parse v2）；xlsx/xls（SheetJS）
 * 输出统一：{ ok, text, chars, truncated, info } / { ok:false, error }
 *
 * ⚠️ 为什么要 worker 隔离（安全审计 2026-10-14 · M-1）：
 *   解析库存在已公开的 **DoS** 漏洞（如 `sprintf-js` 无界精度说明符，经 mammoth 解析 .docx 可达）。
 *   这类 DoS 表现为**同步死循环 / 超大分配**，会**阻塞事件循环** —— 若在主线程解析，
 *   一次恶意上传即可让整个 3101 卡死（服务不可用），且 `Promise.race` 的定时器**根本来不及触发**。
 *   因此把解析放进 worker 线程，超时用 `worker.terminate()` **强杀**（terminate 可中断 worker 内的
 *   同步执行）。主进程由此始终可响应。
 *
 * 边界：worker 创建失败（极少数受限环境）→ 退回主线程直接解析（保留大小/格式校验，但失去硬隔离）。
 */
'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const core = require('./doc-parse-core.cjs');

/** 解析超时（毫秒）：正常文档远低于此；超时即视为异常文件并强杀 */
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * 在 worker 线程里解析；创建失败返回 null（由调用方降级）。
 * @returns {Promise<object|null>}
 */
function parseDocInWorker(fileName, buf, { maxChars, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(path.join(__dirname, 'doc-parse-worker.cjs'), {
        workerData: { fileName, buf, maxChars },
      });
    } catch {
      return resolve(null); // 环境不支持 worker → 降级
    }
    let settled = false;
    // 正常完成/报错：**不主动 terminate** —— worker 已 postMessage 后 close 端口，会自行退出；
    // 主动 terminate 反而可能与其自然退出形成竞态（在 node:test 等环境表现为进程原生崩溃）。
    // 只有「超时」这一条路径才强杀（terminate 可中断 worker 内的同步死循环）。
    const finish = (v, { kill = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (kill) worker.terminate().catch(() => { /* 已退出 */ });
      resolve(v);
    };
    const timer = setTimeout(() => finish({
      ok: false,
      error: `解析超时（超过 ${Math.round(timeoutMs / 1000)} 秒），文件可能异常，请更换或拆分后重试`,
    }, { kill: true }), timeoutMs);
    worker.on('message', (m) => finish(m && m.ok ? m.result : { ok: false, error: (m && m.error) || '解析失败' }));
    worker.on('error', (e) => finish({ ok: false, error: `解析失败：${(e && e.message) || e}` }));
    worker.on('exit', (code) => { if (code !== 0) finish({ ok: false, error: `解析进程异常退出（code=${code}）` }); });
    return undefined;
  });
}

/**
 * @param {string} fileName
 * @param {Buffer} buf
 * @param {{maxChars?:number, timeoutMs?:number}} [opts]
 */
async function parseDoc(fileName, buf, opts = {}) {
  // 轻量前置校验放主线程：格式/大小不对就不必白起一个 worker
  if (!fileName || !Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, error: '缺少文件或文件为空' };
  }
  if (buf.length > core.MAX_BYTES) {
    return { ok: false, error: '文件超过 10MB 上限，请拆分后上传' };
  }
  const r = await parseDocInWorker(fileName, buf, opts);
  if (r) return r;
  return core.parseDoc(fileName, buf, opts); // 降级：worker 不可用
}

module.exports = { parseDoc, MAX_CHARS: core.MAX_CHARS, MAX_BYTES: core.MAX_BYTES };
