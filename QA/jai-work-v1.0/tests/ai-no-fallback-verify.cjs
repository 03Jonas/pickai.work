#!/usr/bin/env node
/**
 * 回归验证：需求摘要 / 需求书**禁止兜底**（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/ai-no-fallback-verify.cjs
 *
 * 用户要求：AI 没生成出来（连接失败 / 无可用 Key）时，**直接出「重新连接」重试**，
 *           不要展示规则拼装的兜底内容 —— 兜底看着「正常」，用户会把规则拼装
 *           误当成 AI 的理解结果，一路确认下去整个循环就错了。
 *
 * 覆盖：
 *   【静态契约】源码里不得再存在兜底路径
 *     ① `aiSummaryView` 无 caller → 返回 error（不再是 {view:null,error:null}）
 *     ② 不得出现「回退规则版」「回退模板」这类静默降级文案
 *     ③ `/prd` 的 AI 摘要分节 / 正文重写失败或不可用 → 必须设 `result.aiError`
 *     ④ SummaryPage 不得再有 `buildItems` 固定格式兜底
 *     ⑤ 摘要页 / 需求书页必须存在「AI 内容为空即报错」的分支
 *   【运行时】无 BYOK Key 的用户真实走接口
 *     ⑥ `/api/summary/regenerate` → `ok:false, errorCode:NO_LLM_KEY`
 *     ⑦ `/api/prd` → 返回体带 `aiError`（前端据此报错 + 重试）
 *
 * 手法：临时端口起新代码实例；造 1 个**未绑 Key** 的用户 + 1 个已收敛会话；测完删除（零残留）。
 */
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const c1 = require(path.join(ROOT, 'server/c1-mock.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3202);
const API = `http://127.0.0.1:${PORT}/api`;
const TS = Date.now().toString(36);
const UNAME = `t_nofb_${TS}`;
const PWD = 'Passw0rd123';

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

async function waitReady(timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${API}/meta`);
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(300);
  }
  return false;
}

(async () => {
  console.log('需求摘要 / 需求书 · 禁止兜底 回归');

  // ---------- 【静态契约】源码不得再含兜底路径 ----------
  const idx = src('server/index.cjs');
  const sum = src('app/src/pages/SummaryPage.jsx');
  const prd = src('app/src/pages/PrdPage.jsx');

  // ① aiSummaryView 无 caller → error（关键：不能再是 error: null）
  const mSumView = idx.match(/async function aiSummaryView[\s\S]*?\n\}/);
  const sumViewBody = mSumView ? mSumView[0] : '';
  check('① aiSummaryView 无 caller → 返回 NO_LLM_KEY（不再 error:null）',
    /if \(!caller\)[\s\S]{0,200}NO_LLM_KEY/.test(sumViewBody) && !/if \(!caller\)[^\n]*return \{ view: null, error: null \}/.test(sumViewBody),
    sumViewBody.slice(0, 120));

  // ② 不得再有静默降级文案
  check('② 无「回退规则版」静默降级', !idx.includes('回退规则版'));
  check('② 无「AI 需求总结失败，回退模板」静默降级', !idx.includes('回退模板'));
  check('② 无「跳过 AI 需求总结」静默降级', !idx.includes('跳过 AI 需求总结'));

  // ③ /prd 的失败/不可用分支必须设 aiError
  check('③ /prd 摘要分节不可用 → 设 aiError', /无可用 LLM caller（该用户未绑定 Key？）[\s\S]{0,200}result\.aiError = \{ code: 'NO_LLM_KEY'/.test(idx));
  check('③ /prd 摘要分节异常 → 设 aiError', /AI 需求总结失败[\s\S]{0,200}result\.aiError = \{ code: 'LLM_UNAVAILABLE'/.test(idx));
  check('③ /prd 正文重写不可用 → 设 aiError', /无可用 LLM caller → 标记 aiError[\s\S]{0,200}result\.aiError = \{ code: 'NO_LLM_KEY'/.test(idx));

  // ④ SummaryPage 不得再有 buildItems 固定格式兜底
  check('④ SummaryPage 已删除 buildItems 兜底', !/function buildItems/.test(sum));
  check('④ SummaryPage 无「固定格式兜底」调用', !/buildItems\(/.test(sum));

  // ⑤ 两页都必须有「AI 内容为空即报错」分支
  check('⑤ 摘要页：无 AI 内容 → 报错', /!hasAiSummary/.test(sum));
  check('⑤ 需求书页：无 AI 正文 → 报错', /prdData\.aiError \|\| !hasBody/.test(prd));

  // ---------- 【运行时】无 Key 用户真实走接口 ----------
  // 造用户（未绑任何 BYOK Key）+ 已收敛会话
  const uid = `u_nofb_${TS}`;
  db.saveUser({
    id: uid, username: UNAME, email: `${UNAME}@test.local`,
    password_hash: auth.hashPassword(PWD), role: 'user', status: 'active',
    created_at: new Date().toISOString(), group_id: db.UNGROUPED_USER_GROUP_ID,
  });
  const user = db.findUserByUsername(UNAME);
  const session = c1.createSession({
    nickname: 't', project_name: `T兜底验证-${TS}`, type: 'site', type_name: '网站',
    userId: user.id, username: user.username,
  });
  session.answerJson = c1.buildAnswerJson(session);
  // F2（核心功能）不在 C2 的中性默认表里 —— 必须显式给，否则 /prd 直接卡在必填校验（ok:false），
  // 走不到「AI 生成」环节，就测不到本次要验的 aiError。
  session.answerJson.func.F2 = { label: 'custom', raw: '记录与展示核心数据' };
  session.done = true;
  db.saveSession(session);

  proc = spawn(process.execPath, ['server/index.cjs'], {
    cwd: ROOT, env: { ...process.env, JAI_SERVER_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let boot = '';
  proc.stdout.on('data', (d) => { boot += d; });
  proc.stderr.on('data', (d) => { boot += d; });

  try {
    const ok = await waitReady();
    check('服务就绪（临时端口）', ok, ok ? '' : boot.slice(-300));
    if (!ok) throw new Error('服务未就绪');

    const token = auth.createToken(user);
    const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const post = async (p, b) => {
      const r = await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b) });
      return { status: r.status, data: await r.json().catch(() => ({})) };
    };

    // ⑥ 摘要重生成：无 Key → NO_LLM_KEY（不再静默成功）
    const r6 = await post('/summary/regenerate', { sessionId: session.id });
    check('⑥ /summary/regenerate 无 Key → ok:false + NO_LLM_KEY',
      r6.data.ok === false && r6.data.errorCode === 'NO_LLM_KEY',
      JSON.stringify(r6.data).slice(0, 200));

    // ⑦ 需求书：无 Key → 返回体带 aiError（前端据此报错 + 重试，不展示规则骨架）
    const r7 = await post('/prd', { sessionId: session.id });
    check('⑦ /prd 无 Key → 带 aiError',
      !!r7.data.aiError && !!r7.data.aiError.code,
      JSON.stringify(r7.data).slice(0, 240));
    check('⑦ /prd 仍返回 ok（骨架在，但前端不渲染它）', r7.data.ok === true, `ok=${r7.data.ok}`);
  } catch (e) {
    check('运行时用例执行', false, e.message);
  } finally {
    // 清理：停服务 + 删测试数据（零残留）
    try { if (proc) proc.kill(); } catch { /* ignore */ }
    await sleep(400);
    try { db.db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id); } catch { /* ignore */ }
    try { db.db.prepare('DELETE FROM users WHERE id = ?').run(user.id); } catch { /* ignore */ }
  }

  const leftU = db.db.prepare("SELECT COUNT(*) n FROM users WHERE username LIKE 't_nofb_%'").get().n;
  const leftS = db.db.prepare("SELECT COUNT(*) n FROM sessions WHERE id = ?").get(session.id).n;
  check('测试后零残留（用户 / 会话已清）', leftU === 0 && leftS === 0, `users=${leftU} sessions=${leftS}`);

  console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}`);
  process.exit(fail ? 1 : 0);
})();
