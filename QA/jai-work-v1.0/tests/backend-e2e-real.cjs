#!/usr/bin/env node
/**
 * JAI-work · T12 真实 LLM 端到端（带后端产物 runtime=node）
 *
 * 目的：用**真实模型**跑一次「预约类产品」全链路，验证提示词与围栏在真实输出下可用：
 *   构造预约类 answerJson → C2 生成 PRD → 临时把 tool 模式切到 node 运行时
 *   → startBuild（真实 LLM，Jonas 的 BYOK）→ 容器试跑（node:22-alpine）
 *   → 探测（页面 + /api/health + 安全扫描）→ 收敛 READY_FOR_REVIEW
 *
 * 前置：三端不必启动；需要 Jonas 账号已绑定可用 BYOK。
 * 收尾：还原 workflows 快照、停容器、删除本次任务。
 *
 * 运行：node QA/jai-work-v1.0/tests/backend-e2e-real.cjs
 */

const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const db = require(path.join(ROOT, 'server', 'db.cjs'));
const build = require(path.join(ROOT, 'server', 'build-orchestrator.cjs'));
const c2 = require(path.join(ROOT, 'engines', 'c2-prd'));
const snap = require('./helpers/db-snapshot.cjs');

const USERNAME = process.env.T12_USER || 'Jonas';

const answerJson = {
  meta: {
    project_name: '悠享瑜伽馆预约',
    type: 'tool',
    template_id: 'store_reserve',
    type_name: '简单业务工具',
    nickname: USERNAME,
  },
  func: {
    F1: { label: 'both' },
    F2: { labels: ['reserve'] },
    F3: { labels: ['main', 'record', 'admin'] },
    F4: { label: 'self_update' },
    F10: { label: 'reserve' }, // tool 模式必填（预约类）
    F11: { label: 'yes' },
  },
  user: {
    U1: { label: 'public' },
    U2: { label: 'small' },
    U3: { label: 'beginner' },
    U4: { label: 'mobile' },
    U5: { label: 'vivid', raw: '青绿' },
  },
  tech: {
    T1: { label: 'self_hosted' },
    T2: { labels: ['contact'] },
    T4: { label: 'month' },
    T5: { label: 'none' },
  },
  defaults: [],
};

async function waitTerminal(taskId, timeoutMs) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = build.getTask(taskId);
    if (!last) throw new Error('任务不存在');
    if (['READY_FOR_REVIEW', 'DELIVERED', 'FAILED', 'STOPPED'].includes(last.status)) return last;
    const st = last.stages?.find((s) => s.status === 'running');
    process.stdout.write(`\r   状态 ${last.status}${st ? ` / ${st.label}` : ''}（${Math.round((Date.now() - t0) / 1000)}s）   `);
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`轮询超时，最后状态 ${last?.status}`);
}

(async () => {
  const user = db.findUserByUsername(USERNAME);
  if (!user) { console.error(`未找到用户 ${USERNAME}`); process.exit(2); }
  if (!user.api_key) { console.error(`用户 ${USERNAME} 未绑定 BYOK，无法跑真实生成`); process.exit(2); }

  console.log(`— T12 真实 LLM 端到端（用户 ${USERNAME}）—`);
  const prdR = c2.buildPrd(answerJson);
  if (!prdR.ok) { console.error('C2 生成失败：', prdR.errors || prdR.missing); process.exit(2); }
  console.log(`   PRD：${prdR.prd.project.name} / ${prdR.prd.project.type} / ${prdR.prd.pages.length} 页`);

  const wfSnap = snap.snapshot(db.db, 'workflows', 'type = ?', ['tool']);
  let taskId = null;
  try {
    db.saveWorkflow('tool', { ...build.getWorkflowConfig('tool'), runtime: 'node' });
    console.log('   已把 tool 模式临时切到 runtime=node');

    // 诊断：包装真实 caller，打印每次 LLM 调用的规模与结果
    const llm = require(path.join(ROOT, 'server', 'llm.cjs'));
    build.__setLlmCallerResolver(() => {
      const base = llm.makeCaller(user.id, { byokOnly: true });
      const wrapped = async (prompt, opts = {}) => {
        const t = Date.now();
        const r = await base(prompt, opts);
        console.log(`   [LLM] prompt ${prompt.length} 字 / maxTokens ${opts.maxTokens || '-'} → ${r === null ? 'null(失败)' : `${r.length} 字`}（${Date.now() - t}ms）`);
        return r;
      };
      wrapped.config = base.config;
      return wrapped;
    });

    const started = await build.startBuild({
      prd: prdR.prd,
      answerJson,
      sessionUsername: user.username,
      sessionUserId: String(user.id),
    });
    if (!started.ok) { console.error('启动构建失败：', started.error); process.exit(1); }
    taskId = started.taskId;
    console.log(`   任务已起：${taskId}（真实 LLM 生成中，可能数分钟）\n`);

    const final = await waitTerminal(taskId, 600000);
    process.stdout.write('\n');

    console.log(`\n状态：${final.status}${final.error ? `（${final.error}）` : ''}`);
    console.log(`运行时：${final.runtime} / 沙箱：${final.c3Result?.pidHandle?.type || '-'}`);
    console.log(`文件：${(final.c3Result?.pages || []).map((p) => path.basename(p)).join(', ')}`);
    if (final.previewUrl) console.log(`预览：${final.previewUrl}`);

    const rep = final.testReport || [];
    console.log(`\n测试报告（${rep.filter((t) => t.ok).length}/${rep.length} 通过）：`);
    for (const t of rep) {
      const mark = t.skipped ? '⏭' : (t.ok ? '✅' : '❌');
      console.log(`  ${mark} [${t.level}] ${t.name}${t.detail ? ` — ${t.detail}` : ''}`);
    }

    if (final.status === 'READY_FOR_REVIEW') {
      console.log('\n🎉 T12 真实 LLM 端到端通过：带后端产物已生成、容器试跑、探测全过');
    } else {
      console.log('\n⚠️ 未收敛到 READY_FOR_REVIEW，见上方失败项与错误');
    }
  } finally {
    if (taskId) { try { build.stopBuild(taskId); } catch { /* ignore */ } }
    try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId); } catch { /* ignore */ }
    snap.restore(db.db, 'workflows', wfSnap, 'type = ?', ['tool']);
    console.log('（已停容器、删除任务、还原工作流配置）');
  }
})().catch((e) => { console.error('\n❌ 异常：', e.message); process.exit(1); });
