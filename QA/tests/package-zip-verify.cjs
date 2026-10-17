/**
 * pickai.work · 交付包打包回归（C6 · zip 生成）
 * 运行：node QA/tests/package-zip-verify.cjs
 *
 * 背景（2026-10-17）：旧实现「Windows 走 PowerShell Compress-Archive、Linux/macOS 走系统 `zip` 命令」
 * → 容器基镜像（node:22-alpine）与最小化 Ubuntu **不带 zip 二进制** → `spawn zip ENOENT`，
 * 交付包直接生不出来（且 alpine 里连 apt 都没有，`apt install zip` 治不了）。
 * 已改为**纯 JS（jszip）**。本脚本锁死这条口径，防回退：
 *   ① runPackage 全程**不 spawn 任何子进程**（hook child_process.spawn 计数，必须为 0）；
 *   ② 产物是标准 zip：jszip 能解 + Windows Expand-Archive 也能解（win32 下实测第三方解包器）；
 *   ③ 内容与源目录一致（中文文件名、二进制文件不被转码）；
 *   ④ fileCount 与 zip 条目数一致；pkgDir 中间目录已清理。
 *
 * ⚠️ 必须在 require 业务模块**之前**设 JAI_DATA_DIR（否则会写真实 server/data/jai-work.db）。
 */

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-zip-verify-'));
process.env.JAI_DATA_DIR = path.join(TMP, 'data'); // ⚠️ 先于 require 业务模块

// ---- hook child_process.spawn：任何子进程调用都记账（用于断言「零外部命令」）----
const cp = require('node:child_process');
const realSpawn = cp.spawn;
const spawned = [];
cp.spawn = function patchedSpawn(cmd, ...rest) {
  spawned.push(String(cmd));
  return realSpawn.call(this, cmd, ...rest);
};

const orch = require(path.join(__dirname, '..', '..', 'server', 'build-orchestrator.cjs'));

const JSZip = (() => {
  for (const r of [path.join(__dirname, '..', '..', 'node_modules'), path.join(__dirname, '..', '..', 'server', 'node_modules')]) {
    try { return require(path.join(r, 'jszip')); } catch { /* 试下一个 */ }
  }
  return require('jszip');
})();

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 2048 }, (_, i) => (i * 37) % 256)),
]);
const CN_ASSET = 'src/pages/assets/中文图片.png';
const HOME_HTML = '<!doctype html><html lang="zh-CN"><body><h1>打包回归站</h1></body></html>';

/** 造源目录：workdir 的同级即 pkgDir（与 runPackage 约定一致） */
function makeWorkdir() {
  const workdir = path.join(TMP, 'src-workdir');
  const files = {
    'src/pages/home.html': HOME_HTML,
    'src/pages/assets/styles.css': 'body{font-family:system-ui}',
    'src/pages/assets/app.js': 'console.log("打包回归站");',
    'package.json': '{"name":"zip-verify","private":true}',
    'README.md': '# 打包回归站\n\n用于验证交付包生成。\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    const fp = path.join(workdir, rel);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, content, 'utf8');
  }
  const png = path.join(workdir, CN_ASSET);
  fs.mkdirSync(path.dirname(png), { recursive: true });
  fs.writeFileSync(png, PNG_BYTES);
  fs.mkdirSync(path.join(workdir, 'src', 'empty-dir'), { recursive: true }); // 空目录：不应产生条目
  // 期望文件数 = 上面 5 个 + 中文名 png + runPackage 自己写的 DEPLOY.md
  return { workdir, fileCount: Object.keys(files).length + 2 };
}

async function extractWithPowerShell(zipPath, dest) {
  fs.mkdirSync(dest, { recursive: true });
  await new Promise((resolve, reject) => {
    const proc = realSpawn('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -Path '${zipPath}' -DestinationPath '${dest}' -Force`,
    ], { stdio: 'pipe' });
    const timer = setTimeout(() => { try { proc.kill(); } catch { /* 已退出 */ } reject(new Error('Expand-Archive 超时（30s）')); }, 30000);
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`Expand-Archive 退出码 ${code}`)); });
  });
}

async function run() {
  console.log('— 交付包打包回归（纯 JS zip）—');
  const { workdir, fileCount } = makeWorkdir();
  const taskId = 't_zip_verify_01';

  const pkg = await orch.runPackage({
    c3Result: { workdir, previewUrl: 'http://127.0.0.1:3001', buildMs: 123 },
    projectName: '打包回归站',
    version: 'v9.9.9',
    testReport: [{ name: 'home.html HTTP 200', ok: true, detail: 'status 200' }],
    taskId,
  });

  // ① 零子进程：不再依赖 zip / powershell / 任何外部二进制
  assert.strictEqual(spawned.length, 0, `runPackage 不应 spawn 任何子进程，实际：${spawned.join(', ')}`);
  console.log('✅ 打包全程零子进程（不依赖系统 zip / PowerShell）');

  // ② zip 存在 + 标准 ZIP 头 + 命名
  assert.ok(fs.existsSync(pkg.path), `zip 应存在: ${pkg.path}`);
  assert.strictEqual(pkg.fileName, '打包回归站 v9.9.9.zip', `交付包命名应为「<项目名> <版本>.zip」，实际 ${pkg.fileName}`);
  const head = fs.readFileSync(pkg.path).subarray(0, 4);
  assert.deepStrictEqual([...head], [0x50, 0x4b, 0x03, 0x04], 'zip 应有 PK\\x03\\x04 头（真 zip，非占位）');
  console.log(`✅ 真 zip 已生成：${pkg.fileName}（${pkg.sizeKB} KB，${pkg.fileCount} 文件）`);

  // ③ 条目数与 fileCount 一致 + 空目录不产生条目
  const zip = await JSZip.loadAsync(fs.readFileSync(pkg.path));
  const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  assert.strictEqual(pkg.fileCount, fileCount, `fileCount 应为 ${fileCount}，实际 ${pkg.fileCount}`);
  assert.strictEqual(entries.length, fileCount, `zip 条目数应为 ${fileCount}，实际 ${entries.length}`);
  for (const need of ['src/pages/home.html', 'src/pages/assets/styles.css', 'DEPLOY.md', 'package.json', 'README.md']) {
    assert.ok(entries.includes(need), `zip 应含条目 ${need}`);
  }
  console.log('✅ zip 条目数与文件数一致（fileCount 口径未破）');

  // ④ 内容一致：文本 + 二进制 + **中文文件名**
  assert.strictEqual(await zip.file('src/pages/home.html').async('string'), HOME_HTML, 'home.html 内容应逐字一致');
  assert.ok(entries.includes(CN_ASSET), `中文文件名条目应为 UTF-8 无损：期望 ${CN_ASSET}，实际 ${entries.filter((n) => /pages\/assets/.test(n)).join(' / ')}`);
  const pngInZip = await zip.file(CN_ASSET).async('nodebuffer');
  assert.ok(pngInZip.equals(PNG_BYTES), '二进制文件（png）应逐字节一致（未被转码）');
  const dep = await zip.file('DEPLOY.md').async('string');
  assert.ok(dep.includes('# 打包回归站 · 交付说明') && dep.includes('## 部署') && dep.includes('home.html HTTP 200'), 'DEPLOY.md 应含标题 + 部署章节 + 测试报告');
  console.log('✅ 内容一致：文本 / 二进制 / 中文文件名（UTF-8）全部无损');

  // ⑤ 第三方解包器兼容（Windows Expand-Archive；非 win32 跳过）
  if (process.platform === 'win32') {
    const dest = path.join(TMP, 'unzip-powershell');
    await extractWithPowerShell(pkg.path, dest);
    for (const rel of ['src/pages/home.html', 'DEPLOY.md', 'package.json', CN_ASSET]) {
      assert.ok(fs.existsSync(path.join(dest, rel)), `Expand-Archive 解压后应含 ${rel}`);
    }
    assert.ok(fs.readFileSync(path.join(dest, CN_ASSET)).equals(PNG_BYTES), 'Expand-Archive 解出的中文名文件应与源字节一致');
    console.log('✅ Windows Expand-Archive 可正常解包（含中文文件名条目）');
  } else {
    console.log('➖ 非 Windows，跳过 Expand-Archive 兼容性校验');
  }

  // ⑥ 中间目录已清理
  assert.ok(!fs.existsSync(pkg.pkgDir), `pkgDir 中间目录应已清理: ${pkg.pkgDir}`);
  console.log('✅ 中间目录已清理（不留垃圾）');

  // 临时目录清理为 best-effort：SQLite 句柄在进程内未关，Windows 下 rm 可能 EBUSY（不影响结论）
  try { fs.rmSync(TMP, { recursive: true, force: true }); }
  catch { console.log(`➖ 临时目录残留（SQLite 句柄占用，可手动删）：${TMP}`); }
  console.log('\n🎉 打包回归全部通过（纯 JS zip · 跨平台同一条路径）');
}

run().catch((e) => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略 */ }
  console.error('❌ 打包回归失败:', e.message);
  console.error(e.stack);
  process.exit(1);
});
