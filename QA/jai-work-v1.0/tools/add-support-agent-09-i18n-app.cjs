/** 用户端五语：选择客服 + 工单显示客服（2026-10-05） */
const fs = require('fs');
const A = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/i18n/';
const SETS = {
  'zh.js': ["  fb_choose_agent: '选择客服',", "  tk_agent: '客服',"],
  'en.js': ["  fb_choose_agent: 'Choose a support agent',", "  tk_agent: 'Support',"],
  'th.js': ["  fb_choose_agent: 'เลือกพนักงานซัพพอร์ต',", "  tk_agent: 'ซัพพอร์ต',"],
  'ms.js': ["  fb_choose_agent: 'Pilih ejen sokongan',", "  tk_agent: 'Sokongan',"],
  'fr.js': ["  fb_choose_agent: 'Choisir un agent de support',", "  tk_agent: 'Support',"],
};
for (const [f, lines] of Object.entries(SETS)) {
  const fp = A + f;
  let s = fs.readFileSync(fp, 'utf8');
  if (s.includes('fb_choose_agent')) { console.log('skip ' + f); continue; }
  const m = s.match(/^(\s*)fb_submit:.*$/m);
  if (!m) { console.log('anchor missing ' + f); continue; }
  s = s.replace(m[0], m[0] + '\n' + lines.join('\n'));
  fs.writeFileSync(fp, s);
  console.log('i18n ' + f);
}
