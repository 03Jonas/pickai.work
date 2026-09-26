/**
 * JAI-work · S1.2 · 任务状态机 + 阶段编排器
 * 状态：DRAFTING → PRD_READY → BUILDING → TESTING → PACKAGING → READY_FOR_REVIEW → DELIVERED
 * 存储：db.cjs（SQLite）持久化 + Map 运行时缓存；重启后终态任务可查，中间态标 FAILED
 *
 * 关键设计：
 * 1. 阶段切换用 setTimeout（演示用 3-5s），不阻塞 build 真实执行
 * 2. 每个状态写日志 + 时间戳，前端轮询可见（logs 随任务 JSON 持久化，阶段粒度）
 * 3. FAILED 路径：任意阶段抛错 → 状态 = FAILED，存 error 详情
 * 4. STOPPED：用户主动停 → 杀沙箱进程
 */

const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const c3 = require('../engines/c3-build/src/index');
const db = require('./db.cjs');

// 状态常量
const STATUS = {
  DRAFTING: 'DRAFTING',
  PRD_READY: 'PRD_READY',
  BUILDING: 'BUILDING',
  TESTING: 'TESTING',
  PACKAGING: 'PACKAGING',
  READY_FOR_REVIEW: 'READY_FOR_REVIEW',
  DELIVERED: 'DELIVERED',
  FAILED: 'FAILED',
  STOPPED: 'STOPPED',
};

// 阶段定义（顺序、显示名、模拟耗时 ms）
const STAGES = [
  { key: 'BUILDING', label: '开发中', desc: '脚手架注入 + 启动沙箱', dur: 1500 },
  { key: 'TESTING', label: '测试中', desc: '资源可达性 + 页面内容检查', dur: 1200 },
  { key: 'PACKAGING', label: '打包中', desc: '产物归档 + 部署文档生成', dur: 800 },
  { key: 'READY_FOR_REVIEW', label: '待验收', desc: '可在线预览，等你确认', dur: 0 },
];

// 演示节奏开关：阶段间演示等待默认开启（前端进度更自然）；
// 测试 / CI / 真实交付设 JAI_DEMO_DELAY=0 关闭，全管线提速 ~2.7s
const DEMO_DELAY = process.env.JAI_DEMO_DELAY !== '0';

// 任务存储：Map 为运行时缓存，db 为持久层（重启恢复见文件底部）
const tasks = new Map();

/** 写库快照（Map 与 db 双向一致） */
function persist(task) {
  db.saveTask(task);
  tasks.set(task.taskId, task);
}

/** 取任务：缓存 miss → db 惰性加载回填 */
function getTaskRaw(taskId) {
  if (tasks.has(taskId)) return tasks.get(taskId);
  const t = db.loadTask(taskId);
  if (t) tasks.set(t.taskId, t);
  return t || null;
}

/**
 * 启动 build 任务
 * @param {Object} args
 * @param {string} args.sessionId - 前端会话 ID（用于从 server 端拿 prd + answerJson）
 * @param {Object} [args.prd] - 直接传 PRD（绕过 session 查询）
 * @param {Object} [args.answerJson] - 直接传 answerJson
 * @param {string} [args.getSession] - 取会话的函数（注入式，便于解耦）
 * @returns {Promise<{taskId, status}>}
 */
async function startBuild({ sessionId, prd, answerJson, getSession }) {
  // 取 prd + answerJson
  if (!prd && getSession) {
    const session = getSession(sessionId);
    if (!session) return { ok: false, error: '会话不存在' };
    if (!session.prdResult || !session.prdResult.ok) return { ok: false, error: '需求书未生成' };
    prd = session.prdResult.prd;
    answerJson = session.answerJson;
  }
  if (!prd) return { ok: false, error: '缺少 prd' };

  // 同项目防互踩（B-112）：workdir 按 projectId 命名且 build 前会 rmSync 重建，
  // 同 projectId 重复构建会踩掉活跃任务的预览目录 → 有进行中/待验收任务时拒绝
  const projId = prd.meta?.from?.projectId;
  if (projId) {
    const ACTIVE_STATUSES = [STATUS.BUILDING, STATUS.TESTING, STATUS.PACKAGING, STATUS.READY_FOR_REVIEW];
    for (const t of tasks.values()) {
      if (t.projectId === projId && ACTIVE_STATUSES.includes(t.status)) {
        return { ok: false, error: `项目「${t.projectName}」已有进行中的构建（任务 ${t.taskId}，状态 ${t.status}），请先停止或验收后再构建` };
      }
    }
  }

  // 创建任务
  const taskId = `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const task = {
    taskId,
    sessionId,
    projectId: prd.meta?.from?.projectId || `p_${taskId}`,
    projectName: prd.project?.name || '未命名',
    status: STATUS.PRD_READY,
    stages: STAGES.map((s) => ({ ...s, status: 'pending', startedAt: null, finishedAt: null })),
    currentStage: 0,
    prd,
    answerJson,
    c3Result: null,
    previewUrl: null,
    testReport: null,
    packagePath: null,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    logs: [],
  };
  tasks.set(taskId, task);
  log(task, `任务创建: ${task.projectName} (${task.projectId})`);
  db.saveTask(task); // 创建即落库

  // 异步推进（不 await）
  runPipeline(task).catch((e) => {
    log(task, `❌ 管线异常: ${e.message}`);
    task.status = STATUS.FAILED;
    task.error = e.message;
    task.finishedAt = new Date().toISOString();
    db.saveTask(task);
  });

  return { ok: true, taskId, status: task.status };
}

/** 主管线 */
async function runPipeline(task) {
  for (let i = 0; i < STAGES.length; i++) {
    const stage = STAGES[i];
    if (task.status === STATUS.STOPPED) return; // 用户停了
    task.status = stage.key;
    task.currentStage = i;
    task.stages[i].status = 'running';
    task.stages[i].startedAt = new Date().toISOString();
    log(task, `▶ 阶段 ${i + 1}/${STAGES.length}：${stage.label}（${stage.desc}）`);
    db.saveTask(task); // 阶段进入即落库（前端轮询可见 running）

    try {
      if (stage.key === 'BUILDING') {
        // 真实跑 C3 build
        const r = await c3.build({ prd: task.prd, answerJson: task.answerJson });
        if (!r.ok) throw new Error(r.error || 'C3 build 失败');
        task.c3Result = r;
        task.previewUrl = r.previewUrl;
        log(task, `   产物: ${r.pages.length} 个页面，工作目录 ${r.workdir}`);
        log(task, `   预览: ${r.previewUrl}（build 耗时 ${r.buildMs}ms）`);
        db.saveTask(task); // previewUrl 就绪即落库
      } else if (stage.key === 'TESTING') {
        // 测试：HTTP 200 + 关键内容
        const tests = await runTests(task);
        task.testReport = tests;
        const passed = tests.filter((t) => t.ok).length;
        log(task, `   测试 ${passed}/${tests.length} 通过`);
        db.saveTask(task); // 测试报告落库
        if (passed < tests.length) {
          const fails = tests.filter((t) => !t.ok).map((t) => t.name).join('、');
          throw new Error(`测试失败: ${fails}`);
        }
      } else if (stage.key === 'PACKAGING') {
        // 打包：拷贝 workdir 产物 + 部署文档 + PowerShell Compress-Archive 生成真 zip
        const pkg = await runPackage({
          c3Result: task.c3Result,
          projectName: task.projectName,
          testReport: task.testReport,
          taskId: task.taskId,
        });
        task.packagePath = pkg.path;
        log(task, `   产物包: ${pkg.path}（${pkg.sizeKB} KB）${pkg.fileCount ? `，含 ${pkg.fileCount} 个文件` : ''}`);
        db.saveTask(task); // 打包产物落库
      }
      // 阶段完成
      task.stages[i].status = 'done';
      task.stages[i].finishedAt = new Date().toISOString();
      db.saveTask(task); // 阶段完成落库
      // 阶段演示耗时（让前端进度可视化更自然；JAI_DEMO_DELAY=0 可关）
      if (DEMO_DELAY && stage.dur > 0) await sleep(stage.dur);
    } catch (e) {
      task.stages[i].status = 'failed';
      task.stages[i].finishedAt = new Date().toISOString();
      db.saveTask(task); // 阶段失败落库
      throw e;
    }
  }

  task.status = STATUS.READY_FOR_REVIEW;
  task.finishedAt = new Date().toISOString();
  log(task, `✅ 全部完成，进入待验收`);
  db.saveTask(task); // 待验收终态落库
}

/** 测试：HTTP 200 + 占位符残留 + 关键内容 */
async function runTests(task) {
  const tests = [];
  const previewUrl = task.previewUrl;
  // 期望页面从 C3 实际生成结果动态取（B-108：写死 home/about 是 site 假设，content/form 类型必挂）
  let expectedPages = (task.c3Result?.pages || []).map((p) => path.basename(p));
  if (!expectedPages.length) expectedPages = ['home.html'];

  for (const p of expectedPages) {
    const r = await fetchUrl(previewUrl + '/' + p);
    tests.push({ name: `${p} HTTP 200`, ok: r.status === 200, detail: r.status ? `status ${r.status}` : r.error });
    // 占位符残留（对齐 QA 的「无 {{xxx}} 残留」断言，注入遗漏在线上任务也能被发现）
    if (r.body) {
      const leftover = r.body.match(/\{\{[a-zA-Z0-9_]+\}\}/);
      tests.push({
        name: `${p} 无占位符残留`,
        ok: !leftover,
        detail: leftover ? `残留 ${leftover[0]}` : '已全量注入',
      });
    }
  }
  // 资源可达
  const cssR = await fetchUrl(previewUrl + '/assets/styles.css');
  tests.push({ name: 'styles.css HTTP 200', ok: cssR.status === 200, detail: cssR.status ? `status ${cssR.status}` : cssR.error });
  // 站名注入（用首页响应体，各类脚手架 heroTitle 均注入站名）
  const homeR = await fetchUrl(previewUrl + '/home.html');
  tests.push({
    name: 'home 含站名',
    ok: homeR.body && homeR.body.includes(task.projectName),
    detail: homeR.body ? `已注入站名 ${task.projectName}` : 'home 未响应',
  });
  return tests;
}

/**
 * 打包：拷贝 workdir 产物到 pkgDir + 写 DEPLOY.md + PowerShell Compress-Archive 生成 zip
 * @param {Object} args
 * @param {Object} args.c3Result - C3 build 返回值（含 workdir/previewUrl/buildMs）
 * @param {string} args.projectName - 项目名（用于 DEPLOY.md 标题）
 * @param {Array}  args.testReport - 测试报告（嵌入 DEPLOY.md）
 * @param {string} args.taskId - 任务 ID（用于 zip 文件命名）
 * @returns {Promise<{path: string, sizeKB: number, fileCount: number, pkgDir: string}>}
 */
async function runPackage({ c3Result, projectName, testReport, taskId }) {
  const workdir = c3Result.workdir;
  const previewUrl = c3Result.previewUrl;
  const buildMs = c3Result.buildMs;

  // 1) 准备解压目录（与 zip 同级，便于校验）
  const pkgDir = path.join(workdir, '..', `${taskId}_package`);
  // 旧的可能残留先清掉
  if (fs.existsSync(pkgDir)) fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(pkgDir, { recursive: true });

  // 2) 拷贝 workdir/src（整个静态站点）
  copyDir(path.join(workdir, 'src'), path.join(pkgDir, 'src'));

  // 3) 拷贝脚手架的 package.json（如果有）+ README（如果有）
  for (const f of ['package.json', 'README.md']) {
    const src = path.join(workdir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(pkgDir, f));
  }

  // 4) 写 DEPLOY.md
  const tests = (testReport || []).map((t) => `- ${t.ok ? '✅' : '❌'} ${t.name}：${t.detail}`).join('\n');
  const deployDoc = `# ${projectName} · 交付说明

## 预览
- URL: ${previewUrl}
- 构建耗时: ${buildMs}ms

## 产物
- 工作目录: ${workdir}
- 入口: src/pages/home.html
- 资源: src/pages/assets/

## 部署
1. 解压 \`${taskId}_package.zip\` 到任意目录
2. 把 \`src/pages\` 目录部署到任意静态服务器（Nginx / Apache / CDN / 对象存储 / 宝塔均可）
3. 默认首页设为 \`home.html\`
4. 详情见 README.md

## 测试报告
${tests || '- 未运行测试'}

---
由 JAI-work 自动生成 · ${new Date().toISOString()}
`;
  fs.writeFileSync(path.join(pkgDir, 'DEPLOY.md'), deployDoc, 'utf8');

  // 5) 统计解压目录文件数 + 总大小
  let fileCount = 0;
  let totalBytes = 0;
  for (const fp of walkAllFiles(pkgDir)) {
    fileCount += 1;
    totalBytes += fs.statSync(fp).size;
  }
  const sizeKB = Math.round(totalBytes / 1024 * 100) / 100;

  // 6) 调用 PowerShell Compress-Archive 生成真 zip（Windows native，零依赖）
  //    B-114：Windows spawnSync 偶发 EBUSY（前面刚做完大量文件操作，句柄未释放即 spawn），
  //    实测稳定复现 → EBUSY 时退避重试，其他错误直接抛
  const zipPath = pkgDir + '.zip';
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  // PowerShell 单引号字符串转义（路径含 ' 时不会破命令）
  const psq = (s) => String(s).replace(/'/g, "''");
  const psArgs = [
    '-NoProfile', '-NonInteractive', '-Command',
    `Compress-Archive -Path '${psq(pkgDir)}/*' -DestinationPath '${psq(zipPath)}' -Force`,
  ];
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await execFileAsync('powershell', psArgs, 30000);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (!/EBUSY/i.test(String(e.message))) break;
      await sleep(attempt * 400);
    }
  }
  if (lastErr) {
    throw new Error(`PowerShell Compress-Archive 失败: ${lastErr.message}`);
  }
  if (!fs.existsSync(zipPath)) {
    throw new Error(`zip 文件未生成: ${zipPath}`);
  }

  // 7) 清理解压目录（zip 已生成，源不需要保留）
  fs.rmSync(pkgDir, { recursive: true, force: true });

  const zipSizeKB = Math.round(fs.statSync(zipPath).size / 1024 * 100) / 100;
  return { path: zipPath, sizeKB: zipSizeKB, fileCount, pkgDir };
}

/** 递归拷贝目录（与 c3 引擎同款，但放在这里给 runPackage 用） */
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const sp = path.join(src, name);
    const dp = path.join(dst, name);
    const stat = fs.statSync(sp);
    if (stat.isDirectory()) copyDir(sp, dp);
    else fs.copyFileSync(sp, dp);
  }
}

/** 递归收集所有文件路径（用于统计 fileCount/总大小） */
function walkAllFiles(dir) {
  const out = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) out.push(...walkAllFiles(p));
    else out.push(p);
  }
  return out;
}

/** 主动停止 build（含沙箱） */
function stopBuild(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return { ok: false, error: '任务不存在' };
  safeStopSandbox(task);
  task.status = STATUS.STOPPED;
  task.finishedAt = new Date().toISOString();
  log(task, '⏹ 用户停止');
  db.saveTask(task);
  return { ok: true, taskId, status: task.status };
}

/**
 * 安全停沙箱（B-111）：pid 是持久化在 db 里的历史值，进程退出后 pid 可能被系统
 * 重用给无关进程，直接 kill 会误杀。kill 前校验该进程命令行含 jai-c4 标识。
 * 沙箱脚本路径固定在 tmp/jai-c4/server-*.cjs，命令行必然带 "jai-c4"。
 */
function isJaiSandboxProc(pid) {
  try {
    const out = execFileSync('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
    ], { stdio: 'pipe', timeout: 8000 }).toString();
    return /jai-c4/i.test(out);
  } catch { return false; } // 进程已死 / 查询失败 → 视为无需处理
}

function safeStopSandbox(task) {
  const pid = task.c3Result && task.c3Result.pidHandle;
  if (!pid) return false;
  if (!isJaiSandboxProc(pid)) return false;
  return c3.stopServer(pid);
}

/** 验收通过 → DELIVERED */
function acceptBuild(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return { ok: false, error: '任务不存在' };
  if (task.status !== STATUS.READY_FOR_REVIEW) return { ok: false, error: `当前状态 ${task.status} 不可验收` };
  task.status = STATUS.DELIVERED;
  task.acceptedAt = new Date().toISOString();
  log(task, '🎉 用户验收通过');
  db.saveTask(task);
  return { ok: true, taskId, status: task.status };
}

/** 查任务（对外；轻量：剥离 prd/answerJson 大对象） */
function getTask(taskId) {
  const task = getTaskRaw(taskId);
  if (!task) return null;
  const { prd, answerJson, ...rest } = task;
  return rest;
}

function getTaskBySession(sessionId) {
  // 先查缓存，再查库（B-115：db 侧只取 id，避免 JSON.parse 全部大对象只为拿第一条）
  for (const t of tasks.values()) if (t.sessionId === sessionId) return getTask(t.taskId);
  const id = db.firstTaskIdBySession(sessionId);
  return id ? getTask(id) : null;
}

function log(task, msg) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  task.logs.push(line);
  if (task.logs.length > 200) task.logs.splice(0, task.logs.length - 200);
  // console.log(`[build:${task.taskId}] ${msg}`); // 调试用
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * async 包装 spawn（B-114）：部分 Node runtime（如 WorkBuddy 托管版）spawnSync 稳定
 * 报 EBUSY 而异步 spawn 正常，统一走异步；失败时错误信息带 stderr 便于排查。
 */
function execFileAsync(cmd, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('node:child_process');
    const proc = spawn(cmd, args, { stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch { /* 已退出 */ }
      reject(new Error(`${cmd} 执行超时（${timeoutMs}ms）`));
    }, timeoutMs);
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} 退出码 ${code}：${stderr.slice(0, 500) || stdout.slice(0, 500)}`));
    });
  });
}

function fetchUrl(url) {
  return new Promise((resolve) => {
    const http = require('node:http');
    const req = http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', (e) => resolve({ error: e.message }));
    req.setTimeout(5000, () => { req.destroy(); resolve({ error: 'timeout' }); });
  });
}

// ---- 启动恢复（B-101）----
// DELIVERED / FAILED / STOPPED 原样回填缓存（历史档案）；
// READY_FOR_REVIEW 与中间态任务的服务进程已随重启消亡（预览不可靠）→
// 停掉可能残留的沙箱子进程 + 标 FAILED，避免僵尸预览任务
for (const t of db.loadTasks()) {
  const keep = t.status === 'DELIVERED' || t.status === 'FAILED' || t.status === 'STOPPED';
  if (keep) {
    tasks.set(t.taskId, t);
    continue;
  }
  const wasReady = t.status === 'READY_FOR_REVIEW';
  try {
    safeStopSandbox(t); // B-111：kill 前校验 pid 归属，防重用误杀
  } catch { /* 进程可能已死 */ }
  t.status = STATUS.FAILED;
  t.error = t.error || (wasReady ? '服务重启，预览已失效，请重新构建' : '服务重启中断，任务未完成');
  t.finishedAt = new Date().toISOString();
  db.saveTask(t);
  tasks.set(t.taskId, t);
}

module.exports = { STATUS, STAGES, startBuild, stopBuild, acceptBuild, getTask, getTaskBySession, runPackage, tasks };
