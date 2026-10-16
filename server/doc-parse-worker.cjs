/**
 * pickai.work · 文档解析 · worker 线程入口
 *
 * 由 `doc-parse.cjs` 通过 `new Worker(...)` 启动，在**独立线程**里跑 `doc-parse-core.cjs`。
 * 解析结果经 postMessage 回传，随后**主动 close 端口**让本线程自然退出
 * （避免残留线程在进程结束时引发原生析构竞态；超时则由主线程 terminate 强杀）。
 *
 * ⚠️ 本文件不直接对外，改动需与 `doc-parse.cjs` 的消息协议保持一致。
 */
'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const core = require('./doc-parse-core.cjs');

const { fileName, buf, maxChars } = workerData || {};

function reply(msg) {
  try { parentPort.postMessage(msg); } catch { /* 端口已关，忽略 */ }
  try { parentPort.close(); } catch { /* 同上 */ }
}

core.parseDoc(fileName, Buffer.from(buf || new Uint8Array()), { maxChars })
  .then((result) => reply({ ok: true, result }))
  .catch((e) => reply({ ok: false, error: String((e && e.message) || e) }));
