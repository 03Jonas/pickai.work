/** console i18n（三语）+ 用户端 api（2026-10-05 客服功能） */
const fs = require('fs');
const C = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';
const SETS = {
  'zh.js': [
    "accounts_f_is_support: '设为客服（用户端提交工单时可选）',",
    "accounts_f_is_support_hint: '开启后该账号会出现在用户端「选择客服」名单里；只有 1 位可用客服时用户端自动分配、不显示选择项。',",
    "accounts_f_support_types: '负责的工单类型',",
    "accounts_f_support_types_hint: '默认全选。用户提交某类型工单时，只列出负责该类型的客服。',",
    "accounts_chip_support: '客服',",
    "accounts_chip_support_n: '客服 · {n} 类',",
  ],
  'en.js': [
    "accounts_f_is_support: 'Support agent (selectable when users submit tickets)',",
    "accounts_f_is_support_hint: 'When on, this account appears in the user-side support picker; if only one agent is available it is assigned automatically and the picker is hidden.',",
    "accounts_f_support_types: 'Handled ticket types',",
    "accounts_f_support_types_hint: 'All types by default. When a user submits a ticket, only agents handling that type are listed.',",
    "accounts_chip_support: 'Support',",
    "accounts_chip_support_n: 'Support · {n} types',",
  ],
  'th.js': [
    "accounts_f_is_support: 'เป็นพนักงานซัพพอร์ต (ผู้ใช้เลือกได้ตอนส่งตั๋ว)',",
    "accounts_f_is_support_hint: 'เมื่อเปิด บัญชีนี้จะปรากฏในรายการเลือกพนักงานซัพพอร์ตฝั่งผู้ใช้; ถ้ามีคนเดียวระบบจะมอบหมายอัตโนมัติและไม่แสดงตัวเลือก',",
    "accounts_f_support_types: 'ประเภทตั๋วที่รับผิดชอบ',",
    "accounts_f_support_types_hint: 'ค่าเริ่มต้นเลือกทั้งหมด เมื่อผู้ใช้ส่งตั๋วประเภทใด จะแสดงเฉพาะพนักงานที่ดูแลประเภทนั้น',",
    "accounts_chip_support: 'ซัพพอร์ต',",
    "accounts_chip_support_n: 'ซัพพอร์ต · {n} ประเภท',",
  ],
};
for (const [f, lines] of Object.entries(SETS)) {
  const fp = C + f;
  let s = fs.readFileSync(fp, 'utf8');
  if (s.includes('accounts_f_is_support')) { console.log('skip ' + f); continue; }
  const m = s.match(/^(\s*)accounts_f_nick:.*$/m);
  if (!m) { console.log('anchor missing ' + f); continue; }
  s = s.replace(m[0], m[0] + '\n  ' + lines.join('\n  '));
  fs.writeFileSync(fp, s);
  console.log('i18n ' + f);
}

// 用户端 api：客服名单
const apiPath = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/api.js';
let api = fs.readFileSync(apiPath, 'utf8');
if (!api.includes('supportAgents')) {
  const m2 = api.match(/^(\s*)submitTicket.*$/m) || api.match(/^(\s*)listTickets.*$/m);
  if (!m2) { console.log('api anchor missing'); } else {
    api = api.replace(m2[0], m2[0] + "\n  supportAgents(type) { return get('/support-agents' + (type ? `?type=${encodeURIComponent(type)}` : '')); }, // 可用客服名单（按工单类型过滤）");
    fs.writeFileSync(apiPath, api);
    console.log('app api.js patched');
  }
} else console.log('app api 已改');
