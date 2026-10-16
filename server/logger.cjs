/**
 * pickai.work · 轻量结构化日志（零依赖）
 *
 * 为什么需要：全 server 原先只有十几处 `console.*`，线上排查只能靠翻文本；
 * 且没有 traceId ——「用户说报错了」到「找到那条日志」要靠人工对时间。
 * 本模块统一输出**单行 JSON**（便于 grep / jq / 后续接日志系统），
 * 并给每次请求一个 traceId，串起「5xx 响应 → 服务端日志」的全链路。
 *
 * 输出示例（默认 JSON 行，写 stdout/stderr）：
 *   {"ts":"2026-10-07T02:00:00.000Z","level":"error","msg":"请求处理异常","traceId":"a1b2c3d4e5f60718","err":"..."}
 *
 * 本地开发想看得顺眼：设 `JAI_LOG_PRETTY=1` → 输出人类可读单行。
 *
 * 边界：
 *   - 不引入第三方（winston / pino），保持「零依赖」定位；
 *   - **不做日志轮转** —— 由部署侧负责（systemd journal 或 logrotate），
 *     应用内轮转容易与运维策略打架；
 *   - `logger.*` 的第二个参数是字段对象，值为 Error 时自动取 stack。
 *
 * 注意：require 必须带 .cjs 后缀（项目硬规范）。
 */
const crypto = require('node:crypto');

const PRETTY = process.env.JAI_LOG_PRETTY === '1';

/** 生成一次请求的追踪 id（8 字节 hex）。 */
function traceId() {
  return crypto.randomBytes(8).toString('hex');
}

function emit(level, msg, fields) {
  const rec = { ts: new Date().toISOString(), level, msg: String(msg) };
  if (fields && typeof fields === 'object') {
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      rec[k] = v instanceof Error ? (v.stack || v.message) : v;
    }
  }
  const sink = level === 'error' ? process.stderr : process.stdout;
  if (PRETTY) {
    const { ts, level: lv, msg: m, ...rest } = rec;
    const extra = Object.keys(rest).length ? ' ' + JSON.stringify(rest) : '';
    sink.write(`[${ts}] ${lv.toUpperCase()} ${m}${extra}\n`);
    return;
  }
  sink.write(JSON.stringify(rec) + '\n');
}

module.exports = {
  traceId,
  info: (msg, fields) => emit('info', msg, fields),
  warn: (msg, fields) => emit('warn', msg, fields),
  error: (msg, fields) => emit('error', msg, fields),
};
