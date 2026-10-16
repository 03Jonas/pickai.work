/**
 * pickai.work V2.0 · 终端管理平台 · HTTP 基础件（零依赖，自包含）
 *
 * 与 v1.0 `server/http-kit.cjs` 同构（同一套安全约定），但**独立实现**——
 * 终端平台 2.5 要独立部署，不能 require v1.0 目录里的模块。
 *
 * 三件事：
 *   1) sendJson      —— 统一 JSON 响应
 *   2) readBody      —— 读请求体，**带大小上限**（防恶意超大 body 打满内存）
 *   3) errorResponse —— 统一错误响应，**5xx 不回显内部细节**（只给 traceId）
 *
 * 注意：require 必须带 .cjs 后缀（项目硬规范）；改本文件后需重启终端后端。
 */

const logger = require('./logger.cjs');

// 终端平台的请求体都很小（表单 / 配置），给 1MB 足够；品牌图上传走 2MB 上限单独放宽
const DEFAULT_MAX_BYTES = 1 * 1024 * 1024;

/** 统一 JSON 响应 */
function sendJson(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

/**
 * 读取并解析 JSON 请求体（带大小上限）。
 * 超限 → reject(err.status = 413)；非法 JSON → reject(err.status = 400)。
 */
function readBody(req, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let aborted = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBytes) {
        aborted = true;
        const err = new Error(`请求体过大（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`);
        err.status = 413;
        reject(err);
        // 丢弃剩余数据但让请求正常走到 end——否则客户端只看得到「连接被重置」
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('请求体不是合法 JSON');
        err.status = 400;
        reject(err);
      }
    });

    req.on('error', (e) => { if (!aborted) reject(e); });
  });
}

/**
 * 读取**原始**请求体字符串（不解析）。
 * 用途：实例 Agent 的 HMAC 签名对象是「原始字节」——先解析成对象再 `JSON.stringify`
 * 会因键序 / 空白差异导致签名对不上（双向实现必须逐字节一致）。
 */
function readRaw(req, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let aborted = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBytes) {
        aborted = true;
        const err = new Error(`请求体过大（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`);
        err.status = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!aborted) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (!aborted) reject(e); });
  });
}

/** 原始字符串 → 对象（空 = {}；非法 JSON → 抛 400） */
function parseJson(raw) {
  const s = String(raw || '').trim();
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    const err = new Error('请求体不是合法 JSON');
    err.status = 400;
    throw err;
  }
}

/**
 * 统一错误响应：4xx 回显业务原因；5xx 只回通用文案 + traceId（内部细节进日志）。
 */
function errorResponse(res, err, traceId) {
  const status = Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600
    ? err.status
    : 500;
  if (status >= 500) {
    logger.error('请求处理异常', { traceId, err: err && (err.stack || err.message) });
    return sendJson(res, { error: '服务异常，请稍后重试', traceId: traceId || undefined }, 500);
  }
  return sendJson(res, { error: (err && err.message) || '请求处理失败' }, status);
}

module.exports = { sendJson, readBody, readRaw, parseJson, errorResponse, DEFAULT_MAX_BYTES };
