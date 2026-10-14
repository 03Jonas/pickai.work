/**
 * 附件列表（消息气泡内渲染 · 两端共用）
 *
 * 工单正文 / 工单回复 / 讨论消息里的附件都走这里，保证两端视觉一致。
 * 视觉沿用既有「回形针 Chip」样式（2026-10-04 由 app / console 工单页的内联实现收编而来）。
 *
 * items: [{ name, url, size }]（服务端 normalizeAttachments 签发，url 恒为 /api/uploads/...）
 * showSize: 是否显示文件体积（默认否，保持既有视觉）
 */
import React from 'react';
import { Chip, Stack } from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';

const humanSize = (n) => {
  const v = Number(n) || 0;
  if (!v) return '';
  return v >= 1024 * 1024 ? `${(v / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;
};

export default function AttachmentList({ items, showSize = false, sx }) {
  const list = Array.isArray(items) ? items.filter((a) => a && a.url) : [];
  if (!list.length) return null;
  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 1, ...sx }}>
      {list.map((a) => (
        <Chip
          key={a.url}
          size="small"
          clickable
          component="a"
          href={a.url}
          target="_blank"
          rel="noreferrer"
          icon={<AttachFileRoundedIcon fontSize="small" />}
          label={showSize && a.size ? `${a.name} · ${humanSize(a.size)}` : a.name}
          sx={{ '& .MuiChip-icon': { color: 'text.secondary' }, maxWidth: 260 }}
        />
      ))}
    </Stack>
  );
}
