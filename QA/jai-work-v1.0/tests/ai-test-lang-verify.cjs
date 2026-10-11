#!/usr/bin/env node
/**
 * 一次性回归验证：中台「工作流指令化」按输入语言触发执行（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/ai-test-lang-verify.cjs
 *
 * 规则：工作流识别**中台指令**使用的语言，并据此以**相同语言**触发并执行整个工作流。
 *   · 判定（`llm.detectInputLang`）：含汉字 → zh；不含汉字 → non-zh（按指令原文匹配）；空 → null
 *   · 不一致时：**指令语言优先**；账号语言（工作流默认语言）只在无法判定时兜底
 *   · 回退：无法判定 → 账号语言；账号未设语言 → 简体中文
 *
 * 手法：纯模块级（不起服务）—— 断言判定函数、语言要求串、以及 `answerQuestion` 实际传给模型的 systemPrompt。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const llm = require(path.join(ROOT, 'server/llm.cjs'));
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));
const aiTest = require(path.join(ROOT, 'server/ai-test.cjs'));

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  console.log('== A. 语言识别（判定方式）==');
  check('① 含汉字 → zh', llm.detectInputLang('做一个咖啡店官网') === 'zh');
  check('② 不含汉字 → non-zh', llm.detectInputLang('Build a coffee shop website') === 'non-zh');
  check('③ 空 / 全空白 → null（交回退）', llm.detectInputLang('   ') === null && llm.detectInputLang('') === null);
  check('④ 中英混排（含汉字）→ zh', llm.detectInputLang('做一个 Landing Page') === 'zh');

  console.log('== B. 语言要求串 ==');
  const en = llm.langRuleLine('Build a coffee shop website', '简体中文');
  check('⑤ 非中文指令 → 明令「绝对不要输出中文」', /绝对不要输出中文/.test(en));
  check('⑤ 非中文指令 → 声明「提示词语言 ≠ 输出语言」', /不代表你的输出语言/.test(en));
  const zh = llm.langRuleLine('做一个咖啡店官网', '简体中文');
  check('⑥ 中文指令 → 输出简体中文，且不出现「绝对不要输出中文」', /简体中文/.test(zh) && !/绝对不要输出中文/.test(zh));
  const empty = llm.langRuleLine('   ', 'English');
  check('⑦ 无法判定 → 回退给定语言名（English）', /English/.test(empty));
  check('⑧ 无法判定且未给回退 → 默认简体中文', /简体中文/.test(llm.langRuleLine('   ')));

  console.log('== C. 与中台「AI 生成工作流」同源（admin-api.langLine）==');
  const aEn = admin.langLine('en', 'Build a coffee shop website');
  check('⑨ langLine 非中文输入 → 同样明令不要输出中文', /绝对不要输出中文/.test(aEn));
  const aZh = admin.langLine('en', '做一个咖啡店官网');
  check('⑨ langLine 中文输入 → 输出简体中文（指令语言优先于账号语言 en）', /简体中文/.test(aZh));
  const aEmpty = admin.langLine('en', '');
  check('⑨ langLine 空输入 → 回退账号语言名（English）', /English/.test(aEmpty));

  console.log('== D. answerQuestion 实际下发给模型的语言要求 ==');
  const runEn = { instruction: 'Build a coffee shop website' };
  const langRule = llm.langRuleLine(runEn.instruction, '简体中文');
  let captured = null;
  const stub = async (body, opts) => { captured = { body, opts }; return 'Business owners'; };
  const qFree = { id: 'F1', label: '主要用途', text: '这个页面主要用来做什么？', value: 'free', options: [] };
  const r1 = await aiTest.answerQuestion(stub, qFree, runEn, langRule);
  check('⑩ systemPrompt 含「绝对不要输出中文」', /绝对不要输出中文/.test(captured?.opts?.systemPrompt || ''));
  check('⑩ systemPrompt 仍保留「扮演真实用户」人设', /扮演一位真实用户/.test(captured?.opts?.systemPrompt || ''));
  check('⑩ 自由问答返回原文', r1.raw === 'Business owners' && r1.questionId === 'F1');

  // 选项类：映射回 key 的既有行为不受影响（回归）
  const qOpt = { id: 'F3', label: '页面清单', text: '需要哪些页面？', value: 'single', options: [{ key: 'home', label: '首页' }, { key: 'about', label: '关于我们' }] };
  const stubOpt = async () => 'about';
  const r2 = await aiTest.answerQuestion(stubOpt, qOpt, runEn, langRule);
  check('⑪ 选项类答案仍映射回 key（回归）', r2.value === 'about', JSON.stringify(r2));

  // 不传 langRule（旧调用）→ 不崩、仍返回答案
  const r3 = await aiTest.answerQuestion(stub, qFree, runEn);
  check('⑫ 缺省 langRule 不崩（回退默认语言规则）', r3.raw === 'Business owners');

  console.log(`\n工作流指令化 · 按输入语言执行：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); process.exit(1); });
