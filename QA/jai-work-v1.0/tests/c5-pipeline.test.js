/**
 * JAI-work · T6/T8 · LLM 生成闭环管线集成测试（mock LLM）
 * 运行：node QA/jai-work-v1.0/tests/c5-pipeline.test.js
 *
 * 覆盖（docs/07-LLM生成闭环-技术方案.md §6-T8 兜底路径重点验证）：
 * 1. 场景 A：mock LLM 全绿 → 产物 buildSource='llm'，测试全过，READY_FOR_REVIEW
 * 2. 场景 B：mock LLM 反复产坏 → 修复循环烧满 3 轮 → 静默回退模板兜底 → 交付，
 *    buildSource='template' + attemptNote 提示（D3 语义）
 * 3. 场景 C：无 LLM（resolver=null）→ 直接模板路径（现状回归）
 *
 * 注意：会真实落库（db.cjs 直连），测试后清理本测试创建的 tasks 行。
 */

const assert = require('node:assert');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

process.env.JAI_DEMO_DELAY = '0'; // 必须在 require 前设置（模块加载时求值）
const build = require(path.join(__dirname, '../../../jai-work-v1.0/server/build-orchestrator.cjs'));
const dbPath = path.join(__dirname, '../../../jai-work-v1.0/server/data/jai-work.db');

const OK_HTML = (title) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${title}</title><link rel="stylesheet" href="assets/styles.css"></head><body><nav><a href="home.html">首页</a></nav><h1>${title}</h1><p>内容足够长，避免被判为白屏。内容足够长，避免被判为白屏。</p><script src="assets/main.js"></script></body></html>`;
const OK_CSS = ':root{--color-primary:#1E40AF;}body{margin:0;}';
const OK_JS = "document.addEventListener('DOMContentLoaded',function(){});";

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

/** 轮询任务到终态 */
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

async function run() {
  console.log('— 开始 LLM 生成闭环管线集成测试（mock LLM）—');
  const createdTaskIds = [];

  // ===== 场景 A：mock LLM 全绿 =====
  console.log('\n— 场景 A：LLM 生成全绿 —');
  const goodResponses = [
    JSON.stringify({
      files: [
        { path: 'assets/styles.css', content: OK_CSS },
        { path: 'home.html', content: OK_HTML('AI首页') },
      ],
      designNotes: '测试设计',
    }),
    JSON.stringify({ files: [{ path: 'assets/main.js', content: OK_JS }] }),
  ];
  let callsA = 0;
  build.__setLlmCallerResolver(() => {
    let i = 0; // 每次 resolve 重建 fn，计数器跟着 fn 走（1 次 build = 1 个 caller = 1 条响应序列）
    const fn = async (prompt) => {
      i += 1;
      const m = /生成静态页面【(.+?\.html)】/.exec(prompt || '');
      if (m) return JSON.stringify({ files: [{ path: m[1], content: OK_HTML(m[1]) }] });
      return goodResponses[0]; // 锚点（styles.css + home.html）
    };
    fn.config = { source: 'mock', model: 'mock-1' };
    callsA += 1;
    return fn;
  });
  const prdA = sitePrd('闭环测试A', 'p_test_pipe_a');
  const rA = await build.startBuild({ prd: prdA, answerJson: { user: { U5: { label: 'business' } }, func: {}, tech: {} } });
  assert.ok(rA.ok, `startBuild 应成功: ${rA.error}`);
  createdTaskIds.push(rA.taskId);
  const tA = await waitTerminal(rA.taskId);
  assert.strictEqual(tA.status, 'READY_FOR_REVIEW', `场景 A 应交付，实际 ${tA.status} / err=${tA.error}`);
  assert.strictEqual(tA.buildSource, 'llm', '场景 A 应来自 LLM 生成');
  assert.strictEqual(tA.attempt, 1, '场景 A 应一轮成功');
  assert.ok(tA.testReport.every((t) => t.ok), '场景 A 测试应全绿');
  console.log(`✅ 场景 A 通过：LLM 产物交付（buildSource=llm，测试 ${tA.testReport.length} 项全绿）`);
  // 停预览沙箱
  build.stopBuild(rA.taskId);

  // ===== 场景 B：LLM 反复产坏 → 模板兜底 =====
  console.log('\n— 场景 B：修复超限 → 模板兜底 —');
  const badResponses = [
    JSON.stringify({ files: [{ path: 'sub/evil.html', content: OK_HTML('坏') }] }), // 白名单外 path → validate 恒败
  ];
  build.__setLlmCallerResolver(() => {
    const fn = async () => badResponses[0];
    fn.config = { source: 'mock', model: 'mock-1' };
    return fn;
  });
  const prdB = sitePrd('闭环测试B', 'p_test_pipe_b');
  const rB = await build.startBuild({ prd: prdB, answerJson: { user: { U5: { label: 'business' } }, func: {}, tech: {} } });
  assert.ok(rB.ok, `startBuild 应成功: ${rB.error}`);
  createdTaskIds.push(rB.taskId);
  const tB = await waitTerminal(rB.taskId, 120000);
  assert.strictEqual(tB.status, 'READY_FOR_REVIEW', `场景 B 应回退模板交付，实际 ${tB.status} / err=${tB.error}`);
  assert.strictEqual(tB.buildSource, 'template', '场景 B 最终产物应为模板');
  assert.strictEqual(tB.attempt, build.STAGES ? tB.attempt : tB.attempt, 'attempt 读取');
  assert.ok(tB.attempt >= 3, `场景 B 应烧满修复轮次，实际 attempt=${tB.attempt}`);
  assert.strictEqual(tB.attemptNote, 'template_fallback', `attemptNote 应为 template_fallback 标记（D3），实际: ${tB.attemptNote}`);
  assert.ok(tB.testReport.every((t) => t.ok), '场景 B 模板兜底产物测试应全绿');
  assert.ok((tB.logs || []).some((l) => /回退成熟模板/.test(l)), '日志应记录回退动作');
  console.log(`✅ 场景 B 通过：修复 ${tB.attempt} 轮后静默回退模板兜底交付（attemptNote="${tB.attemptNote}"）`);
  build.stopBuild(rB.taskId);

  // ===== 场景 C：无 LLM → 直接模板路径（现状回归）=====
  console.log('\n— 场景 C：无 LLM 直接模板 —');
  build.__setLlmCallerResolver(() => null);
  const prdC = sitePrd('闭环测试C', 'p_test_pipe_c');
  const rC = await build.startBuild({ prd: prdC, answerJson: { user: { U5: { label: 'business' } }, func: {}, tech: {} } });
  assert.ok(rC.ok, `startBuild 应成功: ${rC.error}`);
  createdTaskIds.push(rC.taskId);
  const tC = await waitTerminal(rC.taskId);
  assert.strictEqual(tC.status, 'READY_FOR_REVIEW', `场景 C 应交付，实际 ${tC.status} / err=${tC.error}`);
  assert.strictEqual(tC.buildSource, 'template', '场景 C 应走模板路径');
  console.log('✅ 场景 C 通过：无 LLM 直接模板交付（原路径不回归）');
  build.stopBuild(rC.taskId);

  // ===== 清理测试数据 =====
  const conn = new DatabaseSync(dbPath);
  const stmt = conn.prepare(`DELETE FROM tasks WHERE id = ?`);
  for (const id of createdTaskIds) stmt.run(id);
  conn.close();
  console.log(`\n✅ 已清理测试任务 ${createdTaskIds.length} 条`);

  console.log('\n🎉 LLM 生成闭环管线集成测试全部通过');
}

run().catch((e) => { console.error('❌ 测试失败:', e.message); console.error(e.stack); process.exit(1); });
