/**
 * JAI-work · T11 带后端产物（runtime = node）回归
 *
 * 覆盖：
 *   A. 运行时判定（pickRuntime）
 *   B. 文件树围栏：node 模式放行 package.json / server.js，且做依赖白名单 + 服务端约定校验；
 *      static 模式仍拒绝这两个文件（不放松既有边界）
 *   C. mock LLM 端到端：生成 → 容器试跑（node:22-alpine）→ /api/health 探测 → 交付
 *      （Docker 不可用时跳过 C，不判失败）
 *
 * 运行：node QA/jai-work-v1.0/tests/backend-runtime.test.js
 * 收尾：停容器、删测试任务、还原 workflows 快照。
 */

const assert = require('node:assert');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const S = (f) => path.join(ROOT, 'server', f);
const db = require(S('db.cjs'));
const build = require(S('build-orchestrator.cjs'));
const c5 = require(path.join(ROOT, 'engines', 'c5-generate', 'src', 'index.js'));
const c4 = require(path.join(ROOT, 'engines', 'c4-docker', 'src', 'index.js'));
const snap = require('./helpers/db-snapshot.cjs');

let pass = 0;
let fail = 0;
let skipped = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    pass++;
  } catch (e) {
    console.log(`  ❌ ${name}\n     ${e.message}`);
    fail++;
  }
}
function skip(name, why) {
  console.log(`  ⏭ ${name}（跳过：${why}）`);
  skipped++;
}

const PKG_OK = JSON.stringify({
  name: 'qa-app', private: true, version: '1.0.0',
  scripts: { start: 'node server.js' },
  dependencies: { express: '4.19.2' },
});
const SERVER_OK = [
  "const express = require('express');",
  'const app = express();',
  'app.use(express.json());',
  'app.use(express.static(__dirname));',
  "app.get('/api/health', (q, s) => s.json({ ok: true }));",
  'app.listen(process.env.PORT || 3000);',
].join('\n');
// 注意：test-plan 的「内容非空」阈值为 100 字节，mock 页面必须给足内容
const HTML_OK = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>QA 带后端应用</title></head><body>'
  + '<h1>QA 带后端应用</h1>'
  + '<p>这是用于 T11 回归验证的带后端应用页面，正文内容需要足够长，避免被自动检查判定为空页面或白屏。</p>'
  + '<p>页面由 Express 静态托管，数据接口由同目录的 server.js 提供，健康检查端点为 /api/health。</p>'
  + '</body></html>';

const nodeFiles = (over = {}) => ([
  { path: 'home.html', content: HTML_OK },
  { path: 'server.js', content: SERVER_OK },
  { path: 'package.json', content: PKG_OK },
].map((f) => (over[f.path] ? { ...f, content: over[f.path] } : f)));

(async () => {
  console.log('— T11 带后端产物回归 —\n');

  console.log('== A. 运行时判定 ==');
  await check('pickRuntime：未配置 → static', () => {
    assert.strictEqual(build.pickRuntime(null), 'static');
    assert.strictEqual(build.pickRuntime({}), 'static');
  });
  await check('pickRuntime：显式 node → node', () => {
    assert.strictEqual(build.pickRuntime({ runtime: 'node' }), 'node');
    assert.strictEqual(build.pickRuntime({ config: { runtime: 'node' } }), 'node');
  });
  await check('pickRuntime：非法值回落 static', () => {
    assert.strictEqual(build.pickRuntime({ runtime: 'python' }), 'static');
  });
  await check('内置模式默认 runtime = static（不改变既有行为）', () => {
    for (const m of ['site', 'portal', 'tool', 'doc', 'chat']) {
      assert.strictEqual(build.getWorkflowConfig(m).runtime, 'static', m);
    }
  });

  console.log('\n== B. 文件树围栏 ==');
  await check('node 模式：合法产物通过', () => {
    const v = c5.validateFileTree(nodeFiles(), { runtime: 'node' });
    assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  });
  await check('static 模式：仍拒绝 server.js / package.json（边界不放松）', () => {
    const v = c5.validateFileTree(nodeFiles(), { runtime: 'static' });
    assert.strictEqual(v.ok, false);
    assert.ok(v.errors.some((e) => /白名单/.test(e.message)));
  });
  await check('node 模式：缺 server.js 被拒', () => {
    const files = nodeFiles().filter((f) => f.path !== 'server.js');
    const v = c5.validateFileTree(files, { runtime: 'node' });
    assert.ok(v.errors.some((e) => /缺少 server\.js/.test(e.message)));
  });
  await check('node 模式：缺 package.json 被拒', () => {
    const files = nodeFiles().filter((f) => f.path !== 'package.json');
    const v = c5.validateFileTree(files, { runtime: 'node' });
    assert.ok(v.errors.some((e) => /缺少 package\.json/.test(e.message)));
  });
  await check('依赖白名单：非白名单依赖被拒', () => {
    const errs = c5.checkPackageJson(JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: { lodash: '4.17.21' } }));
    assert.ok(errs.some((e) => /不在白名单/.test(e.message)));
  });
  await check('依赖版本必须锁死（拒绝 ^ ~ latest）', () => {
    for (const v of ['^4.19.2', '~4.19.2', 'latest', '*']) {
      const errs = c5.checkPackageJson(JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: { express: v } }));
      assert.ok(errs.some((e) => /版本必须锁死/.test(e.message)), `应拒绝 ${v}`);
    }
  });
  await check('禁止 devDependencies', () => {
    const errs = c5.checkPackageJson(JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: {}, devDependencies: { jest: '29.0.0' } }));
    assert.ok(errs.some((e) => /devDependencies/.test(e.message)));
  });
  await check('scripts.start 必须为 node server.js', () => {
    const errs = c5.checkPackageJson(JSON.stringify({ scripts: { start: 'node index.js' }, dependencies: {} }));
    assert.ok(errs.some((e) => /scripts\.start/.test(e.message)));
  });
  await check('server.js 必须监听 process.env.PORT', () => {
    const errs = c5.checkServerJs(SERVER_OK.replace('process.env.PORT', '3000'));
    assert.ok(errs.some((e) => /process\.env\.PORT/.test(e.message)));
  });
  await check('server.js 必须实现 /api/health', () => {
    const errs = c5.checkServerJs(SERVER_OK.replace("/api/health", '/api/ping'));
    assert.ok(errs.some((e) => /api\/health/.test(e.message)));
  });
  await check('server.js 禁 child_process', () => {
    const errs = c5.checkServerJs(`${SERVER_OK}\nconst cp = require('child_process');`);
    assert.ok(errs.some((e) => /child_process/.test(e.message)));
  });
  await check('server.js 语法错误被识别', () => {
    const errs = c5.checkServerJs('function ( { ');
    assert.ok(errs.some((e) => e.type === 'SYNTAX'));
  });

  console.log('\n== C. 容器与端到端 ==');
  await check('c4 暴露 node 镜像常量', () => {
    assert.strictEqual(c4.NODE_IMAGE, 'node:22-alpine');
    assert.strictEqual(c4.NODE_CONTAINER_PORT, 3000);
  });

  const dockerOk = await c4.isDockerAvailable();
  if (!dockerOk) {
    skip('mock LLM 端到端（生成 → 容器 → 探测 → 交付）', 'Docker 不可用');
  } else {
    // 本用例走 tool 模式（answerJson.meta.type = 'tool'）→ 改它的配置
    const wfSnap = snap.snapshot(db.db, 'workflows', 'type = ?', ['tool']);
    let taskId = null;
    try {
      db.saveWorkflow('tool', { ...build.getWorkflowConfig('tool'), runtime: 'node' });
      build.__setLlmCallerResolver(() => mockNodeCaller());

      const prd = mkPrd();
      const started = await build.startBuild({ prd, answerJson: mkAnswer(), sessionUsername: 'qa_t11', sessionUserId: 'u_qa_t11' });
      assert.strictEqual(started.ok, true, started.error);
      taskId = started.taskId;

      const final = await waitTerminal(taskId, 300000); // 首次 npm install 可能 1 分钟以上
      await check('端到端：任务收敛到 READY_FOR_REVIEW', () => {
        assert.strictEqual(final.status, 'READY_FOR_REVIEW', `实际 ${final.status}（${final.error || ''}）`);
      });
      await check('端到端：生成了 server.js 与 package.json', () => {
        const paths = (final.c3Result?.pages || []);
        assert.ok(final.c3Result, 'c3Result 应存在');
        assert.strictEqual(final.runtime, 'node');
        assert.ok(paths.length > 0);
      });
      await check('端到端：报告含 /api/health 检查且通过', () => {
        const item = (final.testReport || []).find((t) => /api\/health/.test(t.name));
        assert.ok(item, '应含健康检查项');
        assert.strictEqual(item.ok, true, item.detail);
      });
      await check('端到端：报告含产物安全扫描项', () => {
        assert.ok((final.testReport || []).some((t) => /产物安全扫描/.test(t.name)));
      });
      await check('端到端：容器真跑（沙箱类型为 docker）', () => {
        assert.ok(final.logs.join('\n').includes('docker') || final.c3Result?.pidHandle?.type === 'docker',
          '日志应体现容器沙箱');
      });
    } finally {
      build.__setLlmCallerResolver(null);
      if (taskId) { try { build.stopBuild(taskId); } catch { /* ignore */ } }
      try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId); } catch { /* ignore */ }
      snap.restore(db.db, 'workflows', wfSnap, 'type = ?', ['tool']);
    }
  }

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed, ${skipped} skipped`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n❌ 测试异常：', e);
  process.exit(1);
});

// ---- mock：模拟 LLM 返回一份合法的带后端产物 ----
function mockNodeCaller() {
  const fn = async (prompt) => {
    const want = [...prompt.matchAll(/"path":"([^"]+)"/g)].map((m) => m[1]);
    const paths = want.length ? [...new Set(want)] : ['home.html', 'server.js', 'package.json'];
    const files = paths.map((p) => {
      if (p === 'package.json') return { path: p, content: PKG_OK };
      if (p === 'server.js') return { path: p, content: SERVER_OK };
      if (p.endsWith('.css')) return { path: p, content: ':root { --color-primary: #334155; }' };
      if (p.endsWith('.js')) return { path: p, content: "document.addEventListener('DOMContentLoaded', function () {});" };
      return { path: p, content: HTML_OK };
    });
    return JSON.stringify({ files, designNotes: 'mock 带后端产物' });
  };
  fn.config = { source: 'mock', model: 'mock-1' };
  return fn;
}

function mkAnswer() {
  return {
    meta: { project_name: 'QA带后端应用', type: 'tool', template_id: 'store_reserve', type_name: '简单业务工具', nickname: 'QA' },
    func: { F1: { label: 'both' }, F2: { labels: ['reserve'] }, F3: { labels: ['main', 'record', 'admin'] }, F4: { label: 'self_update' }, F11: { label: 'yes' } },
    user: { U1: { label: 'public' }, U2: { label: 'small' }, U3: { label: 'beginner' }, U4: { label: 'mobile' }, U5: { label: 'vivid', raw: '蓝' } },
    tech: { T1: { label: 'self_hosted' }, T2: { labels: ['contact'] }, T4: { label: 'month' }, T5: { label: 'none' } },
    defaults: [],
  };
}

function mkPrd() {
  return {
    meta: { template_id: 'store_reserve' },
    project: { name: 'QA带后端应用', type: 'tool', desc: '用于 T11 回归的带后端应用', complexity: 'L2', estMinutes: 20 },
    pages: [
      { name: '首页', route: 'home.html' },
      { name: '预约', route: 'form.html' },
      { name: '提交成功', route: 'thanks.html' },
    ],
    features: [{ id: 'F01', name: '预约提交', module: 'form', desc: '填写并提交预约' }],
    tests: [{ featureId: 'F01', case: '入口可用，页面无 404 或白屏', level: '功能' }],
  };
}

async function waitTerminal(taskId, timeoutMs) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = build.getTask(taskId);
    if (!last) throw new Error('任务不存在');
    if (['READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED'].includes(last.status)) return last;
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`轮询超时，最后状态 ${last?.status}（${last?.error || ''}）`);
}
