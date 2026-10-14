/**
 * ChatBubble · 公共层
 *
 * 聊天气泡（工单对话 / 版本评论 / AI 对话共用）：头像 + 名字时间 + 内容，左右分列。
 * 头像逻辑（用户决策 2026-10-04）：**真实头像 → 首字母回退**——不再使用平台 logo。
 *
 * @param {object}   props
 * @param {'user'|'admin'} [props.side='user'] 发言方：user=用户，admin=客服/平台/AI
 * @param {boolean}  [props.self]    是否「本视角自己发的」→ 靠右显示。
 *   不传 = 沿用用户端视角（side='user' 即自己）。
 *   **中台工单是反视角**（客服看自己发的靠右、用户发的靠左）→ 传 `self={side === 'admin'}`。
 *   有了这个参数，中台原先自造的那套「方向相反」的气泡实现即可删掉。
 * @param {string}   [props.name]    显示名（也是首字母回退来源）
 * @param {string}   [props.time]    时间文案（已格式化）
 * @param {string}   [props.avatar]  作者真实头像（URL/dataURL）；空 → 首字母
 * @param {ReactNode} props.children 消息内容
 * @param {object}   [props.sx]      外层 Box 覆盖
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import UserAvatar from './UserAvatar';

export default function ChatBubble({ side = 'user', self, name, time, avatar, children, sx }) {
  const mine = self === undefined ? side === 'user' : !!self;
  const label = name || '?';
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: mine ? 'row-reverse' : 'row',
        alignItems: 'flex-start',
        gap: 1,
        mb: 1.5,
        ...sx,
      }}
    >
      {avatar ? (
        <UserAvatar src={avatar} name={label} size={32} fontSize={13} sx={{ flexShrink: 0 }} />
      ) : (
        <UserAvatar name={label} size={32} fontSize={13} sx={{ flexShrink: 0 }} />
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', minWidth: 0, flex: 1 }}>
        <Typography variant="caption" color="text.disabled" sx={{ mb: 0.25, px: 0.5 }}>
          {label}{time ? ` · ${time}` : ''}
        </Typography>
        <Box
          sx={(th) => ({
            maxWidth: '86%',
            px: 1.5, py: 1,
            borderRadius: mine ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
            ...(mine
              ? (th.palette.mode === 'dark'
                ? { bgcolor: '#2E343D', color: '#E5E7EB' }
                : { bgcolor: '#FEF3C7', color: '#1F2937' })
              : (th.palette.mode === 'dark'
                ? { bgcolor: '#232830', color: '#D1D5DB' }
                : { bgcolor: '#F5F6F7', color: '#1F2937' })),
            wordBreak: 'break-word',
          })}
        >
          {children}
        </Box>
      </Box>
    </Box>
  );
}
