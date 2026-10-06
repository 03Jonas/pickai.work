/**
 * 一次性维护脚本 · 更新库中「内置模板 Skill」的语言要求（2026-10-07）
 *
 * 背景：内置模板 Skill 由 `builtin-skills.cjs` 播种，而 `seedBuiltinSkills()` **只补不覆盖**
 *       （保留中台修改）—— 所以改了源码后**存量库不会自动更新**，模板里仍写着「简体中文」，
 *       会把英文需求也拉回中文。本脚本把旧措辞替换为「语言与需求内容一致」的新措辞。
 *
 * 覆盖三种实际写法（后两种来自中台更新过的 site / portal 模板）：
 *   ① `- 简体中文、面向普通顾客；`   ② `- 简体中文；`（句首条目）
 *   ③ 行首 `简体中文，`（「文案规范」段落的行首）
 *
 * 安全：只做**定向替换**（保留模板的其它定制内容）；**行首锚定 + 前瞻断言**，避免二次替换
 *       已改好的文本；无匹配则跳过并如实报告；写库后逐条**回读校验**。
 * 运行：node QA/jai-work-v1.0/tools/update-builtin-skill-lang-20261007.cjs
 */
const path = require('node:path');
const db = require(path.resolve(__dirname, '../../../jai-work-v1.0/server/db.cjs'));

const NEW_LANG = '语言与需求内容一致（需求是中文就用简体中文，是 English 就用 English）';
const REPL = [
  { re: /- 简体中文、面向普通顾客；/g, to: `- ${NEW_LANG}、面向普通顾客；` },
  { re: /- 简体中文；(?=正文|说人话|语气)/g, to: `- ${NEW_LANG}；` },
  // 行首锚定：只匹配「文案规范」段落开头的写法，且不会命中已替换后的新文本（新文本以「语言与…」开头）
  { re: /^简体中文，/gm, to: `${NEW_LANG}，` },
];

const skills = db.listSkills().filter((s) => s.builtin);
console.log(`库中内置 Skill：${skills.length} 个\n`);

let changed = 0;
let skipped = 0;
let failed = 0;

for (const s of skills) {
  const before = String(s.content || '');
  let after = before;
  for (const { re, to } of REPL) after = after.replace(re, to);

  if (after === before) {
    skipped += 1;
    console.log(`- ${s.name}：无旧措辞匹配（已更新过或本就没有语言硬要求）→ 跳过`);
    continue;
  }

  const r = db.saveSkill({ id: s.id, name: s.name, description: s.description, content: after, enabled: s.enabled });
  const back = db.listSkills().find((x) => x.id === s.id);
  const okBack = r.ok && back && back.content === after;
  if (okBack) {
    changed += 1;
    console.log(`✓ ${s.name}：已更新（${before.length} → ${after.length} 字，回读一致）`);
  } else {
    failed += 1;
    console.log(`✗ ${s.name}：写入或回读校验失败（${(r && r.error) || '内容不一致'}）`);
  }
}

console.log(`\n结果：更新 ${changed} / 跳过 ${skipped} / 失败 ${failed}`);
process.exit(failed === 0 ? 0 : 1);
