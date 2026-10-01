/**
 * QA · 产出物框架 · 端到端管线（mock LLM）
 * 运行：node QA/jai-work-v1.0/tests/artifact-pipeline.test.js
 *
 * 验证「配置驱动」真的通到了管线末端（设计文档 §7.4 / §九 T2 验收）：
 *  · 工作流 outputs=['md'] → 任务 artifact=md → 生成 md → **单文件直接交付（不打包）**
 *  · 工作流 outputs=['code'] → 任务 artifact=code → 生成多文件 → **打包 zip**
 *  · json 产出物输出坏 JSON → 修复循环 → 烧满后 FAILED（GEN_FAILED）
 *
 * 注意：真实落库（db.cjs 直连），测试后清理任务行并还原 workflows 存档。
 */
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');

process.env.JAI_DEMO_DELAY = '0'; // 必须在 require 前设置（模块加载时求值）
const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
const build = require(path.join(SERVER, 'build-orchestrator.cjs'));
const db = require(path.join(SERVER, 'db.cjs'));

let passed = 0;
async function ok(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

/** 轮询任务到终态 */
async function waitTerminal(taskId, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const t = build.getTask(taskId);
    if (!t) throw new Error('任务丢失');
    if (['READY_FOR_REVIEW', 'FAILED', 'STOPPED', 'DELIVERED'].includes(t.status)) return t;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('等待任务终态超时');
}

/** 造一个「指定产出物」的演示工作流，返回 key */
function mkMode(suffix, outputs) {
  const key = `tdemo-${suffix}`;
  db.saveWorkflow(key, build.normalizeWorkflowConfig(key, {
    v: 3, baseMode: 'site', status: 'active', outputs,
    input: { kind: 'material', accept: ['.xlsx'] },
    meta: { name: `产出物演示 ${suffix}` },
  }));
  return key;
}

function mkPrd(name, key, projectId) {
  return {
    project: { name, desc: '产出物框架测试', type: key, complexity: 'L1' },
    pages: [], features: [], dataModel: [], auth: { login: false, admin: false },
    security: { level: 'basic' }, tests: [], defaults: [],
    meta: { from: { projectId }, version: 'v1.0.test', locked: true },
  };
}

const answerOf = (key) => ({ meta: { type: key }, func: {}, user: {}, tech: {} });

/** 注入 mock LLM（每次 resolve 返回一个独立计数器，1 次 build = 1 条响应序列） */
function mockLlm(responses) {
  build.__setLlmCallerResolver(() => {
    let i = 0;
    const fn = async () => {
      const r = responses[Math.min(i, responses.length - 1)];
      i += 1;
      return r;
    };
    fn.config = { source: 'mock', model: 'mock-1' };
    return fn;
  });
}

async function run() {
  console.log('— 产出物框架 · 端到端管线（mock LLM）—');

  const snap = require('./helpers/db-snapshot.cjs');
  const wfSnap = snap.snapshot(db.db, 'workflows');
  const createdTaskIds = [];
  const createdModes = [];

  try {
    // ===== 场景 A：md 产出物 → 单文件直接交付 =====
    const keyMd = mkMode(`md-${Date.now().toString(36)}`, ['md']);
    createdModes.push(keyMd);
    mockLlm(['# 考勤表\n\n## 数据来源\n\n来自上传的考勤原始表。\n']);

    const rA = await build.startBuild({ prd: mkPrd('考勤表', keyMd, 'p_art_md'), answerJson: answerOf(keyMd) });
    assert.ok(rA.ok, `startBuild 应成功: ${rA.error}`);
    createdTaskIds.push(rA.taskId);
    const tA = await waitTerminal(rA.taskId);

    await ok('md 工作流：任务产出物 = md，走通到待验收', async () => {
      assert.equal(tA.artifact, 'md', `artifact 应为 md，实际 ${tA.artifact}`);
      assert.equal(tA.status, 'READY_FOR_REVIEW', `状态应为待验收，实际 ${tA.status}（${tA.error || ''}）`);
      assert.equal(tA.buildSource, 'llm');
    });

    await ok('md 工作流：单文件 → 直接给 .md（不打 zip），产物真实落盘', async () => {
      assert.equal(tA.packageName, '考勤表.md', `交付物应为 .md 而非 zip，实际 ${tA.packageName}`);
      assert.ok(!/\.zip$/i.test(tA.packageName), '单文件产出物不应打包');
      assert.ok(tA.packagePath && fs.existsSync(tA.packagePath), '交付文件应真实存在');
      assert.match(fs.readFileSync(tA.packagePath, 'utf8'), /考勤表/, '内容应写入');
    });

    await ok('md 工作流：结构校验项已执行（内容非空 / 无占位符 / 层级 / 代码块）', async () => {
      const names = (tA.testReport || []).map((x) => x.name);
      assert.ok(names.includes('内容非空'), `缺少内容非空校验：${names.join(',')}`);
      assert.ok(names.includes('标题层级连续'), `缺少层级校验：${names.join(',')}`);
      assert.ok((tA.testReport || []).every((x) => x.ok), '本轮产物应全部通过');
    });

    // ===== 场景 B：源码包 → 多文件打包 =====
    const keyCode = mkMode(`code-${Date.now().toString(36)}`, ['code']);
    createdModes.push(keyCode);
    mockLlm([JSON.stringify({
      files: [{ path: 'main.py', content: 'print("hello")' }, { path: 'README.md', content: '# 用法' }],
      summary: '最小脚本',
    })]);

    const rB = await build.startBuild({ prd: mkPrd('小工具', keyCode, 'p_art_code'), answerJson: answerOf(keyCode) });
    assert.ok(rB.ok, `startBuild 应成功: ${rB.error}`);
    createdTaskIds.push(rB.taskId);
    const tB = await waitTerminal(rB.taskId);

    await ok('源码包工作流：多文件 → 打包 zip', async () => {
      assert.equal(tB.artifact, 'code');
      assert.equal(tB.status, 'READY_FOR_REVIEW', `状态应为待验收，实际 ${tB.status}（${tB.error || ''}）`);
      assert.match(tB.packageName || '', /\.zip$/i, `多文件产出物应打包，实际 ${tB.packageName}`);
      assert.ok(fs.existsSync(tB.packagePath), '交付包应真实存在');
    });

    // ===== 场景 C：坏 JSON → 修复循环烧满 → GEN_FAILED =====
    const keyJson = mkMode(`json-${Date.now().toString(36)}`, ['json']);
    createdModes.push(keyJson);
    mockLlm(['{不是合法 JSON']); // 每次都返回坏的 → 修复也修不好

    const rC = await build.startBuild({ prd: mkPrd('坏数据', keyJson, 'p_art_json'), answerJson: answerOf(keyJson) });
    assert.ok(rC.ok, `startBuild 应成功: ${rC.error}`);
    createdTaskIds.push(rC.taskId);
    const tC = await waitTerminal(rC.taskId);

    await ok('json 工作流：坏输出 → 修复循环烧满 → FAILED(GEN_FAILED)', async () => {
      assert.equal(tC.status, 'FAILED', `应失败，实际 ${tC.status}`);
      assert.equal(tC.errorCode, 'GEN_FAILED', `错误码应为 GEN_FAILED，实际 ${tC.errorCode}`);
      assert.ok(tC.attempt >= 2, `应经历修复轮，实际 attempt=${tC.attempt}`);
    });

    await ok('无 Key：文件类产出物同样抛 NO_LLM_KEY（不静默兜底）', async () => {
      build.__setLlmCallerResolver(() => null);
      const keyX = mkMode(`nokey-${Date.now().toString(36)}`, ['md']);
      createdModes.push(keyX);
      const r = await build.startBuild({ prd: mkPrd('无Key', keyX, 'p_art_nokey'), answerJson: answerOf(keyX) });
      createdTaskIds.push(r.taskId);
      const t = await waitTerminal(r.taskId);
      assert.equal(t.status, 'FAILED');
      assert.equal(t.errorCode, 'NO_LLM_KEY');
    });
  } finally {
    // 清理：删测试任务与模式，还原 workflows 存档
    build.__setLlmCallerResolver(null);
    for (const id of createdTaskIds) {
      // 修正：tasks 表主键列名是 id（曾误写 task_id → 删除静默失败，每次跑都留一条「无Key」垃圾任务）
      try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(id); } catch { /* ignore */ }
      try { build.tasks.delete(id); } catch { /* ignore */ }
    }
    for (const k of createdModes) { try { db.deleteWorkflow(k); } catch { /* ignore */ } }
    snap.restore(db.db, 'workflows', wfSnap);
  }

  console.log(`\n🎉 产出物端到端管线测试 ${passed} 项全绿`);
}

run().catch((e) => {
  console.error('测试异常：', e);
  process.exitCode = 1;
});
