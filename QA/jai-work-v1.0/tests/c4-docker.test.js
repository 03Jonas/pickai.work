/**
 * JAI-work · T10 · 容器沙箱测试（双模式）
 * 运行：node QA/jai-work-v1.0/tests/c4-docker.test.js
 *
 * Docker 可用 → **容器真跑**：ensureImage → startContainer（nginx:alpine 只读挂载产物）→
 *              探活取回内容 → stopContainer → cleanupOrphans；
 * Docker 不可用 → 验证降级路径与接口契约（simple 回退、容错契约）。
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');

const docker = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c4-docker/src/index'));

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');

/** 起一个最小静态站并探活取回内容 */
function fetchBody(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

async function makeSite() {
  const pagesDir = path.join(os.tmpdir(), 'jai-c4-test', 'src', 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.writeFileSync(path.join(pagesDir, 'home.html'), '<!DOCTYPE html><html><body><h1>容器沙箱真跑 OK</h1></body></html>', 'utf8');
  return pagesDir;
}

async function run() {
  const avail = await docker.isDockerAvailable();
  assert.strictEqual(typeof avail, 'boolean', 'isDockerAvailable 应返回 boolean');
  console.log(`— isDockerAvailable(): ${avail} —`);

  // 1. 容错契约（两种模式都验）
  const stopRes2 = await docker.stopContainer(null);
  assert.strictEqual(stopRes2, false, 'stopContainer(null) 应返回 false');
  const badStart = await docker.startContainer({});
  assert.strictEqual(badStart.ok, false, 'startContainer 缺 workdir 应 {ok:false}');
  assert.ok(badStart.error, '应带 error 信息');
  console.log('✅ 参数校验与容错契约通过');

  const pagesDir = await makeSite();

  if (avail) {
    // ---- 容器真跑（T10 验证）----
    console.log('— Docker 可用：容器真跑验证 —');

    // 起容器（nginx:alpine 只读挂载）
    const c = await docker.startContainer({ workdir: pagesDir, projectId: 'test-t10' });
    assert.strictEqual(c.ok, true, `容器应能启动：${c.error || ''}`);
    assert.ok(c.port, '应返回端口');
    assert.ok(c.pidHandle, '应返回容器句柄');
    console.log(`✅ 容器启动：${c.pidHandle.name || 'container'} @ port ${c.port}`);

    // 探活：先 /home.html 再 /（nginx 默认首页行为）
    let body = '';
    for (const p of ['/home.html', '/']) {
      try { body = await fetchBody(`http://127.0.0.1:${c.port}${p}`); if (body.includes('容器沙箱真跑')) break; } catch { /* 轮询重试 */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(body.includes('容器沙箱真跑'), '容器应能只读服务产物内容');
    console.log('✅ 容器探活：产物内容经 nginx 正确返回（只读挂载）');

    // 停止 + 幂等
    const stopped = await docker.stopContainer(c.pidHandle);
    assert.strictEqual(stopped, true, 'stopContainer 应返回 true');
    console.log('✅ 容器停止成功');

    // 孤儿清理：应能运行（数量可为 0）
    const orphans = await docker.cleanupOrphans();
    assert.strictEqual(typeof orphans, 'number', 'cleanupOrphans 应返回数字');
    console.log(`✅ cleanupOrphans 运行通过（清理 ${orphans} 个）`);
    console.log('\n🎉 C4 容器沙箱【真跑】验证全部通过（T10 完成）');
  } else {
    // ---- 无 Docker：回退路径验证（原逻辑保留）----
    console.log('— Docker 不可用：验证降级路径 —');
    const orphans = await docker.cleanupOrphans();
    assert.strictEqual(orphans, 0, '无 Docker 时 cleanupOrphans 应返回 0');
    console.log('✅ cleanupOrphans 容错通过');

    const { startServer, stopServer } = require(path.join(ROOT, 'engines/c3-build/src/sandbox'));
    const server = await startServer({ workdir: pagesDir });
    const body = await fetchBody(`http://127.0.0.1:${server.port}/home.html`);
    assert.ok(body.includes('容器沙箱真跑'), '回退沙箱应能服务产物');
    stopServer(server.pidHandle);
    console.log('✅ 回退路径通过：简式沙箱正常服务');
    console.log('\n🎉 C4 降级路径验证全部通过（容器真跑待 Docker 就绪）');
  }

  fs.rmSync(path.join(os.tmpdir(), 'jai-c4-test'), { recursive: true, force: true });
}

run()
  .then(() => process.exit(0)) // 显式退出：句柄/定时器会让事件循环不结束
  .catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
