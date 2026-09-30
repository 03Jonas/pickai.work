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
const fs = require('node:fs');
const path = require('node:path');

const c2 = require('../engines/c2-prd');
const qb = require('./question-bank.cjs');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const admin = require('./admin-api.cjs');
const adminB = require('./admin-b.cjs');
const { createSession, handleAnswer, nextStep, undo } = require('./c1-mock.cjs');
const llm = require('./llm.cjs');
const docParse = require('./doc-parse.cjs');
const build = require('./build-orchestrator.cjs');
const byok = require('./byok.cjs');
const emailCode = require('./email-code.cjs');
const captcha = require('./captcha.cjs');
const contentGuard = require('./content-guard.cjs'); // 统一敏感词库：中台改词后清缓存即时生效
const rl = require('./rate-limit.cjs'); // 生产加固：登录/注册/发码/绑定Key/构建 防爆破与刷量

const PORT = process.env.JAI_SERVER_PORT || 3101;

// 首次启动建种子管理员 + 内置敏感词基础词库
auth.ensureAdminSeed();
adminB.seedDefaultWordsIfEmpty();

// B-101：sessions 落库。Map 为运行时缓存，miss 时从 db 惰性加载回填
const sessions = new Map();

// F 主线：按会话归属用户解析 LLM caller
// D5 定盘：用户端仅用该用户自己的 BYOK，无 Key → null 走规则版（不消耗平台兜底 Key）
// nodeKey：工作流节点级注入（'chat' 对话人设 / 'prd' 需求书润色）——提示词覆盖 + skill 挂载
function callerFor(meta, nodeKey) {
  try {
    const u = meta && meta.username ? db.findUserByUsername(meta.username) : null;
    const caller = llm.makeCaller(u ? u.id : null, { byokOnly: true });
    if (!caller || !nodeKey) return caller;
    const wf = build.getWorkflowConfig(meta?.type || 'site');
    const x = build.llmNodeExtras(nodeKey, wf);
    if (!x.override && !x.skillText) return caller;
    const wrapped = (prompt, opts = {}) => caller(prompt, {
      ...opts,
      ...(x.override ? { systemPrompt: x.override } : {}),
      ...(x.skillText ? { systemAppend: x.skillText } : {}),
    });
    wrapped.config = caller.config;
    return wrapped;
  } catch {
    return null;
  }
}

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

// CORS：默认允许前端 dev server（5175 app / 5180 console）跨端口访问；
// 部署到服务器时用 JAI_CORS_ORIGINS 追加（逗号分隔，如 https://erp.example.com,https://center.example.com）
const CORS_ORIGINS = new Set([
  'http://localhost:5175', 'http://localhost:5180', 'http://127.0.0.1:5175', 'http://127.0.0.1:5180',
  ...(process.env.JAI_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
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
      // 应用类型卡片文案：内置 + 中台工作流模块的覆盖值（中台改文案 → 用户端卡片实时更新）
      return sendJson(res, { appTypes: admin.appTypesWithOverrides(), templates: qb.TEMPLATES });
    }

    // GET /api/auth/me（token 校验，返回当前用户）
    if (p === '/auth/me' && req.method === 'GET') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      return sendJson(res, { ok: true, user: db.publicUser(a.user) });
    }

    // POST /api/me/avatar 更换头像（登录；body: { dataUrl } base64 图片 ≤2MB → 落 uploads + users.avatar）
    // 注意：此处在全局 readBody 之前，需自行读取 body
    if (p === '/me/avatar' && req.method === 'POST') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const meBody = await readBody(req);
      const up = admin.uploadBrandImage(meBody.dataUrl, 'avatar');
      if (!up.ok) return sendJson(res, { error: up.error }, up.status || 400);
      db.saveUser({ ...a.user, avatar: up.url });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
    }

    // POST /api/me/nickname 修改昵称（登录；body: { nickname } ≤20 字，空则恢复默认空）
    if (p === '/me/nickname' && req.method === 'POST') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const meBody = await readBody(req);
      const nickname = String(meBody.nickname || '').trim().slice(0, 20);
      db.saveUser({ ...a.user, nickname: nickname || null });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
    }

    // POST /api/me/background 自定义界面背景（登录；body: { dataUrl?, opacity?, none? }）
    //   none=true：明确不使用背景图（存哨兵 'none'，优先级高于平台默认）
    //   dataUrl 字段存在：有值=上传新图，空串/null=清除背景（回平台默认）；字段不存在=背景不动
    //   opacity 字段存在：0-100 数字/字符串（钳位存储），null=清除个人透明度；字段不存在=不动
    if (p === '/me/background' && req.method === 'POST') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const meBody = await readBody(req);
      let url = a.user.background || null;
      if (meBody.none === true) {
        url = 'none';
      } else if (Object.prototype.hasOwnProperty.call(meBody, 'dataUrl')) {
        url = null;
        if (meBody.dataUrl && meBody.dataUrl !== 'none') {
          const up = admin.uploadBrandImage(meBody.dataUrl, 'userbg');
          if (!up.ok) return sendJson(res, { error: up.error }, up.status || 400);
          url = up.url;
        }
      }
      let op = a.user.bg_opacity || null;
      if (Object.prototype.hasOwnProperty.call(meBody, 'opacity')) {
        if (meBody.opacity == null || meBody.opacity === '') {
          op = null;
        } else {
          const n = Math.round(Number(meBody.opacity));
          if (!Number.isFinite(n)) return sendJson(res, { error: '透明度格式不正确（0-100）' }, 400);
          op = String(Math.min(100, Math.max(0, n)));
        }
      }
      db.saveUser({ ...a.user, background: url, bg_opacity: op });
      return sendJson(res, { ok: true, user: db.publicUser(db.findUserById(a.user.id)) });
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
      // 用户列表只显示用户端用户（role=admin 是中台账号，归账号管理页管）
      return sendJson(res, { ok: true, users: db.listUsers().filter((u) => u.role !== 'admin').map(db.publicUser) });
    }
    // GET /api/admin/templates 模板库
    if (p === '/admin/templates' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, templates: admin.listTemplates() });
    }

    // ---- 中台 B 系列（B1 邀请码 / B2 统计 / B3 模型 / B5 监控 / B12 敏感词）----
    // GET /api/admin/invites 邀请码列表
    if (p === '/admin/invites' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, invites: adminB.listInvites() });
    }
    // GET /api/admin/stats 用量统计
    if (p === '/admin/stats' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, stats: adminB.getStats() });
    }
    // GET /api/admin/models 模型列表
    if (p === '/admin/models' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, models: db.listModels().map(adminB.modelPublic) });
    }
    // GET /api/admin/monitor 任务监控（运行中任务 + 最近失败）
    if (p === '/admin/monitor' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, monitor: adminB.getMonitor() });
    }
    // GET /api/admin/words 敏感词列表
    if (p === '/admin/words' && req.method === 'GET') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, words: db.listWords() });
    }

    // ---- 账号管理（中台登录账号，menu=accounts）----
    // GET /api/admin/console-accounts 中台账号列表
    if (p === '/admin/console-accounts' && req.method === 'GET') {
      const a = admin.requireMenu(req, 'accounts');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, { ok: true, accounts: admin.listConsoleAccounts(), menus: admin.CONSOLE_MENUS });
    }

    // ---- 品牌管理（menu=brand；读取公开，保存/上传需权限）----
    // GET /api/brand 品牌配置（公开：两端前端未登录也要读登录页背景/标题）
    if (p === '/brand' && req.method === 'GET') {
      return sendJson(res, admin.getBrand());
    }
    // GET /api/uploads/:file 品牌图片等上传文件（公开静态）
    const uploadGet = /^\/uploads\/([a-z0-9_.-]+)$/i.exec(p);
    if (uploadGet && req.method === 'GET') {
      const fp = admin.readUpload(uploadGet[1]);
      if (!fp) return sendJson(res, { error: '文件不存在' }, 404);
      const ext = path.extname(fp).toLowerCase();
      const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.end(fs.readFileSync(fp));
      return;
    }

    // GET /api/menus 菜单配置（登录即可读：前端据此构建侧栏菜单的名称与顺序）
    if (p === '/menus' && req.method === 'GET') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      return sendJson(res, admin.getMenuConfig());
    }

    // GET /api/my/tasks（登录用户自己的任务：session.meta.username 匹配）
    if (p === '/my/tasks' && req.method === 'GET') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const mine = db.loadTasks()
        .map((t) => ({ t, s: t.sessionId ? db.loadSession(t.sessionId) : null }))
        .filter(({ s }) => s?.meta?.username === a.user.username)
        .map(({ t, s }) => ({
          taskId: t.taskId,
          projectName: t.projectName || '未命名',
          description: s.meta.description || '',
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

    // GET /api/auth/captcha（登录图形验证码：返回 id + 内联 SVG，5 分钟有效、一次性）
    // JAI_CAPTCHA_DEV=1 时附带 devText（QA/体验用；生产环境不要设置）
    if (p === '/auth/captcha' && req.method === 'GET') {
      const c = captcha.generate();
      const payload = { ok: true, id: c.id, svg: c.svg };
      if (process.env.JAI_CAPTCHA_DEV === '1') payload.devText = c.text;
      return sendJson(res, payload);
    }

    // GET /api/admin/modes 工作模式列表（5 模式：文案 + 生效配置 + 更新时间）
    // GET /api/admin/skills Skill 仓库列表
    // DELETE /api/admin/skills/:id 删除 skill
    // 注意：必须挂在下方 `req.method !== 'POST'` 全局 405 守卫之前（项目硬规范，B 类坑）
    if (p === '/admin/modes' && req.method === 'GET') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, admin.listModes());
    }
    if (p === '/admin/skills' && req.method === 'GET') {
      const a = admin.requireMenu(req, 'skills');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, admin.listSkills());
    }
    const delSkill = /^\/admin\/skills\/([^/]+)$/.exec(p);
    if (delSkill && req.method === 'DELETE') {
      const a = admin.requireMenu(req, 'skills');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.deleteSkill(decodeURIComponent(delSkill[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // DELETE /api/admin/modes/:mode 删除自定义工作流（内置 5 个由 API 层拒绝）
    const delMode = /^\/admin\/modes\/([^/]+)$/.exec(p);
    if (delMode && req.method === 'DELETE') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.deleteMode(decodeURIComponent(delMode[1]));
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // 兼容旧路由（v1 类型级配置 → 已迁移到 /admin/modes，保留读取别名避免前端旧缓存 404）
    if (p === '/admin/workflows' && req.method === 'GET') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, admin.listModes());
    }

    // GET /api/admin/mail 邮件服务配置（授权码脱敏；供中台「邮件服务」页回显）
    // 必须挂在下方 405 守卫之前（项目硬规范）
    if (p === '/admin/mail' && req.method === 'GET') {
      const a = admin.requireMenu(req, 'mail');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      return sendJson(res, admin.getMailConfig());
    }

    if (req.method !== 'POST') return sendJson(res, { error: `不支持的请求方法 ${req.method}` }, 405);
    const body = await readBody(req);

    // POST /api/auth/login（用户名或邮箱 + 密码 + 图形验证码 → token）
    if (p === '/auth/login') {
      const gate = rl.check(`login:${rl.clientIp(req)}`, 10, 60_000);
      if (!gate.ok) return sendJson(res, { error: `登录尝试过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
      const cap = captcha.verify(body.captchaId, body.captcha);
      if (!cap.ok) return sendJson(res, { error: cap.error }, 401);
      const loginId = String(body.username || '').trim();
      const password = String(body.password || '');
      const user = db.findUserByUsername(loginId) || db.findUserByEmail(loginId);
      if (!user || !auth.verifyPassword(password, user.password_hash)) {
        return sendJson(res, { error: '用户名/邮箱或密码不正确' }, 401);
      }
      if (user.status !== 'active') return sendJson(res, { error: '账号已停用，请联系管理员' }, 403);
      // 记录最后登录时间（基于更新后的用户签发 token）
      const stamped = db.saveUser({ ...user, last_login_at: new Date().toISOString() }) || user;
      const loggedIn = db.findUserById(user.id) || stamped;
      const token = auth.createToken(loggedIn);
      return sendJson(res, { ok: true, token, user: db.publicUser(loggedIn) });
    }

    // POST /api/auth/register（邀请码 + 邮箱验证码注册：新用户 byok_required=1，登录后强制绑定 API Key）
    if (p === '/auth/register') {
      const gate = rl.check(`register:${rl.clientIp(req)}`, 5, 10 * 60_000);
      if (!gate.ok) return sendJson(res, { error: `注册请求过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
      // 协议勾选强校验：中台配置了任一协议内容时，必须 agreed=true
      const brandNow = db.getBrandSettings();
      const hasLegal = String(brandNow.user_agreement || '').trim() || String(brandNow.privacy_policy || '').trim();
      if (hasLegal && body.agreed !== true) {
        return sendJson(res, { error: '请先阅读并同意《用户协议》与《个人信息保护政策》' }, 400);
      }
      const r = auth.registerUser(body);
      if (!r.ok) return sendJson(res, { error: r.error }, r.status || 400);
      const token = auth.createToken(r.user);
      return sendJson(res, { ok: true, token, user: db.publicUser(r.user) });
    }

    // POST /api/auth/email-code（注册邮箱验证码：60s 重发冷却，10 分钟有效；未配 SMTP 时开发模式返回 devCode）
    if (p === '/auth/email-code') {
      const gate = rl.check(`mailcode:${rl.clientIp(req)}`, 5, 10 * 60_000);
      if (!gate.ok) return sendJson(res, { error: `获取验证码过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
      const r = await emailCode.sendCode(String(body.email || ''));
      return sendJson(res, r.ok ? r : { error: r.error }, r.ok ? 200 : r.status || 400);
    }

    // POST /api/byok/verify（登录用户验证并绑定自己的 API Key）
    if (p === '/byok/verify') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const gate = rl.check(`byok:${a.user.id}`, 10, 60_000);
      if (!gate.ok) return sendJson(res, { error: `操作过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
      const r = await byok.verifyKey(body);
      if (!r.ok) return sendJson(res, { ok: false, error: r.error }, r.status === 502 ? 502 : 400);
      const updated = byok.saveUserKey(a.user, body, r);
      return sendJson(res, { ok: true, user: db.publicUser(updated) });
    }

    // POST /api/admin/menus 保存菜单配置（{items: [{key, label, sort}]}）
    if (p === '/admin/menus') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveMenuConfig(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 工作流 v2（menu=workflows）：模式列表 + 节点配置（提示词/skill），保存即对下一次构建生效 ----
    // GET /api/admin/modes 见上方全局 405 守卫之前
    // POST /api/admin/modes 新建自定义工作流 {key, name, desc?, baseMode?}（细分领域模式）
    if (p === '/admin/modes' && req.method === 'POST') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.createMode(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）
    const moveModeM = /^\/admin\/modes\/([^/]+)\/move$/.exec(p);
    if (moveModeM && req.method === 'POST') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.moveMode(decodeURIComponent(moveModeM[1]), body.dir);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/modes/:mode 保存模式 {meta?, config?}（文案 + 节点配置）
    const saveModeM = /^\/admin\/modes\/([^/]+)$/.exec(p);
    if (saveModeM && req.method === 'POST') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveMode(decodeURIComponent(saveModeM[1]), body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // 兼容旧路由：POST /api/admin/workflows {type, config}
    if (p === '/admin/workflows' && req.method === 'POST') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveMode(body.type, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/workflow/test 工作流试跑（中台专用：平台兜底模型跑生成节点）
    if (p === '/admin/workflow/test' && req.method === 'POST') {
      const a = admin.requireMenu(req, 'workflows');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = await admin.testWorkflow(body.mode, body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- Skill 仓库（menu=skills）----
    // POST /api/admin/skills 新增/更新 skill {id?, name, description?, content, enabled?}
    if (p === '/admin/skills' && req.method === 'POST') {
      const a = admin.requireMenu(req, 'skills');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveSkill(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // POST /api/console/change-password（登录账号自助修改密码：校验原密码 + 强度）
    if (p === '/console/change-password') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const r = auth.changePassword(a.user.id, String(body.oldPassword || ''), String(body.newPassword || ''));
      if (!r.ok) return sendJson(res, { error: r.error }, r.status || 400);
      return sendJson(res, { ok: true });
    }

    // ---- 账号管理（menu=accounts）----
    // POST /api/admin/console-accounts 新增中台账号 {username, password, nickname?, permissions?}
    if (p === '/admin/console-accounts') {
      const a = admin.requireMenu(req, 'accounts');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.createConsoleAccount(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/console-accounts/:id 编辑中台账号 {nickname?, permissions?}
    const acctUpd = /^\/admin\/console-accounts\/([^/]+)$/.exec(p);
    if (acctUpd) {
      const a = admin.requireMenu(req, 'accounts');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.updateConsoleAccount(acctUpd[1], body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 品牌管理（menu=brand）----
    // POST /api/admin/brand 保存品牌配置 {settings: {key: value}}
    if (p === '/admin/brand') {
      const a = admin.requireMenu(req, 'brand');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveBrand(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/brand/upload 上传品牌图片 {dataUrl}
    if (p === '/admin/brand/upload') {
      const a = admin.requireMenu(req, 'brand');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.uploadBrandImage(body.dataUrl);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }

    // ---- 邮件服务（menu=mail）----
    // POST /api/admin/mail 保存邮件服务配置 {settings: {mail_host, mail_user, mail_pass, ...}}
    if (p === '/admin/mail') {
      const a = admin.requireMenu(req, 'mail');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = admin.saveMailConfig(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/mail/test 发送测试邮件 {to, settings?}（settings 为页面上未保存的表单值）
    if (p === '/admin/mail/test') {
      const a = admin.requireMenu(req, 'mail');
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = await admin.testMail(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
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
      if (target.id === a.user.id) return sendJson(res, { error: '不能停用当前登录的账号自己' }, 400);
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

    // ---- B1 邀请码 ----
    // POST /api/admin/invites 生成邀请码（{ count?, note?, code? }）
    if (p === '/admin/invites') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const count = Math.min(Math.max(parseInt(body.count, 10) || 1, 1), 50);
      const note = body.note ? String(body.note).trim() : null;
      const out = [];
      if (body.code && String(body.code).trim()) {
        const row = adminB.createInvite(note, String(body.code).trim());
        out.push({ code: row.code, note: row.note, status: 'unused' });
      } else {
        for (let i = 0; i < count; i += 1) {
          const row = adminB.createInvite(note);
          out.push({ code: row.code, note: row.note, status: 'unused' });
        }
      }
      return sendJson(res, { ok: true, invites: out });
    }
    // POST /api/admin/invites/:code/delete 删除邀请码
    const inviteDel = /^\/admin\/invites\/([^/]+)\/delete$/.exec(p);
    if (inviteDel) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      adminB.removeInvite(decodeURIComponent(inviteDel[1]));
      return sendJson(res, { ok: true });
    }

    // ---- B1 补：重置密码 ----
    // POST /api/admin/users/:id/reset-password（{ password }）
    const userReset = /^\/admin\/users\/([^/]+)\/reset-password$/.exec(p);
    if (userReset) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const target = db.findUserById(userReset[1]);
      if (!target) return sendJson(res, { error: '用户不存在' }, 404);
      const newPwd = String(body.password || '');
      if (newPwd.length < 6) return sendJson(res, { error: '新密码至少 6 位' }, 400);
      db.saveUser({ ...target, password_hash: auth.hashPassword(newPwd) });
      return sendJson(res, { ok: true });
    }

    // ---- B3 模型管理 ----
    // POST /api/admin/models/verify 保存前真调一次模型接口验证（对齐用户端 BYOK 验证体验）
    if (p === '/admin/models/verify' && req.method === 'POST') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      let apiKey = body.api_key;
      // 编辑场景 Key 留空 = 沿用已存 Key 验证
      if ((!apiKey || !apiKey.trim()) && body.id) {
        const row = db.findModel(body.id);
        if (!row) return sendJson(res, { ok: false, error: '模型不存在' }, 404);
        apiKey = row.api_key;
      }
      const r = await byok.verifyKey({
        provider: body.provider, model: body.model, apiKey, apiBase: body.api_base,
      });
      if (!r.ok) return sendJson(res, { ok: false, error: r.error }, r.status === 502 ? 502 : 400);
      return sendJson(res, { ok: true });
    }
    // POST /api/admin/models 新增/编辑模型
    if (p === '/admin/models') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = adminB.saveModel(body);
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/models/:id/status 启停
    const modelStatus = /^\/admin\/models\/([^/]+)\/status$/.exec(p);
    if (modelStatus) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const row = db.findModel(modelStatus[1]);
      if (!row) return sendJson(res, { error: '模型不存在' }, 404);
      const m = db.saveModel({ ...row, status: body.status === 'disabled' ? 'disabled' : 'active', id: row.id });
      return sendJson(res, { ok: true, model: adminB.modelPublic(m) });
    }
    // POST /api/admin/models/:id/default 设为默认
    const modelDefault = /^\/admin\/models\/([^/]+)\/default$/.exec(p);
    if (modelDefault) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const m = db.setDefaultModel(modelDefault[1], body.isDefault !== false);
      if (!m) return sendJson(res, { error: '模型不存在' }, 404);
      return sendJson(res, { ok: true, model: adminB.modelPublic(m) });
    }
    // POST /api/admin/models/:id/delete 删除
    const modelDel = /^\/admin\/models\/([^/]+)\/delete$/.exec(p);
    if (modelDel) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      db.deleteModel(modelDel[1]);
      return sendJson(res, { ok: true });
    }

    // ---- B12 敏感词 ----
    // POST /api/admin/words 新增词条
    if (p === '/admin/words') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = adminB.saveWord(body);
      contentGuard.invalidate(); // 词库变更 → 清缓存，输入侧与产物侧检查立即用新词表
      return sendJson(res, r, r.ok ? 200 : r.status || 400);
    }
    // POST /api/admin/words/import 批量导入（body: {rows:[{word,level,category,note}], mode:'overwrite'|'skip'}）
    if (p === '/admin/words/import') {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const r = adminB.importWords(body.rows, body.mode);
      contentGuard.invalidate();
      return sendJson(res, { ok: true, ...r });
    }
    // POST /api/admin/words/:id 更新（level/category/enabled/note）
    const wordUpd = /^\/admin\/words\/([^/]+)$/.exec(p);
    if (wordUpd) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      const w = db.updateWord(wordUpd[1], body);
      if (!w) return sendJson(res, { error: '词条不存在' }, 404);
      contentGuard.invalidate();
      return sendJson(res, { ok: true, word: w });
    }
    // POST /api/admin/words/:id/delete 删除
    const wordDel = /^\/admin\/words\/([^/]+)\/delete$/.exec(p);
    if (wordDel) {
      const a = admin.requireAdmin(req);
      if (!a.ok) return sendJson(res, { error: a.error }, a.status);
      db.deleteWord(wordDel[1]);
      contentGuard.invalidate();
      return sendJson(res, { ok: true });
    }

    // POST /api/wizard/parse-doc 上传文档解析（{ name, dataBase64 } → 抽取文本）
    if (p === '/wizard/parse-doc') {
      const a = auth.requireAuth(req);
      if (!a.ok) return sendJson(res, { error: a.error }, 401);
      const name = String(body.name || '');
      let buf;
      try {
        buf = Buffer.from(String(body.dataBase64 || ''), 'base64');
      } catch (e) {
        return sendJson(res, { error: '文件内容解码失败' }, 400);
      }
      const r = await docParse.parseDoc(name, buf);
      return sendJson(res, r, r.ok ? 200 : 400);
    }

    // POST /api/session
    if (p === '/session') {
      const meta = { ...(body.meta || {}) };
      meta.baseMode = build.resolveBaseMode(meta.type); // 自定义模式（中台新建）派生自哪个基础模式 → 决定出题
      const session = createSession(meta);
      sessions.set(session.id, session);
      db.saveSession(session);
      const first = await nextStep(session, [], callerFor(session.meta, 'chat'));
      return sendJson(res, { sessionId: session.id, ...first });
    }

    // POST /api/chat
    if (p === '/chat') {
      const session = getSessionSafe(body.sessionId);
      if (!session) return sendJson(res, { error: '会话不存在或已过期，请重新开始' }, 404);
      const result = await handleAnswer(session, body.answer || {}, callerFor(session.meta, 'chat'));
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
      // C2 白名单只认 site/portal/tool：doc/chat/中台新建的自定义模式在边界映射为最近的可生成类型
      // （answerJson.meta.type 保留原值存库，仅送入 C2 的副本做别名）
      const aj = { ...session.answerJson };
      const c2Type = build.c2TypeOf(session.meta?.type);
      if (aj.meta && c2Type !== aj.meta.type) aj.meta = { ...aj.meta, type: c2Type, prd_type_alias: aj.meta.type };
      // 存量修复：「不需要模板」时 template_id 为 null 会被 C2 必填校验拒绝 → 落 'none'
      if (!aj.meta?.template_id) aj.meta = { ...aj.meta, template_id: 'none' };
      let result = c2.buildPrd(aj);
      // P4：M8 LLM 润色（仅润色 features desc，失败静默用骨架预置描述，不阻断 PRD）
      if (result.ok) {
        try {
          const pre = c2.prepareAnswerJson(aj);
          const polished = await c2.polishPrd(result.prd, result.userFacingText, {
            normalized: pre.normalized,
            crop: pre.crop,
            calc: pre.calc,
            llmCaller: callerFor(aj.meta, 'prd') || undefined,
          });
          if (polished && polished.polished) {
            result.prd = polished.prd;
            result.userFacingText = polished.userFacingText;
          }
        } catch { /* 润色失败不阻断 PRD 生成 */ }
      }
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
      const gate = rl.check(`build:${rl.clientIp(req)}`, 20, 60_000);
      if (!gate.ok) return sendJson(res, { error: `构建请求过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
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

// 直接运行时监听；被 require（QA 测试 listen(0) 随机端口）时不自动监听
if (require.main === module) {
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
}

module.exports = { server, sessions, getSessionSafe };
