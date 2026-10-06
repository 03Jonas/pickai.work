/**
 * QA 冒烟 · 用户端 AI 生成语言 = 跟随输入内容（2026-10-07）
 *
 * 背景：用户端此前是**硬编码中文**（不是账号语言）—— 从 `llm.DEFAULT_SYSTEM` 到 c2/c5 引擎、
 *       c1 回执、内置模板 Skill 都写死「简体中文」，英文需求也会被拉回中文。
 * 本次统一改为「跟随输入内容的语言」。本脚本为**源码层断言**（不需要模型、不写库）：
 *   ① llm.LANG_FOLLOW 语义正确，并被 DEFAULT_SYSTEM 引用
 *   ② 各文件新措辞到位、旧硬编码已清除
 *   ③ 库内 5 个内置 Skill 也无「- 简体中文」硬要求（存量已由维护脚本更新）
 *   ④ 回归：中台 langLine 仍是「跟随输入内容」（T32 未被破坏）
 * 运行：node QA/jai-work-v1.0/tests/user-ai-language-verify.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../../../jai-work-v1.0');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0;
let fail = 0;
const ok = (c, label) => {
  if (c) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

console.log('\n① 公共语言常量（server/llm.cjs）');
const llm = require(path.join(ROOT, 'server/llm.cjs'));
ok(typeof llm.LANG_FOLLOW === 'string' && llm.LANG_FOLLOW.includes('与用户输入相同的语言'), 'LANG_FOLLOW = 「与用户输入相同的语言」');
ok(read('server/llm.cjs').includes('${LANG_FOLLOW}'), 'DEFAULT_SYSTEM 复用 LANG_FOLLOW');

console.log('\n② 各文件：新措辞到位 / 旧硬编码清除');
const cases = [
  ['server/llm.cjs', ['语言要求（最高优先级）：始终使用与用户输入相同的语言'], ['全程用简体中文']],
  ['server/index.cjs', ['与用户提问相同的语言', '语言与用户原话一致'], ['回答用中文', '全文中文']],
  ['server/c1-mock.cjs', ['与用户这段话相同语言', '语言与收集到的需求信息一致'], ['40 字的中文', '全部使用中文口语']],
  ['engines/c5-generate/src/index.js', ['与需求内容相同的语言'], ['全程简体中文']],
  ['engines/c2-prd/src/m8-polish.js', ['与功能描述相同的语言'], ['4. 中文。']],
  ['server/builtin-skills.cjs', ['语言与需求内容一致'], ['- 简体中文']],
];
for (const [file, wants, hates] of cases) {
  const src = read(file);
  for (const w of wants) ok(src.includes(w), `${file} 含「${w}」`);
  for (const h of hates) ok(!src.includes(h), `${file} 已无「${h}」`);
}

console.log('\n③ 库内内置 Skill（存量，由维护脚本更新）');
const db = require(path.join(ROOT, 'server/db.cjs'));
const builtin = db.listSkills().filter((s) => s.builtin);
ok(builtin.length >= 5, `内置 Skill 数量 ≥5（实际 ${builtin.length}）`);
const bad = builtin.filter((s) => /^- 简体中文|^简体中文，/m.test(String(s.content || '')));
ok(bad.length === 0, `库内已无「简体中文」硬要求（违规：${bad.map((b) => b.name).join('、') || '无'}）`);

console.log('\n④ 回归：中台 langLine 仍是「跟随输入内容」（T32）');
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));
ok(admin.langLine('en', '').includes('输出语言只由「输入内容」决定'), '中台 langLine 语义未回退');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
