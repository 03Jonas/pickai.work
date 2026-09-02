/**
 * JAI-work · S1.1 前端 · Vite 开发服务器 API 中间件
 * 挂载点（vite.config.js configureServer）：
 *   POST /api/session        创建对话会话（向导 meta）→ 返回第一题
 *   POST /api/chat           提交答案 → 下一题 / 提示 / 收敛（done）
 *   POST /api/prd            对话收敛后调 C2 buildPrd → { prd, userFacingText }
 *   POST /api/prd/confirm    用户确认 → m7.confirm 双锁定 + 状态推进 BUILDING
 * 说明：C1 用规则版（c1-mock，无 LLM），C2 用真实引擎（engines/c2-prd）
 */

import { createRequire } from 'node:module';

const require2 = createRequire(import.meta.url);
const c2 = require2('../../engines/c2-prd');
const qb = require2('./question-bank.cjs');
const db = require2('./db.cjs');

const { createSession, handleAnswer, nextQuestion, undo } = require2('./c1-mock.cjs');
const build = require2('./build-orchestrator.cjs');

// B-101：sessions 落库。Map 为运行时缓存，miss 时从 db 惰性加载回填
const sessions = new Map(); // sessionId → session

/** 取会话：缓存 miss → db 加载回填（支持重启后旧会话继续） */
function getSessionSafe(sessionId) {
  if (sessions.has(sessionId)) return sessions.get(sessionId);
  const s = db.loadSession(sessionId);
  if (s) sessions.set(sessionId, s);
  return s || null;
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });

const sendJson = (res, obj, status = 200) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
};

export function jaiApiPlugin() {
  return {
    name: 'jai-work-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res, next) => {
        try {
          // 0) 向导元数据（应用类型 / 行业模板，前端单一数据源）
          if (req.url === '/meta') {
            return sendJson(res, { appTypes: qb.APP_TYPES, templates: qb.TEMPLATES });
          }

          // 0.5) 查 build 状态（GET，前端轮询用；stop/accept 为 POST 走下方分支）
          const buildGetMatch = /^\/build\/([^/]+)$/.exec(req.url);
          if (buildGetMatch && req.method === 'GET') {
            const task = build.getTask(buildGetMatch[1]);
            if (!task) return sendJson(res, { error: '任务不存在' }, 404);
            return sendJson(res, { ok: true, task });
          }

          if (req.method !== 'POST') return next();
          const body = await readBody(req);

          // 1) 创建会话
          if (req.url === '/session') {
            const session = createSession(body.meta || {});
            sessions.set(session.id, session);
            db.saveSession(session); // 创建即落库
            const first = nextQuestion(session, []);
            return sendJson(res, { sessionId: session.id, ...first });
          }

          // 2) 对话回答
          if (req.url === '/chat') {
            const session = getSessionSafe(body.sessionId);
            if (!session) return sendJson(res, { error: '会话不存在或已过期，请重新开始' }, 404);
            const result = handleAnswer(session, body.answer || {});
            db.saveSession(session); // handleAnswer 原地改 session，操作后写回
            return sendJson(res, result);
          }

          // 2.5) 回退上一步（A2）
          if (req.url === '/chat/undo') {
            const session = getSessionSafe(body.sessionId);
            if (!session) return sendJson(res, { error: '会话不存在' }, 404);
            const result = undo(session);
            db.saveSession(session); // undo 原地改 session
            return sendJson(res, result);
          }

          // 3) PRD 生成（C2 引擎；body.edits 可选：摘要页改名 → m7.applyEdits 应用）
          if (req.url === '/prd') {
            const session = getSessionSafe(body.sessionId);
            if (!session) return sendJson(res, { error: '会话不存在' }, 404);
            if (!session.answerJson) return sendJson(res, { error: '对话尚未收敛，不能生成需求书' }, 400);
            let result = c2.buildPrd(session.answerJson);
            if (result.ok && body.edits && typeof body.edits.name === 'string' && body.edits.name.trim()) {
              const edited = c2.m7.applyEdits(result.prd, { name: body.edits.name.trim() });
              if (edited.ok) {
                result.userFacingText = c2.m7.patchUserText(result.userFacingText, edited.prd);
                result.prd = edited.prd;
              }
            }
            session.prdResult = result;
            db.saveSession(session); // prdResult 落库
            return sendJson(res, result);
          }

          // 4) PRD 确认（双锁定 + 状态推进）
          if (req.url === '/prd/confirm') {
            const session = getSessionSafe(body.sessionId);
            if (!session) return sendJson(res, { error: '会话不存在' }, 404);
            if (!session.prdResult || !session.prdResult.ok) {
              return sendJson(res, { error: '需求书未生成或生成失败，请先返回确认' }, 400);
            }
            const locked = c2.m7.confirm({
              prd: session.prdResult.prd,
              answerJson: session.answerJson,
              currentStatus: c2.STATUS.PRD_READY,
            });
            // 锁定成功后写回带版本戳的 PRD → 重复确认幂等
            if (locked.ok && locked.lockedPrd) session.prdResult.prd = locked.lockedPrd;
            db.saveSession(session); // 锁定态落库
            return sendJson(res, locked);
          }

          // ---- S1.2 · 任务状态机（开发/测试/打包/验收） ----
          // 5) 启动 build：从已确认的 session 拿 prd + answerJson，调 C3 build
          if (req.url === '/build') {
            const r = await build.startBuild({
              sessionId: body.sessionId,
              getSession: (sid) => getSessionSafe(sid),
            });
            return sendJson(res, r, r.ok ? 200 : 400);
          }

          // 6) 停止 build（GET 版状态查询已在上方 0.5 处理）
          const buildStopMatch = /^\/build\/([^/]+)\/stop$/.exec(req.url);
          if (buildStopMatch) {
            const r = build.stopBuild(buildStopMatch[1]);
            return sendJson(res, r, r.ok ? 200 : 400);
          }

          // 8) 验收 build
          const buildAcceptMatch = /^\/build\/([^/]+)\/accept$/.exec(req.url);
          if (buildAcceptMatch) {
            const r = build.acceptBuild(buildAcceptMatch[1]);
            return sendJson(res, r, r.ok ? 200 : 400);
          }

          return next();
        } catch (err) {
          return sendJson(res, { error: `服务异常：${err.message}` }, 500);
        }
      });
    },
  };
}
