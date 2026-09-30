/**
 * JAI-work · 产物演示账号凭据规则测试（2026-09-30 新增规则）
 * 运行：node QA/jai-work-v1.0/tests/gen-credentials.test.js
 *
 * 规则（规范源：docs/jai-work-v1.0/02-原型说明/JAI-work-流程内核v1.md §3.3）：
 *   用户生成的项目若涉及账号体系 → 演示账号用户名固定 admin，
 *   密码必须是平台下发的「随机 8 位」（大小写字母 + 数字，剔除易混字符 0/O/o/1/l/I），
 *   严禁弱口令、严禁 LLM 自编密码；密码随交付说明 DEPLOY.md 与界面展示。
 *
 * 覆盖：
 * 1. makeCredentials 规格：8 位 / 三类字符齐全 / 无易混字符 / username=admin / 批量不重复
 * 2. credentialRule 文本：含用户名与密码、含弱口令禁令；无凭据时返回 null
 * 3. detectCredentialUse：命中 / 未命中
 * 4. 集成（mock LLM）：密码确实被注入 prompt → 产物含该密码 → task.credentials 落库 → DEPLOY.md 记录
 * 5. 集成（mock LLM，产物无账号）：不产生 credentials、DEPLOY.md 无「演示账号」段
 *
 * 注意：会真实落库（db.cjs 直连）；只清理本测试创建的任务行，绝不动其他数据。
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

process.env.JAI_DEMO_DELAY = '0'; // 必须在 require 前设置（模块加载时求值）
const c5 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c5-generate/src/index'));
const build = require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));
const dbPath = path.join(__dirname, '../../../jai-work-v1.0/server/data/jai-work.db');

const OK_CSS = ':root{--color-primary:#1E40AF;}body{margin:0;font-family:sans-serif;}';
/** 内容够长避免被判「白屏」，并留出插入登录块的挂点 */
const OK_HTML = (title, extra = '') => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${title}</title><link rel="stylesheet" href="assets/styles.css"></head><body><nav><a href="home.html">首页</a></nav><h1>${title}</h1><p>这是一段足够长的正文内容，用于通过内容完整性检查，避免被判为空页面。这是一段足够长的正文内容，用于通过内容完整性检查。</p>${extra}<script src="assets/main.js"></script></body></html>`;

function sitePrd(name, projectId) {
  return {
    project: { name, desc: '测试站点', type: 'site', complexity: 'L1' },
    pages: [{ id: 'home', name: '首页', route: 'home.html' }],
    features: [{ id: 'showcase', label: '案例展示', module: 'site.showcase', desc: '展示' }],
    dataModel: [], auth: { login: false, admin: false }, security: { level: 'basic' },
    tests: [], defaults: [],
    meta: { from: { projectId }, version: 'v1.0.test', locked: true },
  };
}

async function waitTerminal(taskId, timeoutMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const t = build.getTask(taskId);
    if (!t) throw new Error('任务丢失');
    if (['READY_FOR_REVIEW', 'FAILED', 'STOPPED', 'DELIVERED'].includes(t.status)) return t;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('等待任务终态超时');
}

/** 解压 zip（PowerShell Expand-Archive；B-114：禁用 spawnSync） */
async function extractZip(zipPath) {
  const dest = path.join(os.tmpdir(), `cred-extract-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dest, { recursive: true });
  await new Promise((resolve, reject) => {
    const proc = spawn('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -Path '${zipPath}' -DestinationPath '${dest}' -Force`,
    ], { stdio: 'pipe' });
    const timer = setTimeout(() => { try { proc.kill(); } catch { /* 已退出 */ } reject(new Error('Expand-Archive 超时')); }, 30000);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`Expand-Archive 退出码 ${code}`)); });
  });
  return dest;
}

async function run() {
  console.log('— 开始产物演示账号凭据规则测试 —');
  const createdTaskIds = [];

  // ===== 1. makeCredentials 规格 =====
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const c = c5.makeCredentials();
    assert.strictEqual(c.username, 'admin', '用户名必须固定 admin');
    assert.strictEqual(c.password.length, 8, `密码必须 8 位，实际 ${c.password}`);
    assert.ok(/[A-Z]/.test(c.password), `密码需含大写字母：${c.password}`);
    assert.ok(/[a-z]/.test(c.password), `密码需含小写字母：${c.password}`);
    assert.ok(/[0-9]/.test(c.password), `密码需含数字：${c.password}`);
    assert.ok(!/[0Oo1lI]/.test(c.password), `密码不得含易混字符：${c.password}`);
    seen.add(c.password);
  }
  assert.strictEqual(seen.size, 1000, `1000 次生成不应重复，实际去重 ${seen.size}`);
  console.log('✅ makeCredentials：1000 次生成全部合规（8 位 / 三类字符 / 无易混字符 / 不重复）');

  // ===== 2. credentialRule =====
  const rule = c5.credentialRule({ username: 'admin', password: 'Ab3xY9pQ' });
  assert.ok(rule.includes('admin'), '规则文本应含用户名');
  assert.ok(rule.includes('Ab3xY9pQ'), '规则文本应含下发的密码');
  assert.ok(/123456/.test(rule) && /禁止/.test(rule), '规则文本应含弱口令禁令');
  assert.strictEqual(c5.credentialRule(null), null, '无凭据时应返回 null（不注入规则）');
  assert.strictEqual(c5.credentialRule({ username: 'admin' }), null, '缺密码时应返回 null');
  console.log('✅ credentialRule：含用户名/密码/弱口令禁令；无凭据时返回 null');

  // ===== 3. detectCredentialUse =====
  const cred = { username: 'admin', password: 'Zq4mW8kR' };
  assert.strictEqual(c5.detectCredentialUse([{ path: 'login.html', content: '<input value="Zq4mW8kR">' }], cred), true, '含密码应命中');
  assert.strictEqual(c5.detectCredentialUse([{ path: 'home.html', content: '没有任何凭据' }], cred), false, '不含密码不应命中');
  assert.strictEqual(c5.detectCredentialUse([], cred), false, '空文件树不应命中');
  assert.strictEqual(c5.detectCredentialUse([{ path: 'a.html', content: 'Zq4mW8kR' }], null), false, '无凭据应返回 false');
  console.log('✅ detectCredentialUse：命中/未命中/空树/无凭据 4 组用例通过');

  // ===== 4. 集成场景 A：产物含账号体系 → 注入 + 命中 + 落库 + 交付说明 =====
  console.log('\n— 场景 A：产物含登录 → 演示账号规则生效 —');
  const promptsSeen = [];
  build.__setLlmCallerResolver(() => {
    const fn = async (prompt) => {
      promptsSeen.push(prompt || '');
      const m = /密码必须使用 ([A-Za-z0-9]{8})/.exec(prompt || '');
      const pwd = m ? m[1] : null;
      const pm = /生成静态页面【(.+?\.html)】/.exec(prompt || '');
      if (pm) return JSON.stringify({ files: [{ path: pm[1], content: OK_HTML(pm[1]) }] });
      // 锚点：styles.css + home.html，首页里放一个登录表单（模拟「后台管理」类产物）
      const login = pwd
        ? `<section id="admin-login"><h2>后台管理登录</h2><form><input name="username" value="admin"><input type="password" name="password" value="${pwd}"><button>登录</button></form></section>`
        : '';
      return JSON.stringify({
        files: [{ path: 'assets/styles.css', content: OK_CSS }, { path: 'home.html', content: OK_HTML('AI首页', login) }],
        designNotes: '凭据测试',
      });
    };
    fn.config = { source: 'mock', model: 'mock-cred' };
    return fn;
  });
  const rA = await build.startBuild({ prd: sitePrd('凭据测试A', 'p_test_cred_a'), answerJson: { user: { U5: { label: 'business' } }, func: {}, tech: {} } });
  assert.ok(rA.ok, `startBuild 应成功: ${rA.error}`);
  createdTaskIds.push(rA.taskId);
  const tA = await waitTerminal(rA.taskId);
  build.stopBuild(rA.taskId);
  assert.strictEqual(tA.status, 'READY_FOR_REVIEW', `场景 A 应交付，实际 ${tA.status} / err=${tA.error}`);

  // 4.1 规则确实注入了 prompt（锚点调用 + 逐页调用都要带）
  assert.ok(promptsSeen.length >= 2, 'mock 应收到多次调用');
  assert.ok(promptsSeen.every((p) => /密码必须使用 [A-Za-z0-9]{8}/.test(p)), '每次生成调用的 prompt 都应含凭据规则');
  assert.ok(promptsSeen.every((p) => /用户名固定为 admin/.test(p)), 'prompt 应含「用户名固定为 admin」');

  // 4.2 凭据落库（含在 getTask 返回里，供前端展示）
  assert.ok(tA.credentials, '产物用到密码时应有 task.credentials');
  assert.strictEqual(tA.credentials.username, 'admin', 'credentials.username 应为 admin');
  assert.strictEqual(tA.credentials.password.length, 8, 'credentials.password 应为 8 位');
  assert.strictEqual(tA.credentials.password, promptsSeen[0].match(/密码必须使用 ([A-Za-z0-9]{8})/)[1], '落库密码应与注入 prompt 的一致');

  // 4.3 产物文件里确实用了这个密码（可追溯，不是空记录）
  const homePath = path.join(tA.c3Result.workdir, 'src', 'pages', 'home.html');
  assert.ok(fs.readFileSync(homePath, 'utf8').includes(tA.credentials.password), '产物 home.html 应使用下发的密码');

  // 4.4 交付包 DEPLOY.md 记录账号（用户拿得到）
  assert.ok(tA.packagePath && fs.existsSync(tA.packagePath), '交付 zip 应已生成');
  const dirA = await extractZip(tA.packagePath);
  const mdA = fs.readFileSync(path.join(dirA, 'DEPLOY.md'), 'utf8');
  assert.ok(/## 演示账号/.test(mdA), 'DEPLOY.md 应含「演示账号」段');
  assert.ok(mdA.includes(tA.credentials.password), 'DEPLOY.md 应写明密码');
  assert.ok(/admin/.test(mdA), 'DEPLOY.md 应写明用户名');
  console.log(`✅ 场景 A 通过：prompt 注入 → 产物命中 → credentials 落库（admin / ${tA.credentials.password}）→ DEPLOY.md 记录`);

  // ===== 5. 集成场景 B：产物无账号体系 → 不展示、不记录 =====
  console.log('\n— 场景 B：产物无账号 → 不产生演示账号信息 —');
  build.__setLlmCallerResolver(() => {
    const fn = async (prompt) => {
      const pm = /生成静态页面【(.+?\.html)】/.exec(prompt || '');
      if (pm) return JSON.stringify({ files: [{ path: pm[1], content: OK_HTML(pm[1]) }] });
      return JSON.stringify({ files: [{ path: 'assets/styles.css', content: OK_CSS }, { path: 'home.html', content: OK_HTML('纯静态首页') }], designNotes: '无账号' });
    };
    fn.config = { source: 'mock', model: 'mock-cred' };
    return fn;
  });
  const rB = await build.startBuild({ prd: sitePrd('凭据测试B', 'p_test_cred_b'), answerJson: { user: { U5: { label: 'business' } }, func: {}, tech: {} } });
  assert.ok(rB.ok, `startBuild 应成功: ${rB.error}`);
  createdTaskIds.push(rB.taskId);
  const tB = await waitTerminal(rB.taskId);
  build.stopBuild(rB.taskId);
  assert.strictEqual(tB.status, 'READY_FOR_REVIEW', `场景 B 应交付，实际 ${tB.status} / err=${tB.error}`);
  assert.ok(!tB.credentials, '产物未使用密码时不应产生 credentials（不留无用信息）');
  assert.ok(!('draftCredentials' in tB), 'getTask 不应外发内部中间态 draftCredentials');
  const dirB = await extractZip(tB.packagePath);
  const mdB = fs.readFileSync(path.join(dirB, 'DEPLOY.md'), 'utf8');
  assert.ok(!/演示账号/.test(mdB), '无账号产物不应出现「演示账号」段');
  console.log('✅ 场景 B 通过：无账号产物 → 无 credentials、DEPLOY.md 无演示账号段、内部态不外发');

  // ===== 清理（只删本测试创建的任务行）=====
  const conn = new DatabaseSync(dbPath);
  const stmt = conn.prepare('DELETE FROM tasks WHERE id = ?');
  for (const id of createdTaskIds) stmt.run(id);
  conn.close();
  build.__setLlmCallerResolver(null); // 复位注入点

  console.log('\n🎉 产物演示账号凭据规则测试全部通过');
}

run().catch((e) => {
  try { build.__setLlmCallerResolver(null); } catch { /* 忽略 */ }
  console.error('❌ 测试失败:', e.message);
  console.error(e.stack);
  process.exit(1);
});
