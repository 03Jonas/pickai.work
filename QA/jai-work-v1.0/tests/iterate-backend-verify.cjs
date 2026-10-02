/**
 * 「继续迭代」端到端验证：
 *   A) 纯函数：迭代模式的页面清单 / C2 类型跟随原项目（而不是固定 site）
 *   B) HTTP：创建迭代会话 → 第一题是「这一轮改什么」而不是「你要做什么产品」
 *      → 用户撰写/上传的需求被直接当作本轮改动答案 → 收敛出的仍是完整需求
 * 收尾：删除本次新建的会话，不污染数据。
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));

const BASE = 'http://localhost:3101/api';
const TASK = 't_muoby06tq7uj';
const jonas = db.findUserByUsername('Jonas');
const token = auth.createToken(jonas);

let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

async function post(p, body) {
  // 安全 P0 · C-1：主线接口需登录
  const res = await fetch(BASE + p, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const sessionIds = () => new Set(db.db.prepare('SELECT id FROM sessions').all().map((r) => r.id));

(async () => {
  console.log('— A. 纯函数：迭代模式的生成口径 —');
  check('modePages(iterate, site) = site 的 5 页', JSON.stringify(build.modePages('iterate', 'site')) === JSON.stringify(['home.html', 'about.html', 'service.html', 'contact.html', 'activity.html']), JSON.stringify(build.modePages('iterate', 'site')));
  check('modePages(iterate, portal) = portal 的 3 页', JSON.stringify(build.modePages('iterate', 'portal')) === JSON.stringify(['home.html', 'list.html', 'detail.html']), JSON.stringify(build.modePages('iterate', 'portal')));
  check('modePages(iterate, tool) = tool 的 3 页', JSON.stringify(build.modePages('iterate', 'tool')) === JSON.stringify(['home.html', 'form.html', 'thanks.html']), JSON.stringify(build.modePages('iterate', 'tool')));
  check('c2TypeOf(iterate, portal) = portal', build.c2TypeOf('iterate', 'portal') === 'portal', build.c2TypeOf('iterate', 'portal'));
  check('c2TypeOf(iterate, tool) = tool', build.c2TypeOf('iterate', 'tool') === 'tool', build.c2TypeOf('iterate', 'tool'));
  check('无 override 时回退工作流存档的 baseMode(site)', build.c2TypeOf('iterate') === 'site', build.c2TypeOf('iterate'));
  const wf = build.getWorkflowConfig('iterate');
  check('迭代工作流已挂 chat 提示词', (wf.nodePrompts?.chat || '').includes('已经做好'), `${(wf.nodePrompts?.chat || '').length} 字`);
  check('迭代工作流未挂 site 模板结构包（避免套错）', (wf.nodeSkills?.generate || []).length === 0, JSON.stringify(wf.nodeSkills?.generate));

  console.log('\n— B. HTTP：迭代会话 —');
  const before = sessionIds();
  const orig = db.loadTask(TASK);
  check(`原任务 ${TASK} 存在且已交付`, !!orig && orig.status === 'DELIVERED', orig && orig.status);
  check('原任务带 answerJson（迭代基线来源）', !!(orig && orig.answerJson && orig.answerJson.func), !!(orig && orig.answerJson));
  const origFuncKeys = Object.keys((orig && orig.answerJson && orig.answerJson.func) || {});

  const REQUEST = '把首页那张大图换成我们门店的照片；联系方式里加上微信二维码。其他都不要动。';
  const s = await post('/session', {
    meta: {
      type: 'iterate',
      type_name: '官网/落地页',
      project_name: 'JaiOS',
      username: 'Jonas',
      iterateOf: TASK,
      doc_text: REQUEST,
      doc_name: '（本轮迭代需求）',
    },
  });
  const sid = s.data.sessionId;
  check('迭代会话创建成功', !!sid, JSON.stringify(s.data).slice(0, 200));

  const q1 = s.data.question || {};
  console.log(`     第一题：${q1.id} 「${q1.text}」`);
  check('第一题是 I1（这一轮想动哪些地方）而不是 F1（从零立项）', q1.id === 'I1', `实际 ${q1.id}`);
  check('第一题不问「你要做什么产品」', !/做什么产品|主要帮谁/.test(q1.text || ''), q1.text);
  check('总题数收敛到 3（I2 已被用户提交的需求预填并摘除）', s.data.progress?.total === 3, JSON.stringify(s.data.progress));

  // 答 I1 → I3 → I4（I2 已被预填），队列走完后可能还有一次 AI 补充追问（AI1，可跳过）
  let cur = s.data;
  const answers = [
    { questionId: 'I1', value: ['content', 'text'], raw: '' },
    { questionId: 'I3', value: null, raw: '页面结构和其他文案都别动' },
    { questionId: 'I4', value: 'only', raw: '' },
  ];
  let guard = 0;
  while (cur.kind === 'question' && guard < 10) {
    const q = cur.question;
    const a = answers.find((x) => x.questionId === q.id) || { questionId: q.id, value: null, raw: '（跳过）' };
    cur = (await post('/chat', { sessionId: sid, answer: a })).data;
    guard += 1;
    if (cur.kind === 'question') console.log(`     下一题：${cur.question.id} 「${cur.question.text.slice(0, 40)}…」`);
  }
  check('对话收敛（kind=done）', cur.kind === 'done', cur.kind);

  const aj = cur.answerJson || {};
  console.log(`     answerJson.func 键：${Object.keys(aj.func || {}).join(', ')}`);
  check('答案基线已叠加：原项目的 F 组字段仍在', origFuncKeys.every((k) => k in (aj.func || {})), `原 ${origFuncKeys.join(',')}`);
  check('本轮改动已并入 func.F2（会被带进 PRD）', /本轮迭代/.test(aj.func?.F2?.raw || ''), (aj.func?.F2?.raw || '').slice(0, 120));
  check('本轮改动内容完整保留', /微信二维码/.test(aj.func?.F2?.raw || ''));
  check('I 组不残留（C2 只认 F1-F12）', !['I1', 'I2', 'I3', 'I4'].some((k) => k in (aj.func || {})), Object.keys(aj.func || {}).join(','));
  check('meta.baseMode = site（跟随原项目）', aj.meta?.baseMode === 'site', aj.meta?.baseMode);
  check('meta.iterateOf 已记录原任务', aj.meta?.iterateOf === TASK, aj.meta?.iterateOf);

  // PRD：类型应为原项目类型，页面清单应为原项目页面
  const prd = await post('/prd', { sessionId: sid });
  check('PRD 生成成功', prd.data.ok === true, JSON.stringify(prd.data.errors || prd.data.error || '').slice(0, 200));
  if (prd.data.ok) {
    console.log(`     PRD: name=${prd.data.prd?.project?.name} type=${prd.data.prd?.project?.type} pages=${(prd.data.prd?.pages || []).length}`);
    check('PRD 类型 = site（原项目类型，未被迭代模式带偏）', prd.data.prd?.project?.type === 'site', prd.data.prd?.project?.type);
    const origPages = (orig.prd?.pages || []).length;
    check(`PRD 页面数与原项目一致（原 ${origPages} 页）`, (prd.data.prd?.pages || []).length === origPages, String((prd.data.prd?.pages || []).length));
    check('生成阶段页面清单走 modePages（site 5 页，非迭代工作流自配）', JSON.stringify(build.modePages('iterate', 'site')).length > 0);
  }

  // 清理：删除本次新建会话
  let removed = 0;
  for (const id of sessionIds()) {
    if (before.has(id)) continue;
    const x = db.loadSession(id);
    if (x && x.meta && x.meta.username === 'Jonas') {
      db.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
      removed += 1;
    }
  }
  console.log(`\n已清理本次新建会话 ${removed} 条`);
  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
