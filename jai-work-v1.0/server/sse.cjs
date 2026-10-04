/**
 * JAI-work · SSE 推送（Server-Sent Events，零依赖）
 *
 * 为什么用它：工单「新消息/新工单/状态变化」需要推送。SSE 用 Node 原生 http 即可实现
 * （客户端 EventSource 自带断线重连），不需要 WebSocket 库，符合本项目零依赖原则。
 *
 * 模型：单进程内存订阅表 `Map<userId, Set<res>>`。本项目是单实例部署（30 人级），
 * 无需 Redis 之类的跨进程广播；将来要多实例再说。
 *
 * 用法（服务端）：
 *   sse.handle(req, res, user)            建立连接（握手 + 订阅 + 心跳）
 *   sse.toUsers([uid1, uid2], data)       定向推送
 *   sse.toAdmins(data)                    推给全部管理员
 *   sse.toAll(data)                       推给全部在线
 *   ⚠️ 业务层只管调上面三个推送函数，传输细节（心跳/清理）在本模块内。
 *
 * 前端约定：统一用默认 message 事件，`data` 为 JSON：{ type, action, ... }，
 * 前端按 `type` 分派（如 'ticket' → 刷新工单列表）。
 */

const clients = new Map(); // userId(string) -> Set<res>
let seq = 0;

/** 是否启用（JAI_SSE=0 可整体关闭；关了前端 EventSource 会失败并自动回落到轮询兜底） */
function enabled() {
  return String(process.env.JAI_SSE || '1') !== '0';
}

/** 建立 SSE 连接：写响应头 → 订阅 → 心跳 → 断开清理。调用方需已完成鉴权。 */
function handle(req, res, user) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // nginx 不做缓冲（否则事件被攒着不发）
  });
  res.write('retry: 3000\n\n'); // 断线后 3 秒重连（EventSource 约定）
  res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);

  const uid = String(user.id);
  if (!clients.has(uid)) clients.set(uid, new Set());
  clients.get(uid).add(res);

  const cleanup = () => {
    const set = clients.get(uid);
    if (!set) return;
    set.delete(res);
    if (!set.size) clients.delete(uid);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
}

/** 底层写：失败不抛（连接已断的交给 close 清理） */
function send(res, data) {
  try {
    res.write(`id: ${++seq}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch { /* 忽略：断开连接由 close 事件清理 */ }
}

/** 定向推送（userId 数组） */
function toUsers(userIds, data) {
  if (!enabled() || !clients.size) return 0;
  let n = 0;
  for (const uid of userIds || []) {
    const set = clients.get(String(uid));
    if (!set) continue;
    for (const res of set) { send(res, data); n += 1; }
  }
  return n;
}

/** 推给全部在线连接 */
function toAll(data) {
  if (!enabled() || !clients.size) return 0;
  let n = 0;
  for (const set of clients.values()) for (const res of set) { send(res, data); n += 1; }
  return n;
}

/** 推给全部管理员（工单新提交等场景）；db 延迟 require 避免与 db.cjs 的初始化顺序耦合 */
function toAdmins(data) {
  if (!enabled() || !clients.size) return 0;
  const db = require('./db.cjs');
  const ids = db.listUsers().filter((u) => u.role === 'admin').map((u) => u.id);
  return toUsers(ids, data);
}

/** 在线连接数（健康检查/调试用） */
function clientCount() {
  let n = 0;
  for (const set of clients.values()) n += set.size;
  return n;
}

// 心跳：25 秒一注释行，防中间代理按空闲超时掐断连接
setInterval(() => {
  for (const set of clients.values()) {
    for (const res of set) {
      try { res.write(': ping\n\n'); } catch { /* 由 close 清理 */ }
    }
  }
}, 25000).unref();

module.exports = { handle, toUsers, toAdmins, toAll, clientCount, enabled };
