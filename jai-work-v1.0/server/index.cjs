/**
 * JAI-work · 共享服务（独立进程）· HTTP API 入口
 * 职责：独立于任何前端（用户端 app / 中台 console 共用），监听 3101
 * 路由（对齐原 vite 中间件契约，前端零改动）：
 *   GET  /api/meta                应用类型 + 行业模板
 *   POST /api/session             创建对话会话 → 返回第一题
 *   POST /api/chat                提交答案 → 下一题 / 收敛
 *   POST /api/chat/undo           回退上一步
 *   POST /api/prd                 C2 生成 PRD（可带 edits 改名）
 *   POST /api/prd/confirm         用户确认 → 双锁定
 *   POST /api/build               启动 build（C3-C6 管线）
 *   GET  /api/build/:id           查任务状态
 *   POST /api/build/:id/stop      停止
 *   POST /api/build/:id/accept    验收
 * 运行：node server/index.cjs（或 npm start）
 */

const http = require('node:http');

const c2 = require('../engines/c2-prd');
const qb = require('./question-bank.cjs');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const admin = require('./admin-api.cjs');
const { createSession, handleAnswer, nextQuestion, undo } = require('./c1-mock.cjs');
const build = require('./build-orchestrator.cjs');

const PORT = process.env.JAI_SERVER_PORT || 3101;

// 首次启动建种子管理员
auth.ensureAdminSeed();

// B-101：sessions 落库。Map 为运行时缓存，miss 时从 db 惰性加载回填
const sessions = new Map();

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

// CORS：允许前端 dev server（5175 app / 5180 console）跨端口访问
const CORS_ORIGINS = new Set(['http://localhost:5175', 'http://localhost:5180', 'http://127.0.0.1:5175', 'http://127.0.0.1:5180']);
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);
  // 预检
  if (req.method === 'OPTIONS') return res.end();

  const url = req.url || '/';
  // 健康检查
  if (url === '/health' && req.method === 'GET') {
    return sendJson(res, { ok: true, service: 'jai-work-server', time: new Date().toISOString() });
  }

  const pathname = url.split('?')[0];
  const apiPrefix = '/api';

  try {
    // 非 /api 一律 404（静态文件由各前端 dev server / 部署服务器负责）
    if (!pathname.startsWith(apiPrefix)) {
      return sendJson(res, { error: `未知路径 ${pathname}` }, 404);
    }
    const p = pathname.slice(apiPrefix.length) || '/';

    // GET /api/meta
    if (p === '/meta' && req.method === 'GET') {
      return sendJson(res, { appTypes: qb.APP_TYPES, templates: qb.TEMPLATES });
    }

    // GET /api/auth/me（token 校验，返回当前用户）
    if (p === '/auth/me' && req.method === 'GET') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      return sendJson(res, { ok: true, user: db.publicUser(a.user) });
    }

    // ---- 中台管理 API（admin token）----
    // GET /api/admin/tasks 任务总览
    if (p === '/admin/tasks' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, tasks: admin.listTasks() });
    }
    // GET /api/admin/tasks/:id 详情
    const adminTaskGet = /^\/admin\/tasks\/([^/]+)$/.exec(p);
    if (adminTaskGet && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const detail = admin.taskDetail(adminTaskGet[1]);
      if (!detail) return sendJson(res, { error: '任务不存在' }, 404);
      return sendJson(res, { ok: true, task: detail });
    }
    // GET /api/admin/users 用户列表
    if (p === '/admin/users' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, users: db.listUsers().map(db.publicUser) });
    }
    // GET /api/admin/templates 模板库
    if (p === '/admin/templates' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, templates: admin.listTemplates() });
    }

    // GET /api/my/tasks（登录用户自己的任务：session.meta.username 匹配）
    if (p === '/my/tasks' && req.method === 'GET') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const mine = db.loadTasks()
        .filter((t) => t.sessionId && db.loadSession(t.sessionId)?.meta?.username === a.user.username)
        .map((t) => ({
          taskId: t.taskId,
          projectName: t.projectName || '未命名',
          status: t.status,
          createdAt: t.startedAt || t.createdAt || null,
          previewUrl: t.previewUrl || null,
          packagePath: t.packagePath || null,
          error: t.error || null,
        }))
        .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt) || ''));
      return sendJson(res, { ok: true, tasks: mine });
    }

    // GET /api/build/:id（前端轮询）
    const buildGetMatch = /^\/build\/([^/]+)$/.exec(p);
    if (buildGetMatch && req.method === 'GET') {
      const task = build.getTask(buildGetMatch[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      return sendJson(res, { ok: true, task });
    }

    // GET /api/build/session/:sessionId（按会话查任务）
    const taskBySess = /^\/build\/session\/([^/]+)$/.exec(p);
    if (taskBySess && req.method === 'GET') {
      const task = build.getTaskBySession(taskBySess[1]);
      if (!task) return sendJson(res, { error: '任务不存在' }, 404);
      return sendJson(res, { ok: true, task });
    }

    if (req.method !== 'POST') return sendJson(res, { error: `不支持的请求方法 ${req.method}` }, 405);
    const body = await readBody(req);

    // POST /api/auth/login（用户名密码 → token）
    if (p === '/auth/login') {
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const user = db.findUserByUsername(username);
      if (!user || !auth.verifyPassword(password, user.password_hash)) {
        return sendJson(res, { error: '用户名或密码不正确' }, 401);
      }
      if (user.status !== 'active') return sendJson(res, { error: '账号已停用，请联系管理员' }, 403);
      const token = auth.createToken(user);
      return sendJson(res, { ok: true, token, user: db.publicUser(user) });
    }

    // POST /api/admin/users 代开账号（仅 admin）
    if (p === '/admin/users') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const nickname = String(body.nickname || username);
      if (!username || password.length < 6) {
        return sendJson(res, { error: '用户名必填，密码至少 6 位' }, 400);
      }
      if (db.findUserByUsername(username)) return sendJson(res, { error: '用户名已存在' }, 409);
      const user = {
        id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        username,
        password_hash: auth.hashPassword(password),
        nickname,
        role: body.role === 'admin' ? 'admin' : 'user',
        status: 'active',
        created_at: new Date().toISOString(),
      };
      db.saveUser(user);
      return sendJson(res, { ok: true, user: db.publicUser(user) });
    }
    // POST /api/admin/users/:id/toggle 启停（仅 admin）
    const userToggle = /^\/admin\/users\/([^/]+)\/toggle$/.exec(p);
    if (userToggle) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const target = db.findUserById(userToggle[1]);
      if (!target) return sendJson(res, { error: '用户不存在' }, 404);
      if (target.username === 'admin' && a.user.username === 'admin') {
        return sendJson(res, { error: '不能停用主管理员账号' }, 400);
      }
      const next = body.status === 'disabled' ? 'disabled' : 'active';
      db.saveUser({ ...target, status: next });
      return sendJson(res, { ok: true, user: db.publicUser({ ...target, status: next }) });
    }
    // POST /api/admin/tasks/:id/retry 失败重试（仅 admin）
    const taskRetry = /^\/admin\/tasks\/([^/]+)\/retry$/.exec(p);
    if (taskRetry) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = await admin.retryTask(taskRetry[1]);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/session
    if (p === '/session') {
      const session = createSession(body.meta || {});
      sessions.set(session.id, session);
      db.saveSession(session);
      const first = nextQuestion(session, []);
      return sendJson(res, { sessionId: session.id, ...first });
    }

    // POST /api/chat
    if (p === '/chat') {
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在或已过期，请重新开始' }, 404);
      const result = handleAnswer(session, body.answer || {});
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/chat/undo
    if (p === '/chat/undo') {
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在' }, 404);
      const result = undo(session);
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/prd
    if (p === '/prd') {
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
      db.saveSession(session);
      return sendJson(res, result);
    }

    // POST /api/prd/confirm
    if (p === '/prd/confirm') {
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
      if (locked.ok && locked.lockedPrd) session.prdResult.prd = locked.lockedPrd;
      db.saveSession(session);
      return sendJson(res, locked);
    }

    // POST /api/build
    if (p === '/build') {
      const r = await build.startBuild({
        sessionId: body.sessionId,
        getSession: (sid) => getSessionSafe(sid),
      });
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/build/:id/stop
    const buildStopMatch = /^\/build\/([^/]+)\/stop$/.exec(p);
    if (buildStopMatch) {
      const r = build.stopBuild(buildStopMatch[1]);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/build/:id/accept
    const buildAcceptMatch = /^\/build\/([^/]+)\/accept$/.exec(p);
    if (buildAcceptMatch) {
      const r = build.acceptBuild(buildAcceptMatch[1]);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    return sendJson(res, { error: `未知接口 ${p}` }, 404);
  } catch (err) {
    return sendJson(res, { error: `服务异常：${err.message}` }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`jai-work server 已启动: http://localhost:${PORT} (${new Date().toISOString()})`);
});

// 优雅退出：停掉所有孤儿沙箱
process.on('SIGINT', () => {
  console.log('\n收到退出信号，停止沙箱...');
  for (const t of build.tasks.values()) {
    if (t.c3Result?.pidHandle) build.stopBuild(t.taskId);
  }
  process.exit(0);
});

module.exports = { server, sessions, getSessionSafe };
