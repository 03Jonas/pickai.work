/**
 * QA 冒烟 · AI 生成工作流/Skill 的「输出语言」语义（2026-10-07）
 *
 * 用户要求：产出语言**跟随输入内容的语言**（填中文 → 中文；填 English → English），账号语言仅作兜底。
 * ⚠️ 实测教训：只写"跟随输入"**不够** —— 提示词主体是中文，模型会跟着**指令语言**走
 *    （实测：用英文填需求照样产出中文工作流）。故 langLine 二次加固，额外：
 *    ① 显式声明「本提示词是中文写成，不代表输出语言」；② 把输入语言**判定结果**直接告诉模型。
 * 断言（**不触发任何模型调用**）：
 *   ① 语言要求语义（判定分支 + 兜底）
 *   ② 四条 AI 生成路由仍注入兜底 lang（防误删）
 * 运行：node QA/jai-work-v1.0/tests/ai-gen-language-verify.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const admin = require(path.resolve(__dirname, '../../../jai-work-v1.0/server/admin-api.cjs'));

let pass = 0;
let fail = 0;
const ok = (c, label) => {
  if (c) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

console.log('\n① 语言要求语义（langLine）');
const en = admin.langLine('en', 'Be an online customer service rep');
ok(en.includes('输出语言只由「输入内容」决定'), '声明「输出语言只由输入内容决定」');
ok(en.includes('不代表你的输出语言'), '显式声明「提示词自身的语言不代表输出语言」');
ok(en.includes('没有使用中文') && en.includes('绝对不要输出中文'), '英文输入 → 明确要求「不要输出中文」');
ok(en.includes('Skill 正文'), '语言要求覆盖 Skill 正文等全部字段');
ok(!en.includes('本次输出的一切内容都必须使用'), '旧「强制按账号语言」表述已移除');

const zh = admin.langLine('zh', '做一个客服问答助手');
ok(zh.includes('使用的是**中文**'), '中文输入 → 判定为中文');
ok(!zh.includes('绝对不要输出中文'), '中文输入不出现「不要输出中文」');

console.log('\n② 无法判定时按账号语言兜底');
ok(admin.langLine('en', '').includes('无法判定'), '无样本 → 走「无法判定」分支');
for (const [code, name] of [['zh', '简体中文'], ['en', 'English'], ['fr', 'Français'], ['ms', 'Bahasa Melayu'], ['th', 'ไทย']]) {
  ok(admin.langLine(code, '').includes(name), `${code} → 兜底 ${name}`);
}
ok(admin.langLine(undefined, '').includes('简体中文'), '未传 lang → 兜底简体中文');
ok(admin.langLine('xx', '').includes('简体中文'), '未知 lang → 兜底简体中文');

console.log('\n③ 四条 AI 生成路由仍注入兜底 lang（防误删）');
const idx = fs.readFileSync(path.resolve(__dirname, '../../../jai-work-v1.0/server/index.cjs'), 'utf8');
const hits = (idx.match(/body\.lang = db\.getUserLang\(a\.user\.id\) \|\| 'zh'/g) || []).length;
ok(hits === 4, `index.cjs 注入点计数 = 4（实际 ${hits}）`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
