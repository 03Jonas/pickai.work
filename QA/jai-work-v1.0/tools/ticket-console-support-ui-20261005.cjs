/** 中台工单页显示客服（列表行 + 详情头部）+ console 五语文案（2026-10-05） */
const fs = require('fs');
const P = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/TicketsPage.jsx';
let s = fs.readFileSync(P, 'utf8');
if (s.includes('tk_agent')) { console.log('页面已改'); } else {
  // 1) import Avatar
  s = s.replace("  Box, Stack, Typography, Button, Paper, Chip, TextField, Alert, CircularProgress,",
    "  Box, Stack, Typography, Button, Paper, Chip, TextField, Alert, CircularProgress, Avatar,\n  Tooltip,");

  // 2) 列表行：类型 Chip 后显示客服
  const L = "                      <Chip size=\"small\" variant=\"outlined\" label={t(`tk_type_${row.type}`)} sx={{ height: 20, fontSize: 11 }} />\n                      <Typography variant=\"caption\" color=\"text.disabled\" sx={{ ml: 'auto' }}>{row.username || '-'}</Typography>";
  if (!s.includes(L)) { console.log('L MISSING'); process.exit(1); }
  s = s.replace(L, `                      <Chip size="small" variant="outlined" label={t(\`tk_type_\${row.type}\`)} sx={{ height: 20, fontSize: 11 }} />
                      {/* 指派客服（用户下单时选定 / 服务端自动分配）——中台一眼看出这单归谁 */}
                      <Tooltip title={t('tk_agent_hint')}>
                        <Chip
                          size="small" variant="outlined" sx={{ height: 20, fontSize: 11, maxWidth: 150 }}
                          avatar={row.supportAvatarUrl ? <Avatar src={row.supportAvatarUrl} /> : undefined}
                          label={row.supportName ? \`\${t('tk_agent')}：\${row.supportName}\` : t('tk_agent_none')}
                        />
                      </Tooltip>
                      <Typography variant="caption" color="text.disabled" sx={{ ml: 'auto' }}>{row.username || '-'}</Typography>`);

  // 3) 详情头部：状态 Chip 后显示客服
  const D = `                  <TypeTag label={t(\`tk_type_\${active.type}\`)} />`;
  if (!s.includes(D)) { console.log('D MISSING'); process.exit(1); }
  s = s.replace(D, `${D}
                  {active.supportName && (
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <Avatar src={active.supportAvatarUrl || undefined} sx={{ width: 20, height: 20, fontSize: 11 }}>
                        {active.supportName.slice(0, 1)}
                      </Avatar>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                        {t('tk_agent')}：{active.supportName}
                      </Typography>
                    </Stack>
                  )}`);

  fs.writeFileSync(P, s);
  console.log('中台工单页已加客服显示');
}

// 4) console 五语
const C = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';
const SETS = {
  'zh.js': ["  tk_agent: '客服',", "  tk_agent_none: '客服：未分配',", "  tk_agent_hint: '用户提交时选定的客服（或系统自动分配）',"],
  'en.js': ["  tk_agent: 'Agent',", "  tk_agent_none: 'Agent: unassigned',", "  tk_agent_hint: 'The agent chosen by the user on submit (or auto-assigned)',"],
  'th.js': ["  tk_agent: 'ซัพพอร์ต',", "  tk_agent_none: 'ซัพพอร์ต: ยังไม่มอบหมาย',", "  tk_agent_hint: 'พนักงานที่ผู้ใช้เลือกตอนส่ง (หรือระบบมอบหมายให้)',"],
  'ms.js': ["  tk_agent: 'Ejen',", "  tk_agent_none: 'Ejen: belum ditetapkan',", "  tk_agent_hint: 'Ejen yang dipilih pengguna semasa hantar (atau ditetapkan automatik)',"],
  'fr.js': ["  tk_agent: 'Agent',", "  tk_agent_none: 'Agent : non attribué',", "  tk_agent_hint: \"L'agent choisi par l'utilisateur lors de l'envoi (ou attribué automatiquement)\","],
};
for (const [f, lines] of Object.entries(SETS)) {
  const fp = C + f;
  let x = fs.readFileSync(fp, 'utf8');
  if (x.includes('tk_agent')) { console.log('skip ' + f); continue; }
  const m = x.match(/^(\s*)tk_type_other:.*$/m);
  if (!m) { console.log('anchor missing ' + f); continue; }
  x = x.replace(m[0], m[0] + '\n' + lines.join('\n'));
  fs.writeFileSync(fp, x);
  console.log('i18n ' + f);
}
