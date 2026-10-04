/**
 * 左栏分组面板 · 中台
 *
 * 为什么抽出来：用户管理（B15，分组树）与敏感词库（B12，平铺分组）各写一份，
 * 结构逐字重复 —— Paper(250) + 新建按钮 + 分组列表（选中态 + 计数 + 选中时编辑/删除）。
 * 差异仅在：分组名渲染（系统组名称/徽标各页不同）与 i18n 文案，故由调用方注入 renderName。
 *
 * @param {array}    items       分组项 [{ id, name, count, virtual?, system?, depth? }]
 * @param {string}   selected    当前选中分组 id
 * @param {func}     onSelect    (id) => void
 * @param {func}     onAdd       点「新建分组」
 * @param {string}   addLabel    新建按钮文案
 * @param {func}     onEdit      (g) => void
 * @param {string}   editLabel   编辑 tooltip
 * @param {func}     onDelete    (g) => void
 * @param {string}   delLabel    删除 tooltip
 * @param {func}     renderName  (g) => node（默认取 g.name）
 */
import React from 'react';
import { Paper, Button, List, ListItemButton, ListItemText, Stack, Typography, IconButton, Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';

export default function GroupSidebar({
  items = [],
  selected,
  onSelect,
  onAdd,
  addLabel,
  onEdit,
  onDelete,
  editLabel,
  delLabel,
  renderName,
  sx,
}) {
  return (
    <Paper variant="outlined" sx={{ width: 250, flexShrink: 0, p: 1.25, display: 'flex', flexDirection: 'column', ...sx }}>
      <Button variant="contained" fullWidth startIcon={<AddIcon />} onClick={onAdd} sx={{ mb: 1 }}>
        {addLabel}
      </Button>
      <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {items.map((g) => (
          <ListItemButton
            key={g.id}
            selected={selected === g.id}
            onClick={() => onSelect(g.id)}
            sx={{ borderRadius: '8px', mb: 0.25, pl: 1 + (g.depth || 0) * 2 }}
          >
            <ListItemText
              primary={renderName ? renderName(g) : g.name}
              sx={{ '& .MuiListItemText-primary': { fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }}
            />
            {/* 右侧：计数常驻；编辑/删除仅当前选中分组显示（React 条件渲染，无 CSS 隐藏） */}
            <Stack direction="row" spacing={0.25} alignItems="center" sx={{ flexShrink: 0 }}>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', bgcolor: 'action.hover', borderRadius: '8px', px: 1 }}>
                {g.count || 0}
              </Typography>
              {selected === g.id && !g.virtual && !g.system && (
                <>
                  <Tooltip title={editLabel}>
                    <IconButton size="small" onClick={(e) => { e.stopPropagation(); onEdit(g); }}>
                      <EditOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={delLabel}>
                    <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); onDelete(g); }}>
                      <DeleteOutlineIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                </>
              )}
            </Stack>
          </ListItemButton>
        ))}
      </List>
    </Paper>
  );
}
