/**
 * JAI-work · S1.1 前端 · C1 对话引擎（规则版 Mock，供前端界面跑通）
 * 说明：S1.1 用规则驱动替代 LLM（确定性优先），输出与 C2 引擎完全兼容的 answer_json（见 QA/fixtures/c2-answers.js）
 *       规则来源：对话脚本 v1.2（问题模板 + R2 角色追加 / R3 类型跳过 / R4 前置覆盖 / A23 拦截 / C8 冲突）
 *       演进：接真 LLM 时保留本文件的会话骨架，替换"出题/判答"为 LLM 调用即可
 */

const {
  QUESTION_MAP, buildQuestionQueue, checkBlocked, PAY_DEMOTE_NOTICE,
} = require('./question-bank.cjs');

// ---- 会话创建 ----
function createSession(meta) {
  return {
    id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    meta: {
      nickname: meta.nickname || '朋友',
      project_name: meta.project_name || '',
      type: meta.type,
      template_id: meta.template_id || null,
      type_name: meta.type_name || '',
      username: meta.username || null, // S1.4：登录用户归属（/api/my/tasks 按此过滤）
      doc_text: meta.doc_text || null, // 「上传文档」入口抽取的文本（随会话携带）
      doc_name: meta.doc_name || null,
    },
    answers: { func: {}, user: {}, tech: {}, brainstorm: {} },
    defaults: [],
    conflicts_resolved: [],
    undoStack: [],       // 回答前快照栈（A2 回退上一步）
    queue: buildQuestionQueue(meta.type),
    extraQueue: [],      // 追加问题（R2 员工权限 / COLOR 主色调）
    idx: 0,
    done: false,
    answerJson: null,
    history: [],         // 对话历史（前端渲染用）
  };
}

// ---- 取下一题（处理 extraQueue + askIf 跳过 + 自动引用） ----
function nextQuestion(session, notices) {
  // 追加问题优先
  if (session.extraQueue.length > 0) {
    const id = session.extraQueue.shift();
    return wrapQuestion(session, QUESTION_MAP[id], notices);
  }
  // 主队列推进（askIf 不满足 → 自动引用跳过）
  while (session.idx < session.queue.length) {
    const id = session.queue[session.idx];
    session.idx += 1;
    const q = QUESTION_MAP[id];
    if (!q) continue;
    const ctx = { type: session.meta.type, ...session.answers };
    if (q.askIf && !q.askIf(ctx)) {
      autoReference(session, id);
      continue;
    }
    return wrapQuestion(session, q, notices);
  }
  // 队列走完 → 收敛
  session.done = true;
  session.answerJson = buildAnswerJson(session);
  return { kind: 'done', notices, answerJson: session.answerJson, progress: progressOf(session) };
}

// 自动引用跳过（R4）：F12 依赖 F1/F3；T3 依赖 F11
function autoReference(session, id) {
  const { func, tech } = session.answers;
  if (id === 'F12') {
    const f1 = func.F1?.label;
    const f3 = func.F3?.labels || [];
    if (f1 === 'both') {
      func.F12 = { label: 'both', raw: '两边都能看（沿用主要用途的选择）' };
    } else if (f3.includes('record')) {
      func.F12 = { label: 'user', raw: '使用者自己也能看（沿用页面清单的选择）' };
    }
    session.conflicts_resolved.push(`F12 前置覆盖：已选${f1 === 'both' ? '主要用途两边都用' : '记录页'}，直接引用不重复问`);
  }
  if (id === 'T3' && func.F11) {
    const yes = func.F11.label === 'yes';
    tech.T3 = yes
      ? { label: 'yes', raw: '需要登录（沿用注册账号的选择）' }
      : { label: 'no', raw: '无需登录（沿用注册账号的选择）' };
  }
}

function wrapQuestion(session, q, notices) {
  const isExtra = q.id === 'R2' || q.id === 'COLOR';
  const options = q.optionsByType ? q.optionsByType[session.meta.type] : (q.options || []);
  return {
    kind: 'question',
    notices,
    question: {
      id: q.id,
      section: q.section,
      label: q.label,
      text: q.text,
      value: q.value,           // single / multi / free
      optional: !!q.optional,   // 可跳过（主色调）
      options: options || [],
      isExtra,
    },
    progress: progressOf(session),
  };
}

function progressOf(session) {
  const total = session.queue.length;
  const doneCount = Math.min(session.idx, total);
  const prev = session.queue[session.idx - 1];
  const section = session.idx <= 0
    ? (session.queue[0]?.startsWith('B') ? 'brainstorm' : 'func')
    : prev?.startsWith('U') ? 'user'
      : prev?.startsWith('T') ? 'tech'
        : prev?.startsWith('B') ? 'brainstorm' : 'func';
  return { total, done: doneCount, section };
}

// ---- 回答处理 ----
function handleAnswer(session, payload) {
  const { questionId, value, raw } = payload || {};
  const notices = [];

  // A23 合规拦截：自由输入先过词库
  if (questionId === 'FREE' && raw) {
    const hit = checkBlocked(raw);
    if (hit) {
      if (hit.type === 'blocked') {
        return {
          kind: 'blocked',
          text: `抱歉，${session.meta.nickname}，涉及「${hit.word}」的内容 JAI-work 不能帮忙制作，这是平台规定，请理解。\n\n不过，如果你实际需要的是正常的网站 / 工具，我可以帮你做。`,
        };
      }
      notices.push(`提醒：医疗健康类需求可以做健康科普 / 信息展示类，但不能做诊断、开药、治疗建议类功能（这是平台合规红线）。`);
    }
  }

  const q = QUESTION_MAP[questionId];
  if (!q) return nextQuestion(session, notices);

  // A23 合规拦截：所有自由输入题（free）先过词库（头脑风暴 B 组 / 主色调等同样生效）
  if (raw && q.value === 'free' && questionId !== 'FREE') {
    const hit = checkBlocked(raw);
    if (hit) {
      if (hit.type === 'blocked') {
        return {
          kind: 'blocked',
          text: `抱歉，${session.meta.nickname}，涉及「${hit.word}」的内容 JAI-work 不能帮忙制作，这是平台规定，请理解。\n\n不过，如果你实际需要的是正常的网站 / 工具，我可以帮你做。`,
        };
      }
      notices.push(`提醒：医疗健康类需求可以做健康科普 / 信息展示类，但不能做诊断、开药、治疗建议类功能（这是平台合规红线）。`);
    }
  }

  // 回答前压栈（撤销上一步支持）
  const isExtra = ['R2', 'COLOR', 'CONFLICT1'].includes(questionId);
  session.undoStack.push(JSON.stringify({
    answers: session.answers,
    defaults: session.defaults,
    conflicts_resolved: session.conflicts_resolved,
    idx: session.idx,
    extraQueue: session.extraQueue,
    last: { id: questionId, isExtra },
  }));
  if (session.undoStack.length > 30) session.undoStack.shift(); // 限制栈深

  // 存入答案字典（R2/COLOR/CONFLICT1 为流程性字段，不落标准答案）
  if (!['R2', 'COLOR', 'CONFLICT1'].includes(questionId) && ['func', 'user', 'tech', 'brainstorm'].includes(q.section)) {
    setAnswer(session, q, value, raw);
  }

  // ---- 副作用 ----
  // R2：U1 含员工 → 追加员工权限问题
  if (questionId === 'U1' && (value || []).includes('staff') && !session.extraQueue.includes('R2')) {
    session.extraQueue.push('R2');
  }
  // U5 后追加主色调（可选）
  if (questionId === 'U5') session.extraQueue.push('COLOR');
  // 主色调并入 U5（color + raw）
  if (questionId === 'COLOR' && raw && raw.trim()) {
    const u5 = session.answers.user.U5;
    if (u5) {
      u5.color = raw.trim();
      u5.raw = `${u5.raw}（主色 ${raw.trim()}）`;
    }
  }
  // R2 员工权限答案并入 U1.raw
  if (questionId === 'R2') {
    const choice = value === 'all' ? '员工可看全部记录' : '员工只能代客操作，看不到名单';
    session.answers.user.U1.raw = `${session.answers.user.U1.raw}（${choice}）`;
  }
  // T2 命中 pay → 降级说明 + defaults
  if (questionId === 'T2' && (value || []).includes('pay')) {
    notices.push(PAY_DEMOTE_NOTICE);
    if (!session.defaults.some((d) => d.item === '在线支付')) {
      session.defaults.push({ item: '在线支付', value: '第二期增量', reason: '支付显著增加复杂度与合规要求' });
    }
  }
  // C8 冲突检测：F11=no 但 F12=user/both
  if (questionId === 'F11' && value === 'no') {
    const f12 = session.answers.func.F12?.label;
    if (f12 === 'user' || f12 === 'both') {
      notices.push(`注意到一个矛盾：你说不用注册登录，但又想让使用者看到自己的记录——不登录就没法区分是谁的。你想怎么处理？`);
      session.extraQueue.unshift('CONFLICT1');
    }
  }
  if (questionId === 'CONFLICT1') {
    if (value === 'fill_info') {
      session.answers.func.F12 = { label: 'user', raw: '使用者自己也能看（填名字电话即可区分）' };
      session.conflicts_resolved.push('#1 不用注册 vs 使用者看记录 → 填名字电话区分');
    } else {
      session.answers.func.F11 = { label: 'yes', raw: '需要注册账号（为解决冲突改为注册）' };
      session.conflicts_resolved.push('#1 不用注册 vs 使用者看记录 → 改为注册账号');
    }
  }

  // 小节小结话术（下一题节切换时插入）
  const nextId = session.extraQueue.length > 0 ? session.extraQueue[0] : session.queue[session.idx];
  if (nextId === 'U1') notices.push(`功能这块我记下了。接下来我问几个关于"给谁用"的问题。`);
  if (nextId === 'T1') notices.push(`使用者的情况我了解了。最后确认几个技术上的小问题。`);

  return nextQuestion(session, notices);
}

// ---- 写入答案字典（对齐 C2 fixture 结构） ----
function setAnswer(session, q, value, raw) {
  const sec = session.answers[q.section];
  const type = session.meta.type;

  // 选项 key → 展示文案（label）
  const optionLabel = (key) => {
    const opts = q.optionsByType ? q.optionsByType[type] : q.options;
    const found = (opts || []).find((o) => o.key === key);
    return found ? found.label : key;
  };

  if (q.value === 'multi') {
    const keys = Array.isArray(value) ? value : [];
    // exclusive 处理：T2 选 none 时清掉其他
    const clean = q.exclusive && keys.includes(q.exclusive) ? [q.exclusive] : keys;
    const labels = clean.map(optionLabel);
    sec[q.id] = {
      labels: clean,
      raw: raw && raw.trim() ? `${labels.join('、')}（补充：${raw.trim()}）` : labels.join('、'),
    };
  } else if (q.value === 'free') {
    sec[q.id] = { label: 'custom', raw: raw || '' };
  } else {
    const label = optionLabel(value);
    sec[q.id] = {
      label: value,
      raw: raw && raw.trim() ? `${label}（补充：${raw.trim()}）` : label,
    };
  }
}

// ---- 回退上一步（A2：撤销最后一条回答，回到该问题重新作答） ----
function undo(session) {
  if (!session.undoStack || session.undoStack.length === 0) {
    return { kind: 'undo-empty', notices: [], question: null, progress: progressOf(session) };
  }
  const snap = JSON.parse(session.undoStack.pop());
  session.answers = snap.answers;
  session.defaults = snap.defaults;
  session.conflicts_resolved = snap.conflicts_resolved;
  session.idx = snap.idx;
  session.extraQueue = snap.extraQueue;
  // 追加题 → 放回队首重新出题；主队列题 → idx 退回，重新出题
  if (snap.last.isExtra) {
    session.extraQueue.unshift(snap.last.id);
  } else {
    session.idx = Math.max(0, session.idx - 1);
  }
  const res = nextQuestion(session, []);
  res.kind = 'undone';
  return res;
}

// ---- 组装 C2 答案字典（对齐 QA/fixtures/c2-answers.js） ----
function buildAnswerJson(session) {
  const brainstorm = session.answers.brainstorm || {};
  return {
    meta: { ...session.meta },
    func: session.answers.func,
    user: session.answers.user,
    tech: session.answers.tech,
    // 头脑风暴沉淀（仅 chat 入口有值；C2 normalize 忽略未知段，不影响生成）
    ...(Object.keys(brainstorm).length > 0 ? { brainstorm } : {}),
    defaults: session.defaults,
    pending: [],
    conflicts_resolved: session.conflicts_resolved,
  };
}

module.exports = { createSession, handleAnswer, nextQuestion, undo, buildAnswerJson };
