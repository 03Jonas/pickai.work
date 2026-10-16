/**
 * pickai.work V2.0 · 终端管理平台 · 结构化日志（精简版）
 *
 * 与 v1.0 `server/logger.cjs` 同构，但**自包含**（终端平台要能独立部署，不依赖 v1.0 目录）。
 * 终端平台日志量小（只有自己的操作与心跳），不需要 v1.0 那套 traceId 全链路。
 *
 * 注意：改本文件后需重启终端后端才生效。
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MIN = LEVELS[String(process.env.JAI_LOG_LEVEL || 'info').toLowerCase()] || LEVELS.info;

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function write(level, msg, meta) {
  if (LEVELS[level] < MIN) return;
  const line = `[${stamp()}] [${level.toUpperCase()}] ${msg}`;
  const out = meta === undefined ? line : `${line} ${safeJson(meta)}`;
  if (level === 'error') console.error(out);
  else console.log(out);
}

function safeJson(meta) {
  try {
    return JSON.stringify(meta);
  } catch {
    return String(meta);
  }
}

module.exports = {
  debug: (m, x) => write('debug', m, x),
  info: (m, x) => write('info', m, x),
  warn: (m, x) => write('warn', m, x),
  error: (m, x) => write('error', m, x),
};
