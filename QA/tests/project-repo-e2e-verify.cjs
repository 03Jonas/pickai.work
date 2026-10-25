#!/usr/bin/env node
/**
 * 用户端项目「仓库化」端到端回归（2026-10-25）
 *
 * 用 mock LLM 跑完整链路：建项目 → 出 PRD → 构建 → 交付 → 继续迭代 → 交付。
 * 验证的不是单个函数，而是**整条链路**真的形成了「一个仓库多个版本」。
 *
 * 断言：
 *   [1] 首版构建：产物落盘、交付包生成、仓库里出现 v1.0.0 tag
 *   [2] 迭代构建：projectId 与首版**相同**（同一个仓库），tag 递增为 v1.1.0
 *   [3] 迭代是真增量：LLM 收到的 prompt 里含上一版的真实代码
 *   [4] 迭代产物保留未改动文件（内容逐字不变）
 *   [5] 两版交付包都含历史版本快照 + RELEASES.md，且不含 .git
 *
 * 用法：node QA/tests/project-repo-e2e-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离环境（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-repo-e2e-'));
process.env.JAI_DATA_DIR = path.join(TMP, 'data');
process.env.JAI_GEN_ROOT = path.join(TMP, 'gen');
process.env.JAI_DELIVER_ROOT = path.join(TMP, 'deliver');
process.env.JAI_AGENT_DISABLE = '1';

const ROOT = path.join(__dirname, '..', '..');
const db = require(path.join(ROOT, 'server', 'db.cjs'));
const repo = require(path.join(ROOT, 'server', 'project-repo.cjs'));
const build = require(path.join(ROOT, 'server', 'build-orchestrator.cjs'));
const c1mock = require(path.join(ROOT, 'server', 'c1-mock.cjs'));
const JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));

let pass = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${e.message}`);
  }
}

const HOME_V1 = '<!DOCTYPE html><html><head><title>咖啡店</title><link rel="stylesheet" href="assets/styles.css"></head><body><h1>欢迎光临</h1></body></html>';
const CSS_V1 = 'body{color:#333}';
const HOME_V2 = '<!DOCTYPE html><html><head><title>咖啡店 · 新版</title><link rel="stylesheet" href="assets/styles.css"></head><body><h1>欢迎光临</h1></body></html>';

console.log(`\n用户端项目「仓库化」端到端回归（隔离目录：${TMP}）\n`);

// ---- mock LLM：按调用顺序返回内容，并记录每次收到的 prompt ----
const promptsSeen = [];
let callIndex = 0;
let phase = 'v1';

const SITE_PAGES = ['home.html', 'about.html', 'menu.html', 'contact.html', 'blog.html'];
const pageHtml = (page, title) => `<!DOCTYPE html><html><head><title>${title}</title><link rel="stylesheet" href="assets/styles.css"></head><body><h1>${page}</h1></body></html>`;

build.__setLlmCallerResolver(() => async (prompt) => {
  promptsSeen.push(prompt);
  callIndex += 1;
  if (phase === 'v1') {
    // 首版：锚点（styles.css + home.html）
    if (callIndex === 1) {
      return JSON.stringify({
        files: [
          { path: 'assets/styles.css', content: CSS_V1 },
          { path: 'home.html', content: HOME_V1 },
        ],
        designNotes: '简洁暖色',
      });
    }
    // 其余页面逐页生成
    const page = SITE_PAGES[callIndex - 1] || 'about.html';
    return JSON.stringify({
      files: [{ path: page, content: pageHtml(page, page) }],
    });
  }
  // 迭代版：只回 home.html（改标题），css 原样带回
  return JSON.stringify({
    files: [
      { path: 'home.html', content: HOME_V2 },
      { path: 'assets/styles.css', content: CSS_V1 },
    ],
    designNotes: '标题改为新版',
  });
});

/** 造一个已确认 PRD 的会话 */
function makeSession(projectName, isIterate) {
  const meta = {
    nickname: '测试用户',
    project_name: projectName,
    description: '一家咖啡店',
    type: isIterate ? 'iterate' : 'site',
    baseMode: 'site',
    username: 'tester',
    userId: 'u_tester',
    inputKind: 'ai',
    output: 'html',
  };
  const session = c1mock.createSession(meta);
  session.answerJson = {
    meta: { ...session.meta },
    func: {
      F1: { label: 'display', raw: '展示门店信息与菜单' },
      F2: { label: 'custom', raw: isIterate ? '（本轮迭代 — 改动范围：改文字内容；具体改动：把首页标题改成「咖啡店 · 新版」；保持不动：页面布局）' : '做一个有菜单和联系方式的咖啡店网站' },
      F3: { label: 'home', raw: '首页展示招牌与菜单' },
      F4: { label: 'provide_once', raw: '用户一次性浏览' },
    },
    user: {
      U1: { label: 'customer', raw: '附近上班族' },
      U2: { label: 'tiny', raw: '小团队' },
      U3: { label: 'normal', raw: '日常' },
      U4: { label: 'both', raw: '都要' },
      U5: { label: 'business', raw: '商务风' },
    },
    tech: {
      T1: { label: 'hosted', raw: '平台托管' },
      T2: { label: 'none', raw: '不需要' },
      T4: { label: 'asap', raw: '尽快' },
      T5: { label: 'none', raw: '无' },
    },
    defaults: [],
    pending: [],
    conflicts_resolved: [],
  };
  session.prdResult = {
    ok: true,
    prd: {
      project: { name: projectName, type: 'site', desc: '一家咖啡店' },
      pages: [
        { route: 'home.html', name: '首页' },
        { route: 'about.html', name: '关于我们' },
        { route: 'menu.html', name: '菜单' },
        { route: 'contact.html', name: '联系' },
        { route: 'blog.html', name: '动态' },
      ],
      features: [{ id: 'f1', label: '菜单展示', desc: '列出咖啡与轻食' }],
    },
  };
  session.meta.flow = 'full';
  session.meta.disabledNodes = [];
  db.saveSession(session);
  return session;
}

async function main() {
  const PROJECT = '咖啡店';

  // ---------------------------------------------------------- 首版
  console.log('[1] 首版构建');
  const s1 = makeSession(PROJECT, false);
  const r1 = await build.startBuild({
    sessionId: s1.id,
    getSession: (id) => db.loadSession(id),
    sessionUsername: 'tester',
    sessionUserId: 'u_tester',
  });
  assert.ok(r1.ok, `首版构建应成功：${r1.error || ''}`);
  const t1 = build.getTask(r1.taskId);
  await waitDone(t1.taskId);

  const t1f = build.getTask(r1.taskId);
  await check('首版构建成功（READY_FOR_REVIEW 待验收）', () => {
    assert.ok(['READY_FOR_REVIEW', 'DELIVERED'].includes(t1f.status), `状态应为 READY_FOR_REVIEW/DELIVERED，实际 ${t1f.status}：${t1f.error || ''}`);
  });
  await check('首版 projectId 落在 projects 表（稳定 id）', () => {
    assert.match(t1f.projectId, /^p_/, `projectId 应为 p_ 前缀，实际 ${t1f.projectId}`);
    assert.ok(db.loadProject(t1f.projectId), 'projects 表应有对应行');
  });
  await check('首版交付包已生成', () => {
    assert.ok(t1f.packagePath && fs.existsSync(t1f.packagePath), '交付包应存在');
  });
  await check('仓库里出现 v1.0.0 tag', async () => {
    const vs = await repo.listVersions(t1f.projectId);
    assert.ok(vs.some((v) => v.tag === 'v1.0.0'), `应有 v1.0.0，实际 ${vs.map((v) => v.tag).join(',')}`);
  });

  // ---------------------------------------------------------- 迭代
  console.log('\n[2] 继续迭代（同一个仓库）');
  phase = 'v2';
  const origTask = build.getTask(r1.taskId);
  const s2 = makeSession(PROJECT, true);
  s2.meta.iterateOf = origTask.taskId;
  s2.meta.iterateNote = '项目：咖啡店\n现有页面：首页、关于我们、菜单、联系、动态';
  db.saveSession(s2);
  const r2 = await build.startBuild({
    sessionId: s2.id,
    getSession: (id) => db.loadSession(id),
    sessionUsername: 'tester',
    sessionUserId: 'u_tester',
  });
  assert.ok(r2.ok, `迭代构建应成功：${r2.error || ''}`);
  const t2 = build.getTask(r2.taskId);
  await waitDone(t2.taskId);
  const t2f = build.getTask(r2.taskId);

  await check('迭代构建成功（READY_FOR_REVIEW 待验收）', () => {
    assert.ok(['READY_FOR_REVIEW', 'DELIVERED'].includes(t2f.status), `状态应为 READY_FOR_REVIEW/DELIVERED，实际 ${t2f.status}：${t2f.error || ''}`);
  });
  await check('迭代版 projectId 与首版**相同**（同一个仓库）', () => {
    assert.equal(t2f.projectId, t1f.projectId, `projectId 应相同，实际 ${t1f.projectId} vs ${t2f.projectId}`);
  });
  await check('仓库里 tag 递增为 v1.1.0', async () => {
    const vs = await repo.listVersions(t2f.projectId);
    assert.deepEqual(vs.map((v) => v.tag), ['v1.0.0', 'v1.1.0'], `实际 ${vs.map((v) => v.tag).join(',')}`);
  });
  await check('版本号沿用十进制计数（v1.0.0 → v1.1.0）', () => {
    assert.equal(t1f.version, 'v1.0.0', `首版版本号应为 v1.0.0，实际 ${t1f.version}`);
    assert.equal(t2f.version, 'v1.1.0', `迭代版版本号应为 v1.1.0，实际 ${t2f.version}`);
  });

  // ---------------------------------------------------------- 真增量
  console.log('\n[3] 真增量 · LLM 看到了上一版真实代码');
  const incPrompt = promptsSeen.find((p) => p.includes('增量修改'));
  await check('迭代的 prompt 走增量通道（含基线代码）', () => {
    assert.ok(incPrompt, '应有一次调用是增量模式');
    assert.ok(incPrompt.includes('已经存在'), '应说明是修改已有项目');
  });
  await check('增量 prompt 里含上一版 home.html 的真实内容', () => {
    assert.ok(incPrompt.includes('欢迎光临'), '应含上一版正文');
    assert.ok(incPrompt.includes('咖啡店</title>'), '应含上一版标题');
  });
  await check('增量 prompt 里含上一版 styles.css 的真实内容', () => {
    assert.ok(incPrompt.includes('body{color:#333}'), '应含上一版样式');
  });
  await check('增量 prompt 里含本轮改动要求（用户原话）', () => {
    assert.ok(incPrompt.includes('咖啡店 · 新版'), '应含用户要求的新标题');
  });

  console.log('\n[4] 真增量 · 未改动文件逐字保留');
  await check('迭代产物里 styles.css 未被改动（内容逐字一致）', async () => {
    const files = await repo.filesAtTag(t2f.projectId, 'v1.1.0');
    const css = files.find((f) => f.path === 'src/pages/assets/styles.css');
    assert.ok(css, '产物应含 styles.css');
    assert.equal(css.content.toString('utf8'), CSS_V1, '未要求改动的 styles.css 必须逐字不变');
  });
  await check('迭代产物里 home.html 确实被改了', async () => {
    const files = await repo.filesAtTag(t2f.projectId, 'v1.1.0');
    const home = files.find((f) => f.path === 'src/pages/home.html');
    assert.ok(home, '产物应含 home.html');
    assert.ok(home.content.toString('utf8').includes('咖啡店 · 新版'), 'home.html 应含新标题');
  });
  await check('迭代产物保留了上一版的其它页面（没被重写掉）', async () => {
    const files = await repo.filesAtTag(t2f.projectId, 'v1.1.0');
    for (const p of ['src/pages/about.html', 'src/pages/menu.html', 'src/pages/contact.html']) {
      assert.ok(files.some((f) => f.path === p), `应保留 ${p}`);
    }
  });
  await check('两版之间 diff 只动了 home.html', async () => {
    const d = await repo.diffTags(t2f.projectId, 'v1.0.0', 'v1.1.0');
    assert.ok(d.modified.includes('src/pages/home.html'), `home.html 应为修改，实际 ${JSON.stringify(d)}`);
    assert.ok(!d.modified.includes('src/pages/assets/styles.css'), 'styles.css 不应出现在修改列表');
    assert.ok(!d.modified.includes('src/pages/about.html'), 'about.html 不应出现在修改列表');
  });

  console.log('\n[5] 两版交付包 · 仓库多版本结构');
  await check('迭代版交付包含 v1.0.0 快照 + RELEASES.md，且不含 .git', async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(t2f.packagePath));
    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    assert.ok(entries.includes('RELEASES.md'), `应含 RELEASES.md，实际：${entries.join(', ')}`);
    assert.ok(entries.some((e) => e.startsWith('versions/v1.0.0/')), `应含 v1.0.0 快照，实际：${entries.join(', ')}`);
    assert.ok(!entries.some((e) => e.includes('.git')), '交付包不应含 .git');
    const snap = await zip.file('versions/v1.0.0/src/pages/home.html').async('string');
    assert.ok(snap.includes('咖啡店</title>'), 'v1.0.0 快照应是旧标题');
  });
  await check('首版交付包含 RELEASES.md（只有一个版本）', async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(t1f.packagePath));
    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    assert.ok(entries.includes('RELEASES.md'), '应含 RELEASES.md');
    assert.ok(!entries.some((e) => e.startsWith('versions/')), '首版没有历史版本快照');
  });

  console.log('\n[6] 清理');
  await check('删除项目会清掉交付包目录', async () => {
    const res = build.deleteProject(t2f.taskId);
    assert.ok(res.ok, `删除应成功：${res.error || ''}`);
    const dir = path.dirname(t2f.packagePath);
    assert.ok(!fs.existsSync(dir), `交付包目录应被清理：${dir}`);
  });

  console.log(`\n通过 ${pass} 项，失败 ${failed} 项`);
  if (failed) {
    console.error('\n❌ 端到端回归未通过\n');
    process.exit(1);
  }
  console.log('\n✅ 端到端回归全部通过\n');
}

/** 等构建管线跑完（轮询任务状态） */
async function waitDone(taskId, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const t = build.getTask(taskId);
    if (t && ['DELIVERED', 'FAILED', 'STOPPED', 'READY_FOR_REVIEW'].includes(t.status)) return t;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`等待构建超时（${timeoutMs}ms）`);
}

main().catch((e) => {
  console.error('回归脚本异常:', e);
  process.exit(1);
});
