/** 三语补齐：工作流 AI 优化（2026-10-02） */
const fs = require('fs');
const BASE = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';

const SETS = {
  'zh.js': [
    "wf_opt_btn: 'AI 优化工作流',",
    "wf_opt_title: 'AI 优化工作流',",
    "wf_opt_desc: '读取当前工作流的提示词、Skill、输入方式与产出物，按你选的方向做增量优化。生成的是草稿，确认应用后才会生效。',",
    "wf_opt_goal_pro: '提示词更专业',",
    "wf_opt_goal_lean: '提示词更简洁',",
    "wf_opt_goal_skills: '补挂缺失 Skill',",
    "wf_opt_goal_outputs: '修产出物与检查项',",
    "wf_opt_note: '补充要求（可留空）',",
    "wf_opt_note_ph: '例如：生成节点别写太长，重点加强排版和配色；出题再狠一点，别放过模糊需求',",
    "wf_opt_with_skills: '一并创建并挂载建议的 Skill（同名的直接复用，不重复创建）',",
    "wf_opt_generate: 'AI 生成优化草稿',",
    "wf_opt_generating: '生成中…',",
    "wf_opt_need_goal: '请至少选择一个优化方向，或补充说明你希望怎么改',",
    "wf_opt_changes: '改动摘要（AI 自述）',",
    "wf_opt_no_change: 'AI 没有给出改动说明 —— 请重点核对下面的新文本。',",
    "wf_opt_new_text: '优化后的完整提示词',",
    "wf_opt_skills_title: '建议的 Skill',",
    "wf_opt_skill_mounts: '挂载到',",
    "wf_opt_skill_exists: '（仓库已存在同名 Skill，应用时直接复用）',",
    "wf_opt_apply: '应用到工作流',",
    "wf_opt_applied: '优化结果已应用并保存',",
    "wf_opt_applied_skills: '；Skill 新建 {created} 个、复用 {reused} 个并已挂载',",
    "wf_opt_fail: '优化草稿生成失败',",
  ],
  'en.js': [
    "wf_opt_btn: 'AI optimize',",
    "wf_opt_title: 'AI optimize this workflow',",
    "wf_opt_desc: 'Reads the current prompts, Skills, input mode and output format, then improves them incrementally. The result is a draft — it only takes effect after you apply it.',",
    "wf_opt_goal_pro: 'Sharper prompts',",
    "wf_opt_goal_lean: 'Leaner prompts',",
    "wf_opt_goal_skills: 'Fill missing Skills',",
    "wf_opt_goal_outputs: 'Fix outputs & checks',",
    "wf_opt_note: 'Extra requirements (optional)',",
    "wf_opt_note_ph: 'e.g. keep the generate prompt short, focus on layout and colors; ask harder questions and reject vague requirements',",
    "wf_opt_with_skills: 'Also create and mount the suggested Skills (same-named ones are reused, never duplicated)',",
    "wf_opt_generate: 'Generate optimization draft',",
    "wf_opt_generating: 'Generating…',",
    "wf_opt_need_goal: 'Pick at least one direction, or describe what you want changed',",
    "wf_opt_changes: 'Change summary (from AI)',",
    "wf_opt_no_change: 'AI gave no summary — review the full text below carefully.',",
    "wf_opt_new_text: 'Full optimized prompts',",
    "wf_opt_skills_title: 'Suggested Skills',",
    "wf_opt_skill_mounts: 'mount on',",
    "wf_opt_skill_exists: '(a Skill with this name already exists — it will be reused)',",
    "wf_opt_apply: 'Apply to workflow',",
    "wf_opt_applied: 'Optimization applied and saved',",
    "wf_opt_applied_skills: '; Skills: {created} created, {reused} reused and mounted',",
    "wf_opt_fail: 'Failed to generate an optimization draft',",
  ],
  'th.js': [
    "wf_opt_btn: 'ให้ AI ปรับปรุง',",
    "wf_opt_title: 'ให้ AI ปรับปรุงเวิร์กโฟลว์นี้',",
    "wf_opt_desc: 'อ่านพรอมป์ / Skill / วิธีรับอินพุต / รูปแบบผลงานของเวิร์กโฟลว์ปัจจุบัน แล้วปรับปรุงแบบค่อยเป็นค่อยไป ผลลัพธ์เป็นฉบับร่าง — ต้องกดนำไปใช้จึงจะมีผล',",
    "wf_opt_goal_pro: 'พรอมป์เข้มขึ้น',",
    "wf_opt_goal_lean: 'พรอมป์กระชับขึ้น',",
    "wf_opt_goal_skills: 'เติม Skill ที่ขาด',",
    "wf_opt_goal_outputs: 'ปรับผลงานและการตรวจ',",
    "wf_opt_note: 'ข้อกำหนดเพิ่มเติม (ไม่บังคับ)',",
    "wf_opt_note_ph: 'เช่น พรอมป์ของโหนด generate ไม่ต้องยาว เน้นเลย์เอาต์กับสีให้ดีกว่า; ถามให้ดุขึ้น อย่าปล่อยความต้องการกำกวมผ่าน',",
    "wf_opt_with_skills: 'สร้างและผูก Skill ที่แนะนำด้วย (ชื่อเดิมจะใช้ซ้ำ ไม่สร้างซ้ำ)',",
    "wf_opt_generate: 'ให้ AI สร้างฉบับร่างปรับปรุง',",
    "wf_opt_generating: 'กำลังสร้าง…',",
    "wf_opt_need_goal: 'เลือกทิศทางอย่างน้อยหนึ่งข้อ หรืออธิบายว่าอยากให้แก้อะไร',",
    "wf_opt_changes: 'สรุปการเปลี่ยนแปลง (จาก AI)',",
    "wf_opt_no_change: 'AI ไม่ได้สรุปการเปลี่ยนแปลง — ตรวจข้อความฉบับเต็มด้านล่างอย่างละเอียด',",
    "wf_opt_new_text: 'พรอมป์ฉบับเต็มหลังปรับปรุง',",
    "wf_opt_skills_title: 'Skill ที่แนะนำ',",
    "wf_opt_skill_mounts: 'ผูกกับ',",
    "wf_opt_skill_exists: '(มี Skill ชื่อนี้อยู่แล้ว เมื่อนำไปใช้จะใช้ของเดิม)',",
    "wf_opt_apply: 'นำไปใช้กับเวิร์กโฟลว์',",
    "wf_opt_applied: 'นำผลปรับปรุงไปใช้และบันทึกแล้ว',",
    "wf_opt_applied_skills: '; Skill: สร้างใหม่ {created} ราย, ใช้ซ้ำและผูกแล้ว {reused} ราย',",
    "wf_opt_fail: 'สร้างฉบับร่างปรับปรุงไม่สำเร็จ',",
  ],
};

for (const [file, lines] of Object.entries(SETS)) {
  const fp = BASE + file;
  let s = fs.readFileSync(fp, 'utf8');
  const m = s.match(/^(\s*)wf_ai_ok:.*$/m);
  if (!m) { console.log('anchor missing in ' + file); continue; }
  if (s.includes('wf_opt_btn')) { console.log('skip ' + file); continue; }
  const block = '\n  // AI 优化当前工作流\n  ' + lines.join('\n  ');
  s = s.replace(m[0], m[0] + block);
  fs.writeFileSync(fp, s);
  console.log('i18n patched ' + file);
}
