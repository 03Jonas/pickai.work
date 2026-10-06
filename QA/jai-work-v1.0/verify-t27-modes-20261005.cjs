/**
 * T27.11 · 三种工作形态端到端回归（可复跑）
 * 覆盖：数据模型（T27.1）/ 下发（T27.3）/ 节点开关（T27.12）/ AI 判定链路（T27.9 服务端半边）
 *      / 项目型零回归（T27.3）/ 单次任务型直通（T27.4）/ 问答型守卫与链路（T27.6-27.8）
 * 运行前提：server 已启动（node start-jai-work.cjs 或单独 node server/index.cjs）。
 * 幂等：临时工作流与会话结束后清理，可反复执行。
 */
const base = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server';
const db = require(base + '/db.cjs');
const build = require(base + '/build-orchestrator.cjs');
const admin = require(base + '/admin-api.cjs');
const auth = require(base + '/auth.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };
const warn = (m) => console.log('  ⚠ ' + m);
const API = 'http://localhost:3101/api';

(async () => {
  const adminUser = db.findUserByUsername('admin');
  const token = auth.createToken(adminUser);
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const post = async (path, body) => {
    const r = await fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body || {}) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  /* 【0】数据模型与白名单（T27.1 / T27.12，不依赖 HTTP） */
  console.log('【0】数据模型：flow 归一化 + disabledNodes 白名单');
  ok(JSON.stringify(build.WORKFLOW_FLOWS) === JSON.stringify(['full', 'result', 'answer']), 'WORKFLOW_FLOWS = full/result/answer');
  ok(build.DEFAULT_FLOW === 'full', 'DEFAULT_FLOW = full（老存档零迁移）');
  ok(JSON.stringify(build.NODE_TOGGLES) === JSON.stringify(['chat', 'prd', 'confirm', 'probe', 'package']), 'NODE_TOGGLES 五个可选环节（generate 唯一必需）');
  const n1 = build.normalizeWorkflowConfig('wf-t', { v: build.CONFIG_VERSION });
  ok(n1.flow === 'full' && n1.disabledNodes.length === 0, '未声明 → 默认 full / 全开');
  const n2 = build.normalizeWorkflowConfig('wf-t', { v: build.CONFIG_VERSION, flow: 'bogus' });
  ok(n2.flow === 'full', '非法 flow → 回落 full');
  const n3 = build.normalizeWorkflowConfig('wf-t', { v: build.CONFIG_VERSION, disabledNodes: ['generate', 'chat', 'chat'] });
  ok(JSON.stringify(n3.disabledNodes) === JSON.stringify(['chat']), 'disabledNodes：generate 被滤 + 去重 → ' + JSON.stringify(n3.disabledNodes));

  /* 【0.5】T27.9 服务端半边：createMode / saveMode 接受形态 */
  console.log('\n【0.5】创建链路接受形态（AI 草稿 → createMode）');
  const K = 'wf-reg-' + Date.now().toString(36);
  const cr = admin.createMode({ key: K, name: '回归·形态', flow: 'result', disabledNodes: ['chat', 'confirm'] });
  ok(cr.ok && cr.config.flow === 'result', 'createMode({ flow:"result" }) → 存档 flow=result');
  ok(JSON.stringify(cr.config.disabledNodes) === JSON.stringify(['chat', 'confirm']), '  └ disabledNodes = ' + JSON.stringify(cr.config.disabledNodes));
  const saved = admin.saveMode(K, { config: { ...cr.config, flow: 'answer' } });
  ok(saved.config.flow === 'answer', 'saveMode 改形态可读回');
  ok(JSON.stringify(saved.config.disabledNodes) === JSON.stringify(['chat', 'confirm']), '  └ 未传 disabledNodes → 保留旧值（saveMode 浅合并，编辑器总传完整配置）');

  /* 【1】/api/meta 下发 flow（T27.3）—— 用户端必须登录，带 token 调 */
  console.log('\n【1】向导卡片下发 flow（带登录态）');
  const meta = await fetch(API + '/meta', { headers: H }).then((r) => r.json());
  const cards = meta.appTypes || [];
  ok(cards.length > 0 && cards.every((x) => 'flow' in x), cards.length + ' 张卡片全部带 flow 字段：' + cards.map((x) => x.key + ':' + x.flow).join('、'));

  /* 【2】项目型零回归（T27.3） */
  console.log('\n【2】项目型（full）：仍走需求问答');
  const sFull = await post('/session', { meta: { type: 'site', project_name: '回归·项目型', nickname: '回归' } });
  ok(sFull.status === 200, 'HTTP 200');
  const entered = (!!sFull.body.text && Array.isArray(sFull.body.options)) || sFull.body.kind === 'ai_error';
  ok(entered, '进入问答流程（' + (sFull.body.kind === 'ai_error' ? 'ai_error：测试账号无 BYOK，属预期' : '返回第一题') + '）');
  const sessFull = db.loadSession(sFull.body.sessionId);
  ok(sessFull && sessFull.meta.flow === 'full', '会话 meta.flow=full');

  /* 【3】单次任务型直通（T27.4） */
  console.log('\n【3】单次任务型（result）：建会话即收敛');
  const K_TASK = 'wf-reg-task-' + Date.now().toString(36);
  admin.createMode({ key: K_TASK, name: '回归·单次任务型', flow: 'result', disabledNodes: ['chat', 'prd', 'confirm'] });
  const sTask = await post('/session', {
    meta: {
      type: K_TASK, type_name: '回归·单次任务型', project_name: '订单汇总',
      description: '把 10 个订单表按规范汇总成标准表', nickname: '回归',
      doc_text: '订单号,客户,金额\nA001,张三,1200', doc_name: 'orders.xlsx',
    },
  });
  ok(sTask.status === 200 && sTask.body.kind === 'done' && sTask.body.direct === true, '建会话即收敛：kind=done / direct=true');
  ok(!sTask.body.text && !sTask.body.options, '  └ 未返回任何题目（跳过需求问答）');
  const f2 = ((sTask.body.answerJson || {}).func || {}).F2 || {};
  ok(String(f2.raw || '').includes('订单表') && String(f2.raw || '').includes('A001'), '需求槽位同时含任务说明与素材正文');
  const sessTask = db.loadSession(sTask.body.sessionId);
  ok(sessTask && sessTask.meta.flow === 'result', '会话快照 flow=result');
  ok(sessTask && JSON.stringify(sessTask.meta.disabledNodes) === JSON.stringify(['chat', 'prd', 'confirm']), '  └ 快照 disabledNodes = ' + JSON.stringify(sessTask.meta.disabledNodes));

  /* 【4】问答型守卫与链路（T27.6-27.8） */
  console.log('\n【4】问答型（answer）：/api/qa 守卫 + 链路');
  const K_QA = 'wf-reg-qa-' + Date.now().toString(36);
  admin.createMode({ key: K_QA, name: '回归·问答型', flow: 'answer', disabledNodes: ['chat', 'prd', 'confirm', 'probe', 'package'] });
  const q1 = await post('/qa', { mode: K_TASK, question: '你好' });
  ok(q1.status === 400 && /不是问答型/.test(q1.body.error || ''), '单次任务型调 /qa → 400「该工作流不是问答型」');
  const q2 = await post('/qa', { mode: K_QA, question: '' });
  ok(q2.status === 400 && /请输入问题/.test(q2.body.error || ''), '空问题 → 400');
  const q3 = await post('/qa', { mode: 'not-exist-mode', question: '你好' });
  ok(q3.status === 400 && /未知工作流/.test(q3.body.error || ''), '未知工作流 → 400');
  const q4 = await post('/qa', { mode: K_QA, question: '退换货流程是什么？' });
  ok(q4.status !== 400, '问答型调 /qa → 通过守卫，已进入模型调用环节（HTTP ' + q4.status + (q4.status === 503 ? '：无 BYOK，属预期' : '）') + ')');
  const sQa = await post('/session', { meta: { type: K_QA, project_name: '回归·问答建会话', nickname: '回归' } });
  const sessQa = db.loadSession(sQa.body.sessionId);
  ok(sessQa && sessQa.meta.flow === 'answer', '问答型建会话 → 快照 flow=answer（外壳选择权在用户端）');

  /* 【5】T27.9 AI 判定：draftWorkflow 返回应带 flow（真实调用，失败仅告警不判失败） */
  console.log('\n【5】AI 判定形态（draftWorkflow 真实调用）');
  try {
    const d = await admin.draftWorkflow('帮客服做一个基于产品 FAQ 知识库的问答助手', { lang: 'zh' });
    if (d.ok) {
      ok(['full', 'result', 'answer'].includes(d.draft.flow), 'AI 建议形态 = ' + d.draft.flow + '（场景为客服问答 → 期望 answer）');
      ok(Array.isArray(d.draft.disabledNodes), '  └ disabledNodes = ' + JSON.stringify(d.draft.disabledNodes));
      if (d.draft.flow !== 'answer') warn('AI 未判为 answer（模型判断有随机性，人工可在中台覆盖）——不判失败');
    } else warn('draftWorkflow 未成功（' + d.status + ' ' + d.error + '）——模型配置问题，不判失败');
  } catch (e) { warn('draftWorkflow 异常：' + e.message); }

  /* 清理 */
  console.log('\n【清理】');
  for (const k of [K, K_TASK, K_QA]) { try { admin.deleteMode(k); } catch {} }
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(base + '/data/jai-work.db');
  for (const sid of [sFull.body.sessionId, sTask.body.sessionId, sQa.body.sessionId]) {
    raw.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
  }
  const leftSess = raw.prepare('SELECT COUNT(*) n FROM sessions').get().n;
  raw.close();
  ok(!build.allModes().some((m) => [K, K_TASK, K_QA].includes(m.mode)), '临时工作流已删除；当前：' + build.allModes().map((m) => m.mode).join('、'));
  console.log('  · 会话残留 ' + leftSess + ' 条（存量）');

  console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 三形态回归全部通过'));
})();
