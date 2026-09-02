/**
 * JAI-work · S1.1 前端 · API 层（对齐 server/index.js 接口契约）
 */
const BASE = '/api';

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败（${res.status}）`);
  }
  return data;
}

export const api = {
  // GET /api/meta：应用类型 + 行业模板
  async meta() {
    const res = await fetch(`${BASE}/meta`);
    return res.json();
  },
  // POST /api/session：创建对话会话
  createSession(meta) {
    return post('/session', { meta });
  },
  // POST /api/chat：提交答案（{ questionId, value, raw }）
  sendAnswer(sessionId, answer) {
    return post('/chat', { sessionId, answer });
  },
  // POST /api/chat/undo：回退上一步
  undo(sessionId) {
    return post('/chat/undo', { sessionId });
  },
  // POST /api/prd：生成需求书（edits 可选：{ name }）
  generatePrd(sessionId, edits) {
    return post('/prd', { sessionId, edits: edits || {} });
  },
  // POST /api/prd/confirm：确认锁定（关键点①）
  confirmPrd(sessionId) {
    return post('/prd/confirm', { sessionId });
  },
  // ---- S1.2 · build 任务状态机 ----
  // GET /api/build/:id：查任务状态（轮询，不抛错）
  async getBuild(taskId) {
    const res = await fetch(`${BASE}/build/${taskId}`);
    return res.json();
  },
  // POST /api/build：启动开发任务（需已确认的 session）
  startBuild(sessionId) {
    return post('/build', { sessionId });
  },
  // POST /api/build/:id/stop：停止任务
  stopBuild(taskId) {
    return post(`/build/${taskId}/stop`, {});
  },
  // POST /api/build/:id/accept：验收交付
  acceptBuild(taskId) {
    return post(`/build/${taskId}/accept`, {});
  },
};
