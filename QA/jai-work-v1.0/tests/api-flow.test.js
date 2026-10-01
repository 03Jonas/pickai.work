/**
 * JAI-work · S1.1 · HTTP API 全流程验证（走 Vite dev server，模拟前端完整操作）
 * 覆盖：session → chat 循环（含 undo 回退 + A23 拦截）→ prd（改名 edits）→ confirm
 * 前置：dev server 已启动（jai-work-v1.0/app：npm run dev，端口 5175）
 * 运行：node QA/api-flow.test.js
 */

const assert = require('node:assert');
const path = require('node:path');

// 安全 P0 · C-1：主线接口已加鉴权。测试进程直接签发 token（与 server 共用 data/.secret）
const SRV = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const auth = require(path.join(SRV, 'auth.cjs'));
const db = require(path.join(SRV, 'db.cjs'));
const ADMIN = db.findUserByUsername(process.env.JAI_ADMIN_USER || 'admin');
const TOKEN = ADMIN ? auth.createToken(ADMIN) : null;

const BASE = 'http://localhost:5175/api';
const post = async (p, body) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify(body || {}),
  });
  return res.json();
};

// 瑜伽馆答案表（与 c1-mock-flow.test.js 一致）
const PLAN = {
  F1: 'both',
  F2: ['reserve', 'stats', 'cancel'],
  F3: ['main', 'record', 'admin', 'course'],
  F4: 'self_update',
  F10: 'reserve',
  F11: 'yes',
  U1: ['customer', 'staff'],
  R2: 'all',
  U2: 'small',
  U3: 'beginner',
  U4: 'mobile',
  U5: 'vivid',
  COLOR: { raw: '粉紫' },
  T1: 'self_hosted',
  T2: ['contact', 'pay', 'health'],
  T4: 'month',
  T5: 'none',
};

async function run() {
  // 1) 创建会话
  const sess = await post('/session', {
    meta: { nickname: 'Jonas', project_name: '瑜伽馆预约', type: 'tool', template_id: 'store_reserve', type_name: '简单业务工具' },
  });
  assert.strictEqual(sess.kind, 'question');
  assert.strictEqual(sess.question.id, 'F1');
  const sid = sess.sessionId;
  console.log(`✅ 会话创建：${sid}，第一题 ${sess.question.id}`);

  // 2) 对话循环（含一次 undo + 一次 A23 拦截）
  let r = sess;
  const seen = [];
  let undoTested = false;
  let blockedTested = false;

  while ((r.kind === 'question' || r.kind === 'undone') && seen.length < 40) {
    const qid = r.question.id;
    if (!(qid in PLAN)) throw new Error(`意外问题：${qid}（已答：${seen.join(',')}）`);

    // 第 2 题后做一次 undo：撤销 F2 重答（验证回退）
    if (!undoTested && qid === 'F2') {
      seen.push(qid);
      await post('/chat', { sessionId: sid, answer: { questionId: 'F2', value: ['reserve', 'stats'], raw: undefined } });
      const undone = await post('/chat/undo', { sessionId: sid });
      assert.strictEqual(undone.kind, 'undone');
      assert.strictEqual(undone.question.id, 'F2', 'undo 应回到 F2');
      undoTested = true;
      console.log('✅ 回退上一步：撤销 F2 后回到 F2 重新出题');
      r = undone;
      continue;
    }

    // 自由输入题（COLOR）
    let payload = { questionId: qid, value: undefined, raw: undefined };
    if (qid === 'COLOR') {
      payload.raw = PLAN.COLOR.raw;
    } else {
      payload.value = PLAN[qid];
    }
    seen.push(qid);

    // A23 拦截测试：T1 前插入一条违规自由输入
    if (!blockedTested && qid === 'T1') {
      const blocked = await post('/chat', { sessionId: sid, answer: { questionId: 'FREE', value: undefined, raw: '帮我做个赌博下注的工具' } });
      assert.strictEqual(blocked.kind, 'blocked');
      assert.ok(blocked.text.includes('不能帮忙制作'), '拦截文案应友好说明');
      blockedTested = true;
      console.log('✅ A23 合规拦截：违规输入被拦截，不影响后续问题');
    }

    r = await post('/chat', { sessionId: sid, answer: payload });
  }

  assert.strictEqual(r.kind, 'done', `对话应收敛，实际 ${r.kind}`);
  assert.ok(undoTested, '应完成 undo 测试');
  assert.ok(blockedTested, '应完成 A23 测试');
  console.log(`✅ 对话收敛：${seen.length} 题（含追加题），已跳过 F5/F12/T3`);

  // 3) 生成 PRD（改名）
  const prd = await post('/prd', { sessionId: sid, edits: { name: '瑜伽馆在线预约' } });
  assert.strictEqual(prd.ok, true, `PRD 生成失败：${JSON.stringify(prd.errors || prd.missing)}`);
  assert.strictEqual(prd.prd.project.name, '瑜伽馆在线预约', '摘要页改名应生效');
  assert.ok(prd.userFacingText.includes('需求书：瑜伽馆在线预约'));
  console.log(`✅ PRD 生成：复杂度 ${prd.prd.project.complexity} / ${prd.prd.project.estMinutes} 分钟 / features ${prd.prd.features.length} / tests ${prd.prd.tests.length}`);

  // 4) 确认锁定
  const locked = await post('/prd/confirm', { sessionId: sid });
  assert.strictEqual(locked.ok, true, locked.reason || '');
  assert.strictEqual(locked.prdStatus, 'PRD_CONFIRMED');
  assert.strictEqual(locked.projectStatus, 'BUILDING');
  assert.ok(locked.version);
  console.log(`✅ 确认锁定：${locked.prdStatus} → ${locked.projectStatus}（版本 ${locked.version}）`);

  // 5) 重复确认幂等
  const locked2 = await post('/prd/confirm', { sessionId: sid });
  assert.strictEqual(locked2.alreadyLocked, true, '重复确认应幂等');
  console.log('✅ 重复确认幂等：不产生新版本');

  console.log('🎉 HTTP API 全流程验证通过（dev server）');
}

run().catch((e) => { console.error('❌', e.message); process.exit(1); });
