/**
 * 版本评论块（列表 + 输入行）· 用户端
 *
 * 为什么抽出来：BuildPage（已交付视图）与 ProjectPage（版本历史）各写一份、近逐字重复，
 * 只有数据源与回调签名不同（task.comments / h.comments）。
 *
 * 约定：草稿由调用方持有（onSend 内部读取自己的草稿）；发送按钮在 busy 或草稿为空时禁用；
 * 输入上限 200 字；列表为空时不渲染（不留空白间距）。
 */
import React from 'react';
import { Box, Stack, Typography, IconButton, Tooltip } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import UserAvatar from '@shared/components/UserAvatar';
import AutoGrowTextField from '@shared/components/AutoGrowTextField';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';

export default function VersionComments({
  comments = [],
  user,
  busy = false,
  draft = '',
  onDraftChange,
  onDraftFocus,
  onSend,
  onDelete,
}) {
  const t = useT();
  const canSend = !busy && !!draft.trim();
  return (
    <>
      {comments.length > 0 && (
        <Stack spacing={1.5} sx={{ mb: 2 }}>
          {comments.map((c) => (
            <Stack key={c.id} direction="row" spacing={1.25} alignItems="flex-start"
              sx={{ '&:hover .pv-cm-del': { opacity: 1 } }}>
              <UserAvatar
                src={(c.avatar || user?.avatarUrl) || undefined}
                name={c.user || '?'} size={30} fontSize={12} color="#33CCCC"
              />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" sx={{ fontWeight: 700 }}>{c.user}</Typography>
                  <Typography variant="caption" color="text.disabled">
                    {c.createdAt ? fmtDateTime(c.createdAt) : ''}
                  </Typography>
                  <Tooltip title={t('proj_note_del')}>
                    <IconButton size="small" className="pv-cm-del" disabled={busy}
                      onClick={() => onDelete(c.id)} sx={{ ml: 'auto', opacity: 0.35, transition: 'opacity 0.15s' }}>
                      <DeleteOutlineRoundedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </Stack>
                <Typography variant="body2" sx={{ lineHeight: 1.7, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{c.text}</Typography>
              </Box>
            </Stack>
          ))}
        </Stack>
      )}
      <Stack direction="row" spacing={1.25} alignItems="center">
        <UserAvatar user={user} size={30} name={user?.nickname || user?.username || '?'} />
        <AutoGrowTextField
          value={draft}
          onChange={(e) => onDraftChange(e.target.value.slice(0, 200))}
          onFocus={onDraftFocus}
          placeholder={t('proj_note_ph')}
          fullWidth minRows={1} maxRows={4}
          inputProps={{ maxLength: 200 }}
          sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper', borderRadius: '12px' } }}
        />
        <Tooltip title={t('proj_comment_send')}>
          <span>
            <IconButton
              disabled={!canSend}
              onClick={onSend}
              sx={{
                width: 36, height: 36, flexShrink: 0,
                bgcolor: '#33CCCC', color: '#fff',
                '&:hover': { bgcolor: '#2BB5B5' },
                '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' },
              }}
            >
              <SendRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
    </>
  );
}
