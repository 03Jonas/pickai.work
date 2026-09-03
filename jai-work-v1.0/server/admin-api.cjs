/**
 * JAI-work · 中台管理 API（给 JAI业务中台 console 用，全部需 admin token）
 * 路由（由 index.cjs 挂载，prefix /api/admin）：
 *   GET  /admin/tasks              任务总览（全量，含用户名/项目名/状态/预览/zip）
 *   GET  /admin/tasks/:id          单个任务详情（含 prd 摘要）
 *   POST /admin/tasks/:id/retry    失败任务重试（原 prd+answerJson 重跑，停旧启新）
 *   GET  /admin/users              用户列表
 *   POST /admin/users              中台代开账号 {username, password, nickname?, role?}
 *   POST /admin/users/:id/toggle   启用/停用 {status: active|disabled}
 *   GET  /admin/templates          模板库总览（scaffolds + 文案风格，只读）
 */

const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');
const auth = require('./auth.cjs');
const build = require('./build-orchestrator.cjs');

const SCAFFOLDS_ROOT = path.join(__dirname, '../scaffolds');

/** admin 权限守卫：从 req 解析用户并校验 role=admin */
function requireAdmin(req) {
  const a = auth.requireAuth(req);
  if (!a.ok) return { ok: false, status: 401, error: a.error };
  if (a.user.role !== 'admin') return { ok: false, status: 403, error: '需要管理员权限' };
  return { ok: true, user: a.user };
}

/** 任务总览：tasks 表 join sessions 表 → 用户名 + 项目名 */
function listTasks() {
  const tasks = db.loadTasks();
  return tasks
    .map((t) => {
      const session = t.sessionId ? db.loadSession(t.sessionId) : null;
      const username = session?.meta?.username || null;
      const nickname = session?.meta?.nickname || '（未登录）';
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: t.prd?.project?.type || null,
        status: t.status,
        username,
        nickname,
        createdAt: t.startedAt || t.createdAt || null,
        finishedAt: t.finishedAt || null,
        previewUrl: t.previewUrl || null,
        packagePath: t.packagePath || null,
        error: t.error || null,
        c3Pages: t.c3Result?.pages?.length ?? 0,
        currentStage: t.stages?.find((s) => s.status === 'running')?.label || null,
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt) || ''));
}

/** 单个任务详情：剥离超大字段后给摘要（读 db 全量，因 build.getTask 会剥离 prd） */
function taskDetail(taskId) {
  const raw = db.loadTask(taskId) || null;
  if (!raw) return null;
  const t = raw;
  const session = t.sessionId ? db.loadSession(t.sessionId) : null;
  return {
    taskId: t.taskId,
    sessionId: t.sessionId,
    projectName: t.projectName || '未命名',
    projectType: t.prd?.project?.type || null,
    status: t.status,
    username: session?.meta?.username || null,
    nickname: session?.meta?.nickname || null,
    createdAt: t.startedAt || t.createdAt,
    finishedAt: t.finishedAt,
    previewUrl: t.previewUrl,
    packagePath: t.packagePath,
    error: t.error,
    stages: t.stages || [],
    logs: (t.logs || []).slice(-30),
    testReport: t.testReport || [],
    prdSummary: t.prd?.project
      ? { name: t.prd.project.name, type: t.prd.project.type, pages: t.prd.pages?.length ?? 0, features: t.prd.features?.length ?? 0 }
      : null,
  };
}

/** 失败任务重试：停旧任务 → 用原 prd+answerJson 重新 startBuild → 返回新 taskId */
async function retryTask(taskId) {
  const raw = db.loadTask(taskId) || build.getTask(taskId);
  if (!raw) return { ok: false, status: 404, error: '任务不存在' };
  const prd = raw.prd;
  const answerJson = raw.answerJson;
  if (!prd || !answerJson) return { ok: false, status: 400, error: '任务缺少 prd/answerJson，无法重试' };
  // 停掉可能还活着的旧沙箱
  if (raw.c3Result?.pidHandle) build.stopBuild(taskId);
  // 直接传 prd/answerJson 重跑（不依赖 session 是否还活着）
  const started = await build.startBuild({ prd, answerJson, sessionId: raw.sessionId });
  if (!started.ok) return { ok: false, status: 400, error: started.error };
  return { ok: true, taskId: started.taskId, status: started.status };
}

/** 模板库总览：scaffolds 目录结构 + C2/C3 支持的风格 */
function listTemplates() {
  const dirs = [];
  if (fs.existsSync(SCAFFOLDS_ROOT)) {
    for (const name of fs.readdirSync(SCAFFOLDS_ROOT)) {
      const dir = path.join(SCAFFOLDS_ROOT, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const pagesDir = path.join(dir, 'src/pages');
      const pages = fs.existsSync(pagesDir)
        ? fs.readdirSync(pagesDir).filter((f) => f.endsWith('.html'))
        : [];
      dirs.push({ key: name, pages });
    }
  }
  return dirs;
}

module.exports = { requireAdmin, listTasks, taskDetail, retryTask, listTemplates };
