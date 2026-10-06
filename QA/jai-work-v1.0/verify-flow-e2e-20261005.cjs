/**
 * T27 第二波验证（后端链路）：单次任务型直通 + 问答型守卫
 * 走真实 HTTP：证明 /api/session 在 flow=result 下不做问答即收敛、/api/qa 的形态与参数守卫正确。
 */
const base = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server';
const db = require(base + '/db.cjs');
const build = require(base + '/build-orchestrator.cjs');
const admin = require(base + '/admin-api.cjs');
const auth = require(base + '/auth.cjs');

const fail = [];
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail.push(m); };
const API = 'http://localhost:3101/api';

(async () => {
  const adminUser = db.findUserByUsername('admin');
  const token = auth.createToken(adminUser);
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const post = async (path, body) => {
    const r = await fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body || {}) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  // ---- 准备：建两个临时工作流（单次任务型 / 问答型） ----
  const K_TASK = 'wf-smoke-task-' + Date.now().toString(36);
  const K_QA = 'wf-smoke-qa-' + Date.now().toString(36);
  admin.createMode({ key: K_TASK, name: '冒烟·单次任务型' });
  admin.createMode({ key: K_QA, name: '冒烟·问答型' });
  admin.saveMode(K_TASK, { config: { ...build.getWorkflowConfig(K_TASK), flow: 'result', disabledNodes: ['chat', 'prd', 'confirm'] } });
  admin.saveMode(K_QA, { config: { ...build.getWorkflowConfig(K_QA), flow: 'answer', disabledNodes: ['chat', 'prd', 'confirm', 'probe', 'package'] } });
  console.log('临时工作流：' + K_TASK + '（result）/ ' + K_QA + '（answer）\n');

  /* 【1】单次任务型：建会话即收敛，不做需求问答 */
  console.log('【1】单次任务型直通（POST /api/session）');
  const s1 = await post('/session', {
    meta: {
      type: K_TASK, type_name: '冒烟·单次任务型', project_name: '10月订单汇总',
      description: '把 10 个订单表格按规范汇总成一张标准表', nickname: '冒烟',
      doc_text: '订单号,客户,金额\nA001,张三,1200', doc_name: 'orders.xlsx',
    },
  });
  ok(s1.status === 200, 'HTTP 200');
  ok(s1.body.kind === 'done' && s1.body.direct === true, '建会话即收敛：kind=done / direct=true（未进入多轮问答）');
  ok(!s1.body.text && !s1.body.options, '  └ 没有返回任何题目（确实跳过了需求问答）');
  const aj = s1.body.answerJson || {};
  ok(!!(aj.func && aj.func.F2), 'answerJson 已生成且带需求槽位 F2');
  ok(String((aj.func || {}).F2 && aj.func.F2.raw || '').includes('订单表格'), '  └ F2 内容 = 用户填的任务说明');
  ok(String((aj.func || {}).F2 && aj.func.F2.raw || '').includes('A001'), '  └ F2 内容 = 同时含上传素材正文（说明 + 素材都进需求）');

  const sess = db.loadSession(s1.body.sessionId);
  ok(sess && sess.meta.flow === 'result', '会话快照 meta.flow=result（后续改工作流配置不影响本次）');
  ok(sess && Array.isArray(sess.meta.disabledNodes) && sess.meta.disabledNodes.includes('chat'), '  └ meta.disabledNodes 快照 = ' + JSON.stringify(sess.meta.disabledNodes));

  /* 【2】项目型不受影响 */
  console.log('\n【2】项目型零回归（POST /api/session，flow=full）');
  const s2 = await post('/session', { meta: { type: 'site', project_name: '回归检查', nickname: '冒烟' } });
  ok(s2.status === 200, 'HTTP 200');
  const isQ = !!s2.body.text && Array.isArray(s2.body.options);
  const isAiErr = s2.body.kind === 'ai_error';
  ok(isQ || isAiErr, '仍正常进入问答流程（' + (isQ ? '返回第一题' : 'ai_error —— 测试账号未配 BYOK Key，属预期') + '）');
  const sess2 = db.loadSession(s2.body.sessionId);
  ok(sess2 && sess2.meta.flow === 'full', '  └ 会话 meta.flow=full');

  /* 【3】问答型守卫 */
  console.log('\n【3】问答型接口守卫（POST /api/qa）');
  const q1 = await post('/qa', { mode: K_TASK, question: '你好' });
  ok(q1.status === 400 && /不是问答型/.test(q1.body.error || ''), '单次任务型调 /qa → 400「该工作流不是问答型」');
  const q2 = await post('/qa', { mode: K_QA, question: '' });
  ok(q2.status === 400 && /请输入问题/.test(q2.body.error || ''), '空问题 → 400');
  const q3 = await post('/qa', { mode: 'not-exist-mode', question: '你好' });
  ok(q3.status === 400 && /未知工作流/.test(q3.body.error || ''), '未知工作流 → 400');
  const q4 = await post('/qa', { mode: K_QA, question: '退换货怎么走流程？' });
  ok(q4.status === 503 || q4.status === 200 || q4.status === 502, '问答型调 /qa → 已进入模型调用环节（HTTP ' + q4.status + '）');
  ok(q4.status !== 400, '  └ 未被形态/参数守卫拦下（说明链路通到 LLM 调用点）');
  if (q4.status === 503) ok(/API Key|Key/.test(q4.body.error || ''), '  └ 503 文案指向「配置自己的 API Key」：' + q4.body.error);

  /* 清理 */
  console.log('\n【清理】');
  admin.deleteMode(K_TASK); admin.deleteMode(K_QA);
  for (const sid of [s1.body.sessionId, s2.body.sessionId]) {
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(base + '/data/jai-work.db');
    raw.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    raw.close();
  }
  ok(!build.allModes().some((m) => m.mode === K_TASK || m.mode === K_QA), '临时工作流已删除；当前工作流：' + build.allModes().map((m) => m.mode).join('、'));

  console.log('\n' + (fail.length ? '❌ 失败 ' + fail.length + ' 项：\n  ' + fail.join('\n  ') : '✅ 全部通过（第二波后端链路）'));
})();
