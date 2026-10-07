/**
 * 单次任务型「增加版本」流程分支 —— 针对性验证（**无需 LLM**）
 *
 * 背景：任务落库此前**漏写 flow** → `/api/my/tasks` 一律回退 'full' →
 *   单次任务型（flow=result）项目被当成项目型，「增加版本」误走「继续迭代」（多轮需求对话）。
 *   正确：仍走单次任务型流程（提交输入 → 直接出结果）。
 *
 * 覆盖：
 *   A. 数据前提：存在 result 型工作流；flowOf 口径正确（iterate 仍为 full）
 *   B. 列表接口：无 flow 的存量任务按 mode 反推为 'result'
 *   C. 建会话：重名拦截仍生效；仅「归属自己的 iterateOf」豁免；result 型建会话即收敛
 *
 * 收尾：删除本脚本新建的 task / session，不污染数据。
 * 运行：连本地 **3199**（新代码实例，非用户常驻的 3101）。
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));

const BASE = 'http://127.0.0.1:3199/api';
const admin = db.findUserByUsername('admin');
if (!admin) { console.error('✗ admin 用户不存在，无法验证'); process.exit(1); }
const token = auth.createToken(admin);

let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
async function post(p, body) {
  const res = await fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function get(p) {
  const res = await fetch(BASE + p, { headers: H });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const createdTasks = [];
const createdSessions = [];

(async () => {
  console.log('— A. 数据前提 / flowOf 口径 —');
  const modes = build.allModes().map((x) => x.mode || x);
  const resultMode = modes.find((m) => build.flowOf(m) === 'result');
  check('存在 flow=result 的工作流', !!resultMode, `modes=${modes.join(',')}`);
  check('flowOf(iterate) 仍为 full（项目型不受影响）', build.flowOf('iterate') === 'full', build.flowOf('iterate'));
  if (!resultMode) { console.log('\n✗ 缺少 result 型工作流，无法继续'); process.exit(1); }
  console.log(`     使用 result 型工作流：${resultMode}`);

  console.log('\n— B. 列表接口：存量任务（无 flow）按 mode 反推 —');
  const stamp = Date.now().toString(36);
  const tid = `t_zzflow${stamp}`;
  const pname = `ZZ流程分支验证${stamp.slice(-4)}`;
  db.saveTask({
    taskId: tid, sessionId: null, projectId: `p_${tid}`,
    projectName: pname, version: 'v1.0.0', status: 'DELIVERED',
    mode: resultMode, sessionUsername: admin.username, userId: admin.id,
    startedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
  });
  createdTasks.push(tid);
  const mine = await get('/my/tasks');
  const row = (mine.data.tasks || []).find((t) => t.taskId === tid);
  check('列表返回该任务', !!row);
  check('无 flow 的存量任务按 mode 反推 = result', !!row && row.flow === 'result', row && row.flow);

  console.log('\n— C. 建会话：重名拦截与豁免 —');
  const r1 = await post('/session', { meta: { type: resultMode, project_name: pname, type_name: '流程验证' } });
  check('同名且无 iterateOf → 409 拦截（拦截未被削弱）', r1.status === 409, `status=${r1.status}`);
  const r2 = await post('/session', { meta: { type: resultMode, project_name: pname, type_name: '流程验证', iterateOf: 't_not_exist_zz' } });
  check('iterateOf 指向不存在的任务 → 仍 409（不误豁免）', r2.status === 409, `status=${r2.status}`);
  const r3 = await post('/session', { meta: { type: resultMode, project_name: pname, type_name: '流程验证', iterateOf: tid } });
  check('iterateOf 属于自己 → 豁免重名，建会话成功（200）', r3.status === 200 && !!r3.data.sessionId, JSON.stringify(r3.data).slice(0, 200));
  const sid = r3.data.sessionId;
  if (sid) {
    createdSessions.push(sid);
    const sess = db.loadSession(sid);
    check('会话 flow 快照 = result（task.flow 写入的来源）', sess?.meta?.flow === 'result', sess?.meta?.flow);
    check('单次任务型建会话即收敛（done=true，不多轮问答）', sess?.done === true, sess && sess.done);
    check('响应为 direct 直通（kind=done）', r3.data.kind === 'done' && r3.data.direct === true, JSON.stringify(r3.data).slice(0, 120));
  }

  console.log('\n— 清理 —');
  for (const id of createdSessions) db.deleteSession(id);
  for (const id of createdTasks) db.deleteTask(id);
  const goneTask = !db.loadTask(tid);
  const goneSess = !sid || !db.loadSession(sid);
  check('测试 task / session 已清理', goneTask && goneSess);

  console.log(`\n${failed === 0 ? '✅ 全部通过' : '❌ 存在失败'}：${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e); process.exit(1); });
