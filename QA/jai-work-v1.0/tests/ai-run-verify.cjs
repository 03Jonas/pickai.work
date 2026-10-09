#!/usr/bin/env node
/**
 * 一次性回归验证：AI 测试通道后端链路（2026-10-09）
 * 运行：node QA/jai-work-v1.0/tests/ai-run-verify.cjs
 *
 * 断言：
 *   ① POST /admin/ai-runs 能建任务并返回 id；
 *   ② run 状态从 queued 流转（running / 终态）；
 *   ③ **sessionId 非空** —— 证明「以该账号身份调用户端接口」的链路真的通（token/鉴权/建会话都 OK）；
 *   ④ 项目名以 `AI+` 开头；
 *   ⑤ 最终停在 done 或 failed（测试账号没绑 BYOK，预期在「需求对话」阶段由用户端 LLM 报错 → failed，属预期）；
 *   ⑥ 自动清场（run / 测试账号 / 会话 / 任务）。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3199);
const API = `http://127.0.0.1:${PORT}/api`;
const UID = 'u_airuntest';
const UNAME = 't_airuntest_user';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc = null; let pass = 0; let fail = 0;
const check = (n, c, extra = '') => {
  if (c) { pass += 1; console.log(`  PASS ${n}`); }
  else { fail += 1; console.log(`  FAIL ${n}${extra ? ` — ${extra}` : ''}`); }
};

function cleanup(sessionId, taskId) {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM users WHERE id = ?').run(UID); } catch { /* 忽略 */ }
  try { db.db.prepare("DELETE FROM ai_runs WHERE user_id = ?").run(UID); } catch { /* 忽略 */ }
  if (sessionId) { try { db.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId); } catch { /* 忽略 */ } }
  if (taskId) { try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId); } catch { /* 忽略 */ } }
}

(async () => {
  // ---- answerQuestion 纯函数断言（mock caller，不依赖网络）----
  // 回归：选项的取值字段是 `key`（{key,label,desc}），不是 `value` —— 取错字段会把字符串 "undefined" 当答案提交
  const aiTest = require(path.join(ROOT, 'server/ai-test.cjs'));
  const r1 = await aiTest.answerQuestion(async () => '我要一个简洁的公司官网', { id: 'Q1', value: 'single', options: [] }, { instruction: 'x' });
  check('选项为空 → 退回自由文本（无 undefined）', typeof r1.raw === 'string' && r1.raw.length > 0 && r1.value === undefined, JSON.stringify(r1));
  const r2 = await aiTest.answerQuestion(async () => 'a', { id: 'Q2', value: 'single', options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }, { instruction: 'x' });
  check('有选项({key,label}) → 返回 key', r2.value === 'a' && r2.value !== 'undefined', JSON.stringify(r2));
  const r3 = await aiTest.answerQuestion(async () => 'b', { id: 'Q3', value: 'multi', options: [{ key: 'a' }, { key: 'b' }] }, { instruction: 'x' });
  check('多选 → 返回 key 数组', Array.isArray(r3.value) && r3.value.includes('b'), JSON.stringify(r3));
  const r4 = await aiTest.answerQuestion(async () => 'b', { id: 'Q4', value: 'free', options: [] }, { instruction: 'x' });
  check('free → 返回 raw 文本', r4.raw === 'b', JSON.stringify(r4));
  const r5 = await aiTest.answerQuestion(async () => 'x', { id: 'Q5', value: 'single', options: [{ label: '无 key 的坏选项' }] }, { instruction: 'x' });
  check('选项结构异常（无 key）→ 退回自由文本', r5.value === undefined && typeof r5.raw === 'string', JSON.stringify(r5));

  // 构建阶段重跑判定：只对 LLM/网络类可恢复失败重跑（用户截图里是「AI 生成失败（call）：LLM 调用失败」）
  check('LLM 调用失败 → 可重跑', aiTest.isRetryableBuildError('AI 生成失败（call）：LLM 调用失败') === true);
  check('超时 → 可重跑', aiTest.isRetryableBuildError('请求超时 timeout') === true);
  check('内容不合规 → 不重跑（重跑同结果）', aiTest.isRetryableBuildError('生成内容未通过合规检查：出现违规词「xx」') === false);
  check('需求缺失 → 不重跑', aiTest.isRetryableBuildError('需求书未生成') === false);
  check('空错误 → 不重跑', aiTest.isRetryableBuildError('') === false);
  // 造一个「AI 测试组」里的真实账号（不绑 BYOK → 预期在对话阶段失败，正好验证错误记录）
  db.saveUser({
    id: UID, username: UNAME, email: `${UNAME}@example.com`,
    password_hash: auth.hashPassword('Passw0rd123'), role: 'user', status: 'active',
    group_id: 'ug_ai_test', byok_required: 1, created_at: new Date().toISOString(),
  });

  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('临时服务已就绪', up);
  if (!up) { cleanup(); console.log(`\nAI 测试通道验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  const token = auth.createToken(db.listConsoleAccounts()[0]);
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // 临时把「AI 断线重试次数」设为 0：本脚本验证的是流程与状态流转，不需要真跑重试退避（会拖长到分钟级）；
  // 重试逻辑由 task-ignore / 手工场景覆盖。跑完还原原值。
  const setGet0 = await (await fetch(`${API}/admin/ai-runs/settings`, { headers: H })).json().catch(() => ({}));
  const before = setGet0.retryMax;
  await fetch(`${API}/admin/ai-runs/settings`, { method: 'POST', headers: H, body: JSON.stringify({ retryMax: 0 }) });

  // ① 起任务
  const res = await fetch(`${API}/admin/ai-runs`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ userId: UID, workflow: 'site', instruction: '做一个简单的公司官网首页，展示公司简介与联系方式' }),
  });
  const created = await res.json().catch(() => ({}));
  check('① 建任务 → 200 且返回 id', res.status === 200 && !!created.run?.id, `${res.status} ${JSON.stringify(created).slice(0, 120)}`);
  const runId = created.run?.id;
  if (!runId) { cleanup(); console.log(`\nAI 测试通道验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  check('④ 项目名以 AI+ 开头', String(created.run.projectName || '').startsWith('AI+'), created.run.projectName);

  // ② 轮询状态流转
  let run = created.run;
  const t0 = Date.now();
  const seen = new Set([run.status]);
  while (Date.now() - t0 < 90000) {
    const r = await (await fetch(`${API}/admin/ai-runs/${runId}`, { headers: H })).json().catch(() => ({}));
    run = r.run || run;
    seen.add(run.status);
    if (['done', 'failed', 'stopped'].includes(run.status)) break;
    await sleep(2000);
  }
  check('② 状态从 queued 流转过', seen.has('running') || ['done', 'failed'].includes(run.status), [...seen].join('→'));
  check('③ sessionId 非空（身份链路通）', !!run.sessionId, run.sessionId || '(空)');
  check('⑤ 停在终态 done/failed', ['done', 'failed'].includes(run.status), run.status);
  check('⑤ 失败时有可读原因', run.status !== 'failed' || !!run.error, run.error || '');
  check('日志有记录', Array.isArray(run.log) && run.log.length > 0, `log=${(run.log || []).length} 行`);

  console.log('    —— 运行摘要 ——');
  console.log(`    状态: ${run.status} | 步骤: ${run.step}`);
  console.log(`    项目名: ${run.projectName}`);
  if (run.error) console.log(`    原因: ${run.error}`);
  (run.log || []).slice(-6).forEach((l) => console.log(`    ${l}`));

  // 列表接口
  const listRes = await (await fetch(`${API}/admin/ai-runs`, { headers: H })).json().catch(() => ({}));
  const inList = (listRes.runs || []).find((x) => x.id === runId);
  check('列表接口含该任务', !!inList);
  check('列表带工作流显示名 workflowName', !!inList?.workflowName && inList.workflowName !== 'site', inList?.workflowName);
  const filtered = await (await fetch(`${API}/admin/ai-runs?workflow=site`, { headers: H })).json().catch(() => ({}));
  check('?workflow= 筛选可用', (filtered.runs || []).every((x) => x.workflow === 'site'));

  // 重试路径安全：未知 questionId → 服务端走 nextStep（重新出题），不会重复处理上一轮答案
  if (run.sessionId) {
    const userToken = auth.createToken(db.findUserById(UID));
    const UH = { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' };
    const retryRes = await fetch(`${API}/chat`, {
      method: 'POST', headers: UH,
      body: JSON.stringify({ sessionId: run.sessionId, answer: { questionId: '__ai_retry__' } }),
    });
    check('未知 questionId 重试不报错（走 nextStep）', retryRes.status === 200, String(retryRes.status));
  }

  // AI 优化测试指令（平台模型可用时才有内容；无模型时 503 也算接口正常）
  const optEmpty = await fetch(`${API}/admin/ai-runs/optimize`, {
    method: 'POST', headers: H, body: JSON.stringify({ instruction: '' }),
  });
  check('AI 优化：空指令 → 400', optEmpty.status === 400, String(optEmpty.status));
  const optRes = await fetch(`${API}/admin/ai-runs/optimize`, {
    method: 'POST', headers: H, body: JSON.stringify({ instruction: '做个官网', workflow: 'site' }),
  });
  const opt = await optRes.json().catch(() => ({}));
  check('AI 优化接口可用（200 或 503）', optRes.status === 200 || optRes.status === 503, `${optRes.status} ${opt.error || ''}`);
  if (optRes.status === 200) {
    check('AI 优化返回非空文本', typeof opt.instruction === 'string' && opt.instruction.length > 0, String(opt.instruction || '').slice(0, 60));
  }

  // 测试通道设置（用户端 AI 断线重试次数）：读 → 写 → 越界拒绝 → 还原原值
  const setGet = await (await fetch(`${API}/admin/ai-runs/settings`, { headers: H })).json().catch(() => ({}));
  check('读重试设置（数字）', typeof setGet.retryMax === 'number', String(setGet.retryMax));
  const setSave = await fetch(`${API}/admin/ai-runs/settings`, {
    method: 'POST', headers: H, body: JSON.stringify({ retryMax: 7 }),
  });
  const saved = await setSave.json().catch(() => ({}));
  check('保存重试设置 → 7', setSave.status === 200 && saved.retryMax === 7, JSON.stringify(saved));
  const setBad = await fetch(`${API}/admin/ai-runs/settings`, {
    method: 'POST', headers: H, body: JSON.stringify({ retryMax: 99 }),
  });
  check('重试次数超上限 → 400', setBad.status === 400, String(setBad.status));
  const setNeg = await fetch(`${API}/admin/ai-runs/settings`, {
    method: 'POST', headers: H, body: JSON.stringify({ retryMax: -1 }),
  });
  check('重试次数为负 → 400', setNeg.status === 400, String(setNeg.status));
  await fetch(`${API}/admin/ai-runs/settings`, {
    method: 'POST', headers: H, body: JSON.stringify({ retryMax: before }),
  }); // 还原原值，避免污染用户设置

  // 批量删除：只删 ai_runs 记录，**绝不能连带删用户端已生成的项目（tasks）**
  const PROBE_TASK = 't_airedel_probe';
  db.saveTask({ taskId: PROBE_TASK, sessionId: null, status: 'FAILED', projectName: 'AI+删除探针' });
  db.saveAiRun({
    id: 'airun_delprobe', userId: UID, instruction: 'x', status: 'failed',
    taskId: PROBE_TASK, createdAt: new Date().toISOString(),
  });
  const delRes = await fetch(`${API}/admin/ai-runs/delete`, {
    method: 'POST', headers: H, body: JSON.stringify({ ids: ['airun_delprobe'] }),
  });
  const delData = await delRes.json().catch(() => ({}));
  check('批量删除 → deleted=1', delRes.status === 200 && delData.deleted === 1, JSON.stringify(delData));
  check('测试记录已删除', !db.loadAiRun('airun_delprobe'));
  check('★ 用户端项目未被删（tasks 保留）', !!db.loadTask(PROBE_TASK));
  const delEmpty = await fetch(`${API}/admin/ai-runs/delete`, {
    method: 'POST', headers: H, body: JSON.stringify({ ids: [] }),
  });
  check('空选择 → 400', delEmpty.status === 400, String(delEmpty.status));
  try { db.db.prepare('DELETE FROM tasks WHERE id = ?').run(PROBE_TASK); } catch { /* 忽略 */ }

  cleanup(run.sessionId, run.taskId);
  console.log(`\nAI 测试通道验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
