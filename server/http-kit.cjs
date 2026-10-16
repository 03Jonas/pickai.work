/**
 * pickai.work · 共享后端 · HTTP 基础件（零依赖）
 *
 * 收编原先散在 index.cjs 里的三件事：
 *   1) sendJson      —— 统一 JSON 响应
 *   2) readBody      —— 解析请求体，**带大小上限**
 *                        （原先无上限：恶意超大 body 可打满内存 —— 安全审计高危项之一）
 *   3) errorResponse —— 统一错误响应，**5xx 不回显内部错误细节**
 *                        （原先 `服务异常：${err.message}` 会把内部报错/路径/实现细节回给客户端 —— 安全审计高危项之一）
 *
 * 注意：require 必须带 .cjs 后缀（项目硬规范）；改本文件后需重启 3101 才生效。
 */

const logger = require('./logger.cjs'); // 结构化日志（5xx 落日志并回传 traceId）

// 请求体上限：头像 / 界面背景走 base64（≤2MB 图 → 约 2.7MB base64），留足余量
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/** 统一 JSON 响应 */
function sendJson(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

/**
 * 读取并解析 JSON 请求体（带大小上限）。
 * 超限 → reject(err.status = 413) 并主动断开连接；
 * 非法 JSON → reject(err.status = 400)。
 * @param {import('node:http').IncomingMessage} req
 * @param {object} [opts] { maxBytes } 默认 8MB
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
        // 丢弃剩余数据（不再累积到内存），让请求正常走到 end，413 响应才发得出去。
        // 若这里直接 req.destroy()，客户端只会看到「连接被重置」，拿不到错误原因。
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
 * 统一错误响应。
 * 4xx：回显 err.message（业务错误对用户有价值）；
 * 5xx：只回通用文案 + traceId，内部细节（堆栈 / SQL / 路径）只进结构化日志。
 *   用户报错时报出 traceId，即可在日志里精确定位（安全 H-9 + 排查效率）。
 * @param {string} [traceId] 请求级追踪 id（由 index.cjs 生成并透传）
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

module.exports = { sendJson, readBody, errorResponse, DEFAULT_MAX_BYTES };
