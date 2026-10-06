/**
 * QA 冒烟 · AI 生成工作流/Skill 的「输出语言」语义（2026-10-07）
 *
 * 用户要求：产出语言**跟随输入内容的语言**（填中文 → 中文；填 English → English），
 * 账号语言仅作兜底。此前是"强制按账号语言"，导致切英文界面后把中文需求建成英文工作流。
 * 断言（**不触发任何模型调用**）：
 *   ① langLine 不再出现旧硬要求，改为「与输入内容相同」
 *   ② 五语兜底名正确；缺省 / 未知 → 简体中文
 *   ③ 明确「界面语言不得影响输出」且覆盖全部字段
 *   ④ 四条 AI 生成路由仍注入兜底 lang（防以后误删兜底）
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
const en = admin.langLine('en');
ok(en.includes('与「输入内容」相同的语言'), '要求「与输入内容相同的语言」');
ok(!en.includes('本次输出的一切内容都必须使用'), '旧「强制按账号语言」的表述已移除');
ok(en.includes('English'), '含兜底语言名 English（来自账号语言）');
ok(en.includes('界面语言 / 账号语言**不得**影响输出语言'), '明确界面语言不影响输出语言');
ok(en.includes('Skill 正文'), '语言要求覆盖 Skill 正文等全部字段');

console.log('\n② 兜底语言名与缺省');
for (const [code, name] of [['zh', '简体中文'], ['en', 'English'], ['fr', 'Français'], ['ms', 'Bahasa Melayu'], ['th', 'ไทย']]) {
  ok(admin.langLine(code).includes(name), `${code} → 兜底 ${name}`);
}
ok(admin.langLine(undefined).includes('简体中文'), '未传 lang → 兜底简体中文');
ok(admin.langLine('xx').includes('简体中文'), '未知 lang → 兜底简体中文');

console.log('\n③ 四条 AI 生成路由仍注入兜底 lang（防误删）');
const idx = fs.readFileSync(path.resolve(__dirname, '../../../jai-work-v1.0/server/index.cjs'), 'utf8');
const hits = (idx.match(/body\.lang = db\.getUserLang\(a\.user\.id\) \|\| 'zh'/g) || []).length;
ok(hits === 4, `index.cjs 注入点计数 = 4（实际 ${hits}）`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
