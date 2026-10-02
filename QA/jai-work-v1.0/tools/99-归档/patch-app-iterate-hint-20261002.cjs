/** 一次性补丁：用户端迭代弹窗加「交付物跟随原项目」提示（2026-10-02，不依赖 meta 拉取形态名） */
const fs = require('fs');

const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/pages/ProjectPage.jsx';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('proj_iterate_inherit')) { console.log('already patched'); process.exit(0); }

const anchor = '          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>\n            {t(\'proj_iterate_desc\')}\n          </Typography>';
if (!s.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
const inject = [
  '          <Alert severity="info" sx={{ mb: 2, py: 0.5 }}>',
  "            {row.artifact ? t('proj_iterate_inherit') : t('proj_iterate_inherit_unknown')}",
  '          </Alert>',
  anchor,
].join('\n');
s = s.replace(anchor, inject);

// Alert 引入
const head = s.split('\n').slice(0, 20).join('\n');
if (!/\bAlert\b/.test(head)) {
  s = s.replace('  Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,',
    '  Alert, Box, Paper, Typography, Chip, Stack, Button, TextField, IconButton, Tooltip,');
}
fs.writeFileSync(p, s);
console.log('ProjectPage patched');

const add = (file, line) => {
  const fp = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/i18n/' + file;
  let x = fs.readFileSync(fp, 'utf8');
  if (x.includes('proj_iterate_inherit')) return;
  const m = x.match(/^(\s*)proj_iterate_desc:.*$/m);
  if (!m) { console.log('i18n anchor missing in ' + file); return; }
  x = x.replace(m[0], m[0] + '\n' + line);
  fs.writeFileSync(fp, x);
  console.log('i18n patched ' + file);
};
add('zh.js', "  proj_iterate_inherit: '交付物跟随原项目：原项目是什么格式，本轮就交付什么格式。',");
add('en.js', "  proj_iterate_inherit: 'Deliverable follows the original project: whatever format it used, this round delivers the same.',");
add('th.js', "  proj_iterate_inherit: 'ผลงานส่งมอบตามโปรเจกต์เดิม: เดิมใช้รูปแบบไหน รอบนี้ก็ส่งรูปแบบเดียวกัน',");
console.log('done');
