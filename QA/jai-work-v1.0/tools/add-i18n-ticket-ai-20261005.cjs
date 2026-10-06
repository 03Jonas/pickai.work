/** i18n：工单 AI 自动处理（console 五语）；法语含撇号 → 用 JSON.stringify 生成安全的双引号字面量 */
const fs = require('fs');
const dir = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';
const A = String.fromCharCode(39); // 单引号 '
const MAP = {
  'zh.js': {
    tk_ai_btn: 'AI 自动处理',
    tk_ai_running: 'AI 处理中…',
    tk_ai_done: '已自动生成工作流',
    tk_ai_done_hint: '已根据用户第一段话自动创建专属工作流（仅该用户可见）；同一工单不会重复生成。',
    tk_ai_ok: '已自动创建工作流「{name}」（仅该用户可见），并已在工单中回复用户。',
  },
  'en.js': {
    tk_ai_btn: 'AI auto-process',
    tk_ai_running: 'AI processing…',
    tk_ai_done: 'Workflow auto-generated',
    tk_ai_done_hint: 'A dedicated workflow was auto-created from the user' + A + 's first message (visible to that user only). Each ticket is processed once.',
    tk_ai_ok: 'Workflow "{name}" created automatically (visible to that user only) and the user has been replied to in the ticket.',
  },
  'th.js': {
    tk_ai_btn: 'AI ดำเนินการอัตโนมัติ',
    tk_ai_running: 'AI กำลังประมวลผล…',
    tk_ai_done: 'สร้างเวิร์กโฟลว์อัตโนมัติแล้ว',
    tk_ai_done_hint: 'สร้างเวิร์กโฟลว์เฉพาะบุคคลจากข้อความแรกของผู้ใช้ (เห็นเฉพาะผู้ใช้นั้น) แต่ละตั๋วประมวลผลครั้งเดียว',
    tk_ai_ok: 'สร้างเวิร์กโฟลว์ "{name}" อัตโนมัติแล้ว (เห็นเฉพาะผู้ใช้นั้น) และตอบกลับในตั๋วเรียบร้อย',
  },
  'ms.js': {
    tk_ai_btn: 'AI auto-proses',
    tk_ai_running: 'AI sedang memproses…',
    tk_ai_done: 'Aliran kerja dijana automatik',
    tk_ai_done_hint: 'Aliran kerja khusus dijana automatik daripada mesej pertama pengguna (hanya pengguna itu dapat melihat). Setiap tiket diproses sekali sahaja.',
    tk_ai_ok: 'Aliran kerja "{name}" dijana automatik (hanya pengguna itu dapat melihat) dan pengguna telah dibalas dalam tiket.',
  },
  'fr.js': {
    tk_ai_btn: 'Traitement auto par IA',
    tk_ai_running: 'Traitement IA en cours…',
    tk_ai_done: 'Workflow généré automatiquement',
    tk_ai_done_hint: 'Un workflow dédié a été créé automatiquement à partir du premier message de l' + A + 'utilisateur (visible par lui seul). Chaque ticket n' + A + 'est traité qu' + A + 'une fois.',
    tk_ai_ok: 'Workflow « {name} » créé automatiquement (visible par cet utilisateur seul) et l' + A + 'utilisateur a été répondu dans le ticket.',
  },
};
for (const [f, kv] of Object.entries(MAP)) {
  let s = fs.readFileSync(dir + f, 'utf8');
  if (s.includes('tk_ai_btn')) { console.log('· 已存在 ' + f); continue; }
  const block = Object.entries(kv)
    .map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',')
    .join('\n');
  const anchor = s.indexOf('  tk_scope_hint:');
  if (anchor < 0) { console.log('✗ 锚点缺失 ' + f); process.exit(1); }
  s = s.slice(0, anchor) + block + '\n' + s.slice(anchor);
  fs.writeFileSync(dir + f, s);
  console.log('✓ ' + f);
}
