/**
 * JAI-work · T10 · 容器沙箱冒烟测试（本机无 Docker → 验证回退路径与接口契约）
 * 运行：node QA/jai-work-v1.0/tests/c4-docker.test.js
 *
 * 覆盖：
 * 1. isDockerAvailable()：本机无 Docker 应返回 false（接口契约：boolean 而非抛错）
 * 2. stopContainer(非法句柄)：应安全返回 false（容错，不抛）
 * 3. cleanupOrphans()：无 Docker 应返回 0（容错）
 * 4. startSandboxFor 回退：Docker 不可用 → 简式沙箱可用（真起一个静态 server 验证探活）
 * 5. 语法/契约检查：startContainer 缺参 → {ok:false, error}
 *
 * ⚠️ 容器真跑验证待 T9 Docker 就绪（见 c4-docker/src/index.js 底部注释）。
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const docker = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c4-docker/src/index'));

async function run() {
  console.log('— 开始 C4 容器沙箱冒烟测试（无 Docker 环境）—');

  // 1. isDockerAvailable
  const avail = await docker.isDockerAvailable();
  assert.strictEqual(typeof avail, 'boolean', 'isDockerAvailable 应返回 boolean');
  console.log(`✅ isDockerAvailable(): ${avail}（本机预期 false）`);

  // 2/3. 容错接口
  const stopRes = await docker.stopContainer({ name: 'jai-c4-not-exist' });
  assert.strictEqual(stopRes, false, 'stopContainer 不存在的容器应返回 false');
  const stopRes2 = await docker.stopContainer(null);
  assert.strictEqual(stopRes2, false, 'stopContainer(null) 应返回 false');
  const orphans = await docker.cleanupOrphans();
  assert.strictEqual(orphans, 0, '无 Docker 时 cleanupOrphans 应返回 0');
  console.log('✅ stopContainer/cleanupOrphans 容错契约通过');

  // 5. startContainer 缺参
  const badStart = await docker.startContainer({});
  assert.strictEqual(badStart.ok, false, 'startContainer 缺 workdir 应 {ok:false}');
  assert.ok(badStart.error, '应带 error 信息');
  console.log('✅ startContainer 参数校验通过');

  // 4. 回退路径：模拟编排器 startSandboxFor 的核心逻辑（Docker 不可用 → 简式沙箱）
  if (avail === false) {
    // 造一个最小静态站
    const pagesDir = path.join(os.tmpdir(), 'jai-c4-test', 'src', 'pages');
    fs.mkdirSync(pagesDir, { recursive: true });
    fs.writeFileSync(path.join(pagesDir, 'home.html'), '<!DOCTYPE html><html><body>回退测试</body></html>', 'utf8');

    // 编排器 startSandboxFor 逻辑内联（同款判断链）
    let used = 'docker';
    let server;
    if (!(await docker.isDockerAvailable())) {
      used = 'simple';
      const { startServer } = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/sandbox'));
      server = await startServer({ workdir: pagesDir });
    } else {
      const c = await docker.startContainer({ workdir: pagesDir, projectId: 'test-fallback' });
      assert.ok(c.ok, 'Docker 可用时容器应能启动（本机不应走到这）');
      used = 'docker';
      server = { port: c.port, pidHandle: c.pidHandle };
    }
    assert.strictEqual(used, 'simple', '无 Docker 应回退简式沙箱');

    // 探活
    const http = require('node:http');
    const body = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${server.port}/home.html`, (res) => {
        let d = '';
        res.on('data', (c) => { d += c; });
        res.on('end', () => resolve(d));
      }).on('error', reject);
    });
    assert.ok(body.includes('回退测试'), '回退沙箱应能服务产物');
    console.log(`✅ 回退路径通过：简式沙箱正常服务（port ${server.port}）`);

    // 清理
    const { stopServer } = require(path.join(__dirname, '../../../jai-work-v1.0/engines/c3-build/src/sandbox'));
    stopServer(server.pidHandle);
    fs.rmSync(path.join(os.tmpdir(), 'jai-c4-test'), { recursive: true, force: true });
  }

  console.log('\n🎉 C4 容器沙箱冒烟测试全部通过（回退路径；容器真跑待 T9 Docker 就绪）');
}

run()
  .then(() => process.exit(0)) // 显式退出：简式沙箱回退路径的句柄/定时器会让事件循环不结束
  .catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
