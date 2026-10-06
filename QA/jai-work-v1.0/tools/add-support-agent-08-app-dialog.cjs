/** 用户端提交工单：选择客服（圆形头像 + 昵称；可用客服 ≤1 时隐藏选择项）（2026-10-05） */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/app/src/components/FeedbackDialog.jsx';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('choose_agent') || s.includes('agents')) { console.log('已改'); process.exit(0); }

// ---------- 1) import：useEffect + Avatar ----------
s = s.replace("import React, { useState } from 'react';", "import React, { useState, useEffect } from 'react';");
s = s.replace(`  Typography, Alert, CircularProgress, Chip, Box,
} from '@mui/material';`, `  Typography, Alert, CircularProgress, Chip, Box, Avatar,
} from '@mui/material';`);

// ---------- 2) state + 拉取逻辑 ----------
const S1 = `  const [done, setDone] = useState(false); // 提交成功弹窗（只有「好的」按钮）`;
if (!s.includes(S1)) { console.log('S1 MISSING'); process.exit(1); }
s = s.replace(S1, `${S1}
  // 客服选择（2026-10-05）：按当前工单类型拉可用客服；**可用客服 ≤1 时不显示选择项**（服务端自动分配）
  const [agents, setAgents] = useState([]);
  const [supportId, setSupportId] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    api.supportAgents(type)
      .then((d) => {
        if (!alive) return;
        const list = d.agents || [];
        setAgents(list);
        setSupportId(list.length > 1 ? list[0].id : ''); // >1 默认选第一位；≤1 交给服务端自动分配
      })
      .catch(() => { if (alive) { setAgents([]); setSupportId(''); } });
    return () => { alive = false; };
  }, [open, type]);`);

// ---------- 3) 提交带上 supportId ----------
s = s.replace(
  "      await api.submitTicket({ type, title: title.trim(), content: content.trim(), attachments: files });",
  "      await api.submitTicket({ type, title: title.trim(), content: content.trim(), attachments: files, supportId: supportId || undefined });",
);

// ---------- 4) UI：类型 Chip 之后插入客服选择 ----------
const U1 = `        <TextField
          fullWidth
          label={t('fb_f_title')} placeholder={t('fb_f_title_ph')}`;
if (!s.includes(U1)) { console.log('U1 MISSING'); process.exit(1); }
s = s.replace(U1, `        {agents.length > 1 && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('fb_choose_agent')}</Typography>
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2.5 }}>
              {agents.map((ag) => {
                const on = supportId === ag.id;
                return (
                  <Stack
                    key={ag.id}
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    onClick={() => setSupportId(ag.id)}
                    sx={{
                      cursor: 'pointer', px: 1.5, py: 1, borderRadius: 2,
                      border: '1px solid', borderColor: on ? 'primary.main' : 'divider',
                      bgcolor: on ? 'action.selected' : 'transparent',
                      '&:hover': { borderColor: 'primary.light' },
                    }}
                  >
                    <Avatar src={ag.avatarUrl || undefined} sx={{ width: 32, height: 32, fontSize: 14 }}>
                      {(ag.nickname || ag.username || '?').slice(0, 1)}
                    </Avatar>
                    <Typography sx={{ fontSize: 14, fontWeight: on ? 700 : 500 }}>{ag.nickname || ag.username}</Typography>
                  </Stack>
                );
              })}
            </Stack>
          </>
        )}

${U1}`);

fs.writeFileSync(p, s);
console.log('FeedbackDialog patched');
