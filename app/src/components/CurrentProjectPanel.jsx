/**
 * pickai.work · 「当前项目」左栏面板（对话页 / 客服问答页共用）
 * 两栏布局的左栏：展示当前进行中的这一个项目（名称 + 描述 + 「进行中」徽章）。
 * 条目样式对齐工单页列表项（圆形图标 + 名称 + 徽章 + 描述），数据来自向导会话（wizard），不发请求。
 */
import React from 'react';
import { Box, Paper, Typography, Stack, Chip, Avatar } from '@mui/material';

export default function CurrentProjectPanel({ title, name, description, badge }) {
  return (
    <Paper
      elevation={0}
      sx={(t) => ({
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: t.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
        borderRadius: '16px',
        width: { xs: '100%', md: 300 }, flexShrink: 0,
        height: { xs: 'auto', md: 'calc(100vh - 200px)' }, minHeight: 420,
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      })}
    >
      <Box sx={{ px: 2, pt: 2, pb: 1, flexShrink: 0 }}>
        <Typography variant="subtitle2" color="primary">{title}</Typography>
      </Box>
      <Box sx={{ px: 1, pb: 1.5 }}>
        {/* 工单风条目：圆形图标 + 名称 + 徽章 + 描述 */}
        <Box sx={{
          px: 1.25, py: 1.25, borderRadius: '10px',
          bgcolor: 'rgba(255,102,51,0.08)', border: '1px solid', borderColor: 'primary.main',
        }}
        >
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 0.5 }}>
            <Avatar sx={{ width: 34, height: 34, borderRadius: '10px', bgcolor: '#FF6633', color: '#fff', fontSize: 14, fontWeight: 700 }}>
              {(name || '?').slice(0, 1)}
            </Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={0.75} alignItems="center">
                <Typography variant="body2" sx={{ fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {name}
                </Typography>
                {badge && (
                  <Chip size="small" label={badge} sx={{ height: 18, fontSize: 10, bgcolor: '#FF6633', color: '#fff', flexShrink: 0 }} />
                )}
              </Stack>
            </Box>
          </Stack>
          <Typography variant="caption" color="text.secondary"
            sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {description}
          </Typography>
        </Box>
      </Box>
    </Paper>
  );
}
