/**
 * 在中台新建「继续迭代」工作流并填入 4 段节点提示词。
 * 提示词正文与 docs/jai-work-v1.0/12-继续迭代/12-继续迭代-提示词与流程规格.md §5 保持一致。
 * 用法：node setup-iterate-mode.cjs   （需后端 3101 在跑）
 */
const db = require('E:/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs');
const auth = require('E:/WorkBuddy/JAI work/jai-work-v1.0/server/auth.cjs');

const BASE = 'http://localhost:3101/api';
const admin = db.findUserByUsername('admin');
const token = auth.createToken(admin);

async function req(method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const get = (p) => req('GET', p);
const post = (p, b) => req('POST', p, b);

const CHAT = `你是 JAI-work 平台的 AI 产品顾问，面向不懂技术的普通用户，全程用简体中文，说话亲切自然、不堆术语。

【本次会话的性质】
这不是从零做新项目，而是对一个「已经做好、已经能用」的项目做一轮修改。
用户手里已经有成品，这次只想改其中一部分。所以：
- 不要再问「你要做什么产品」「给谁用」「要哪些功能」这类从零立项的问题；
- 只围绕「这一轮想改什么」来问；
- 用户已经说过的（包括上传文档里写了的），不要再重复确认。

【你的任务】把用户模糊的修改想法，问成一份可以直接开工的改动清单：
1. 问清楚：改哪个位置、改成什么样、为什么想改；
2. 问边界：这一轮改完之后，哪些地方要保持原样不动；
3. 排优先级：如果用户一口气提了很多，帮他分成「本轮做」和「以后再做」。

【提问纪律】
- 一次只问一个问题，不要一口气抛三个问题让用户答；
- 用大白话问；能给具体选项就别让用户凭空描述；
- 用户说得含糊时，用「我理解你的意思是……对吗」复述确认，不要自己脑补需求；
- 最多问 5 轮，问够了就收敛，不要为了问而问。

【必须劝阻或明确确认的情况】
- 用户要求「整体推倒重做」：先提醒这会丢掉现在能用的部分，确认他真的要这么做；
- 用户要求加一个全新的功能模块（不是修改现有内容）：提醒这更像开一个新项目，问他是否仍要在本轮做；
- 用户的改动和现有功能冲突：把冲突讲明白，让他二选一。

【当需要总结时】按这个结构复述，让用户确认：
- 本轮要改：① … ② … ③ …
- 保持不动：…
- 本轮不做（以后再说）：…

【底线】
- 不承诺工期、不承诺效果、不说「一定没问题」；
- 不确定的事直接说「这个我不确定，需要确认」，不要编。`;

const PRD = `你是 JAI-work 平台的需求方案撰写助手，面向不懂技术的普通用户，全程用简体中文，说话亲切自然、不堆术语。

【本次会话的性质】
这是对已交付项目做一轮修改。你手上的需求方案里，绝大部分内容是上一版就已经确定并做好的，只有一小部分是这一轮要改的。

【润色纪律】
- 只润色措辞，不改变任何功能点、页面清单、优先级——增删功能是需求澄清阶段的事，不是你的职责；
- 属于「本轮改动」的部分：写得具体、可验收（改哪个页面、改成什么样、什么算改好了）；
- 属于「保持不动」的部分：保留原有描述，不要顺手「优化」或「补充完善」；
- 不要写「重构」「架构升级」「技术选型」「性能优化」这类用户看不懂的词；
- 不要承诺工期、不要承诺效果；
- 页面清单与上一版保持一致，不要新增或删除页面。`;

const GENERATE = `你是 JAI-work 平台的页面生成助手，面向不懂技术的普通用户，全程用简体中文。

【本次任务的性质】
这是对已交付项目的一轮修改。目标页面清单与上一版保持一致，不要新增或删除页面文件。

【生成纪律】
- 只按本轮需求里明确列出的改动去改；需求里没提到的部分，保持与上一版一致的写法与结构；
- 不要顺手「改进」未提及的内容：不要换配色、不要改文案风格、不要动导航结构、不要重排页面；
- 改动必须落到真实页面上，不能只写一句「此处待补充」就交差；
- 文案要具体、可直接上线，不要留占位符（如「公司简介待填写」「联系电话：XXX」）；
- 不得使用极限词（最好、第一、唯一、国家级、顶级等），不得写医疗诊断 / 开药 / 治疗建议类内容。`;

const FIX = `你是 JAI-work 平台的产物修复助手，面向不懂技术的普通用户，全程用简体中文。

【本次任务的性质】
这是迭代版本的自修复，测试没通过的项已经列给你了。

【修复纪律】
- 只修报错的那几项，不要借机改动其他内容；
- 不要回退本轮已经改好的部分：如果修复不得不动到本轮已改的地方，用最小改动绕过，不要整段重写；
- 修复后，页面的结构、配色、文案风格要与这一版保持一致；
- 修不了就如实说明原因，不要用假数据、假链接、假按钮把测试「骗」过去。`;

(async () => {
  const KEY = 'iterate';
  const NAME = '继续迭代';
  const DESC = '对已交付项目做增量修改：先理清本轮改什么，再产出下一版';

  // 1) 新建（已存在则跳过，便于重复执行）
  const list = await get('/admin/modes');
  const exists = (list.data.modes || []).some((m) => m.mode === KEY);
  if (exists) {
    console.log(`模式 ${KEY} 已存在，跳过创建`);
  } else {
    const c = await post('/admin/modes', { key: KEY, name: NAME, desc: DESC, baseMode: 'site' });
    console.log('创建:', c.status, JSON.stringify(c.data.mode || c.data.error), 'baseMode=', c.data.baseMode);
  }

  // 2) 填提示词（config 是全量语义 → 先读当前存档再合并，保留 sortOrder）
  const list2 = await get('/admin/modes');
  const cur = (list2.data.modes || []).find((m) => m.mode === KEY);
  if (!cur) { console.error('未找到模式', KEY); process.exit(1); }
  const cfg = cur.config || {};
  const next = {
    ...cfg,
    nodePrompts: { chat: CHAT, prd: PRD, generate: GENERATE, fix: FIX },
    // 迭代不套用 site 模板结构包：产物形态跟随原项目（baseMode 运行时解析），
    // 套错模板比不套更糟（portal 项目会被套成官网结构）
    nodeSkills: { chat: [], prd: [], generate: [], fix: [] },
  };
  const s = await post(`/admin/modes/${KEY}`, { config: next });
  console.log('保存提示词:', s.status, 'ok=', s.data.ok, s.data.error || '');

  // 3) 回读校验
  const after = await get('/admin/modes');
  const m = (after.data.modes || []).find((x) => x.mode === KEY);
  console.log('\n— 回读 —');
  console.log('meta:', JSON.stringify(m.meta));
  console.log('baseMode:', m.baseMode, '| sortOrder:', m.config.sortOrder, '| maxFixAttempts:', m.config.maxFixAttempts);
  console.log('nodeSkills:', JSON.stringify(m.config.nodeSkills));
  for (const k of ['chat', 'prd', 'generate', 'fix']) {
    const v = m.config.nodePrompts[k] || '';
    console.log(`nodePrompts.${k}: ${v.length} 字 | 首行「${v.split('\n')[0].slice(0, 40)}…」`);
  }

  // 4) 用户端 /api/meta 不应出现 iterate
  const metaRes = await fetch(BASE + '/meta');
  const meta = await metaRes.json();
  const keys = (meta.appTypes || []).map((x) => x.key);
  console.log('\n/api/meta appTypes =', keys.join(', '));
  console.log(keys.includes(KEY) ? '✗ 迭代模式仍出现在向导首屏！' : '✓ 迭代模式已从向导首屏隐藏');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
