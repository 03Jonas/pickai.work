/**
 * JAI-work · S1.3 · C6 打包升级冒烟测试
 * 场景：构造 PRD → C3 build → orchestrator.runPackage → 验证真 zip 交付包
 * 运行：node QA/c6-package.test.js
 *
 * 验证项：
 * 1. zip 文件实际生成（非占位）
 * 2. zip 内含 src/pages/home.html + DEPLOY.md + package.json
 * 3. zip 内 home.html 含注入的站名（数据完整性）
 * 4. zip 内 DEPLOY.md 含部署说明 + 测试报告
 * 5. zip 大小合理（> 1KB）且 fileCount 正确
 *
 * 解压用 PowerShell Expand-Archive（Windows native 工具，接受任意路径分隔符），
 * 不用 unzip 因为 Git Bash 自带 unzip 对反斜杠路径不稳定
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process'); // eslint-disable-line — B-114 后不再用 spawnSync 跑 powershell，保留 import 仅为兼容

const c3 = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/index'));
const orch = require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));

/** 解压 zip 到临时目录，返回解压目录路径（PowerShell Expand-Archive；
 *  B-114：改异步 spawn——spawnSync 在部分 node runtime 下对任意 exe 稳定 EBUSY） */
async function extractZip(zipPath) {
  const { spawn } = require('node:child_process');
  const dest = path.join(os.tmpdir(), `c6-extract-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dest, { recursive: true });
  await new Promise((resolve, reject) => {
    const proc = spawn('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -Path '${zipPath}' -DestinationPath '${dest}' -Force`,
    ], { stdio: 'pipe' });
    const timer = setTimeout(() => { try { proc.kill(); } catch { /* 已退出 */ } reject(new Error('Expand-Archive 超时（30s）')); }, 30000);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`Expand-Archive 退出码 ${code}`)); });
  });
  return dest;
}

const prd = {
  project: {
    name: 'C6 打包测试站',
    desc: '验证真 zip 交付包能正常生成与解压',
    type: 'site',
    template_id: 'site_landing',
    complexity: 'L1',
    estMinutes: 5,
  },
  pages: [
    { id: 'home', name: '首页', route: 'home.html' },
    { id: 'about', name: '关于', route: 'about.html' },
    { id: 'contact', name: '联系', route: 'contact.html' },
  ],
  features: [
    { id: 'F01', label: '品牌官网', module: 'site.showcase', desc: '产品介绍 + 卖点 + 联系' },
  ],
  dataModel: [],
  auth: { login: false, admin: false },
  security: { level: 'basic' },
  tests: [],
  defaults: [],
  meta: { from: { projectId: 'p_test_c6_01' }, version: 'v1.0.test', locked: true },
};

const answerJson = {
  meta: { project_name: 'C6 打包测试站', type: 'site' },
  user: { U1: { label: 'display', raw: '展示' }, U5: { label: 'vivid' } },
  func: { F1: { label: 'display' } },
  tech: { T1: { label: 'self_hosted' } },
};

const testReport = [
  { name: 'home.html HTTP 200', ok: true, detail: 'status 200' },
  { name: 'styles.css HTTP 200', ok: true, detail: 'status 200' },
  { name: 'home 含站名', ok: true, detail: '已注入站名 C6 打包测试站' },
];

async function run() {
  console.log('— 开始 C6 打包升级冒烟测试 —');

  // 1) C3 build 拿 c3Result
  const r = await c3.build({ prd, answerJson });
  assert.strictEqual(r.ok, true, `build 应成功: ${r.error}`);
  console.log(`✅ build 成功: workdir=${r.workdir}`);

  // 2) runPackage
  const taskId = 't_c6_test_01';
  const pkg = await orch.runPackage({
    c3Result: r,
    projectName: prd.project.name,
    testReport,
    taskId,
  });
  console.log(`   zip: ${pkg.path}`);
  console.log(`   size: ${pkg.sizeKB} KB, files: ${pkg.fileCount}`);

  // 3) zip 文件存在 + 大小合理
  assert.ok(fs.existsSync(pkg.path), 'zip 文件应存在');
  const zipSize = fs.statSync(pkg.path).size;
  assert.ok(zipSize > 1024, `zip 大小应 > 1KB，实际 ${zipSize} 字节`);
  console.log('✅ zip 文件存在且大小合理（> 1KB）');

  // 4) 解压 zip 验证内容（PowerShell Expand-Archive 跨平台分隔符兼容）
  const extracted = await extractZip(pkg.path);
  const requiredFiles = [
    'src/pages/home.html',
    'src/pages/assets/styles.css',
    'DEPLOY.md',
    'package.json',
  ];
  for (const rel of requiredFiles) {
    const fp = path.join(extracted, rel);
    assert.ok(fs.existsSync(fp), `zip 内应含 ${rel}（实际路径 ${fp}）`);
  }
  console.log('✅ zip 解压后含 home.html / styles.css / DEPLOY.md / package.json');

  // 5) 验证 home.html 含站名
  const homeInZip = fs.readFileSync(path.join(extracted, 'src/pages/home.html'), 'utf8');
  assert.ok(homeInZip.includes('C6 打包测试站'), 'zip 内 home.html 应含注入的站名');
  console.log('✅ zip 内 home.html 含站名（数据完整性）');

  // 6) 验证 DEPLOY.md 含部署说明 + 测试报告
  const deployInZip = fs.readFileSync(path.join(extracted, 'DEPLOY.md'), 'utf8');
  assert.ok(deployInZip.includes('# C6 打包测试站 · 交付说明'), 'DEPLOY.md 应含项目标题');
  assert.ok(deployInZip.includes('## 部署'), 'DEPLOY.md 应含部署章节');
  assert.ok(deployInZip.includes('home.html HTTP 200'), 'DEPLOY.md 应含测试报告');
  assert.ok(deployInZip.includes('由 JAI-work 自动生成'), 'DEPLOY.md 应含生成时间戳');
  console.log('✅ DEPLOY.md 含部署说明 + 测试报告 + 生成时间戳');

  // 清理解压目录
  fs.rmSync(extracted, { recursive: true, force: true });

  // 7) 验证 fileCount 合理（site 脚手架约 12-15 文件：5 HTML + 3-4 CSS/JS/MD/JSON）
  assert.ok(pkg.fileCount >= 8, `fileCount 应 >= 8，实际 ${pkg.fileCount}`);
  console.log(`✅ fileCount 合理（${pkg.fileCount} 个文件）`);

  // 8) 验证 pkgDir 中间目录已清理（不留垃圾）
  assert.ok(!fs.existsSync(pkg.pkgDir), 'pkgDir 中间目录应已清理');
  console.log('✅ 中间目录已清理（不留垃圾）');

  // 9) 停止沙箱
  c3.stopServer(r.pidHandle);
  console.log('✅ 沙箱已停止');

  console.log('\n🎉 C6 打包升级冒烟测试全部通过');
  console.log(`   交付包: ${pkg.path}`);
  console.log(`   用户拿到这个 zip 即可部署：解压 → 上传 src/pages/ 到任意静态服务器`);
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
