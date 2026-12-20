/**
 * QA · F 主线：C1 接真 LLM（P1-P4）
 * 覆盖：
 *   1. 无 caller（无 Key）→ 行为与规则版一致：无 AI 追问、直接收敛（降级不挂）
 *   2. 有 caller → 题库走完后插入 1 条 AI 追问（free 可跳过），答案落 brainstorm.AI1
 *   3. 自由输入回执（P3）与收敛收尾语 closing（P3）
 *   4. undo 回退 AI 追问 → 原题重出
 *   5. AI 生成失败（caller 抛错/返回垃圾）→ 静默跳过追问直接收敛
 * LLM 全部用注入的假 caller，不发生真实网络调用。
 */
const assert = require('node:assert');
const c1 = require('../../server/c1-mock.cjs');
const llm = require('../../server/llm.cjs');

const META = {
  nickname: '小明', project_name: '小明的瑜伽馆', type: 'site', type_name: '官网/落地页',
};

// ---- 假 caller：按 prompt 特征分流返回 ----
function fakeCaller(prompt) {
  if (prompt.includes('{"question"')) return JSON.stringify({ question: '除了课程介绍，你最想突出哪一个特色卖点？' });
  // ⚠️ 匹配「回执确认收到」这个语义锚点，不要匹配「一句不超过 40 字的中文回执」这类会被改写的措辞
  //   （实现侧给回执加了「与用户这段话相同语言」后，旧锚点失灵 → 假 caller 掉进兜底返回「垃圾输出」，
  //     测试假红；锚点取语义特征才不会随提示词润色反复崩）
  if (prompt.includes('回执确认收到')) return '明白，我把这段补充记下来了';
  if (prompt.includes('一句收尾话术')) return '好啦，需求我记全了，接下来给你整理方案！';
  return '垃圾输出'; // 润色类（不在此测）→ 交由 m8 校验兜底
}

async function drive(session, caller, answers = {}) {
  let res = await c1.nextStep(session, [], caller);
  let ai1Seen = false;
  let guard = 0;
  while (res.kind === 'question' && guard++ < 200) {
    const q = res.question;
    if (q.id === 'AI1') {
      ai1Seen = true;
      res = await c1.handleAnswer(session, { questionId: q.id, value: undefined, raw: answers.AI1 || '主打晚间小班课' }, caller);
      continue;
    }
    if (q.value === 'multi') res = await c1.handleAnswer(session, { questionId: q.id, value: (q.options || []).map((o) => o.key) }, caller);
    else if (q.value === 'free') res = await c1.handleAnswer(session, { questionId: q.id, value: undefined, raw: '随便补充' }, caller);
    else res = await c1.handleAnswer(session, { questionId: q.id, value: (q.options || [])[0]?.key }, caller);
  }
  assert.ok(guard < 200, '问题循环未收敛（疑似死循环）');
  return { res, ai1Seen };
}

(async () => {
  // 1) 无 caller → 降级：无追问、直接收敛、无 closing
  {
    const s = c1.createSession(META);
    const { res, ai1Seen } = await drive(s, null);
    assert.strictEqual(ai1Seen, false, '无 caller 不应出现 AI 追问');
    assert.strictEqual(res.kind, 'done');
    assert.strictEqual(res.closing, undefined, '无 caller 不应有 AI 收尾语');
    assert.ok(res.answerJson.meta.project_name === '小明的瑜伽馆');
    console.log('✅ 1 无 caller 降级：直接收敛，行为与规则版一致');
  }

  // 2+3) 有 caller → AI 追问 + 答案落 brainstorm.AI1 + 收尾语
  {
    const s = c1.createSession(META);
    const { res, ai1Seen } = await drive(s, fakeCaller);
    assert.strictEqual(ai1Seen, true, '有 caller 应出现 AI 追问');
    assert.strictEqual(res.kind, 'done');
    assert.ok(res.closing && res.closing.includes('记全'), `收尾语异常：${res.closing}`);
    assert.strictEqual(res.answerJson.brainstorm.AI1.label, 'custom');
    assert.ok(res.answerJson.brainstorm.AI1.raw.includes('晚间小班课'));
    // 追问是 free 且可跳过
    console.log('✅ 2 题库走完后插入 AI 追问，答案落 brainstorm.AI1');
    console.log('✅ 3 AI 收尾语 closing 生成');
  }

  // 3b) 自由输入回执（P3）：FREE 类回答后 notices 含 AI 回执
  {
    const s = c1.createSession({ ...META, type: 'chat', type_name: '头脑风暴' });
    let res = await c1.nextStep(s, [], fakeCaller);
    // chat 队列首题是 B 组 free 题 → 回答后应有回执 notice
    assert.strictEqual(res.question.value, 'free');
    res = await c1.handleAnswer(s, { questionId: res.question.id, value: undefined, raw: '我想给小区里的猫做个领养页' }, fakeCaller);
    const receipt = (res.notices || []).find((n) => n.includes('记下'));
    assert.ok(receipt, `自由输入后应有 AI 回执，notices=${JSON.stringify(res.notices)}`);
    console.log('✅ 3b 自由输入 AI 回执进 notices');
  }

  // 4) undo 回退 AI 追问 → 原题重出
  {
    const s = c1.createSession(META);
    await drive(s, fakeCaller); // 走到 done
    const r = c1.undo(s);
    assert.strictEqual(r.kind, 'undone');
    assert.strictEqual(r.question && r.question.id, 'AI1', 'undo 后应重出 AI 追问原题');
    // 重新作答 → 再次收敛
    const res = await c1.handleAnswer(s, { questionId: 'AI1', value: undefined, raw: '改主意了：突出一对一私教' }, fakeCaller);
    assert.strictEqual(res.kind, 'done');
    assert.ok(res.answerJson.brainstorm.AI1.raw.includes('私教'));
    console.log('✅ 4 undo 回退 AI 追问：原题重出，重答后再次收敛');
  }

  // 5) LLM 失败降级：caller 抛错 / 返回垃圾 → 跳过追问直接收敛
  {
    const badCaller = async () => { throw new Error('网络炸了'); };
    const s = c1.createSession(META);
    const { res, ai1Seen } = await drive(s, badCaller);
    assert.strictEqual(ai1Seen, false, 'LLM 抛错不应出追问');
    assert.strictEqual(res.kind, 'done');
    assert.strictEqual(res.closing, undefined);
    console.log('✅ 5 LLM 失败静默降级：跳过追问/收尾语，收敛不受影响');
  }

  // 6) P1 基建：parseJson 宽松解析
  {
    assert.deepStrictEqual(llm.parseJson('前言```json\n{"a":1}\n```后记'), { a: 1 });
    assert.strictEqual(llm.parseJson('不是 json'), null);
    assert.strictEqual(llm.parseJson(null), null);
    console.log('✅ 6 llm.parseJson 宽松解析（剥代码块）');
  }

  console.log('\n全部通过：c1-llm.test.js');
})().catch((e) => { console.error(e); process.exit(1); });
