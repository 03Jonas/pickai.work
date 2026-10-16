/**
 * pickai.work · 公共层 · 左栏分组面板（用户端 / 业务中台 / 终端平台共用）
 *
 * 结构：Paper(250) + 顶部整宽「新建分组」按钮 + 分组列表
 *       （选中态高亮 / 右侧计数徽标常驻 / **仅当前选中分组才显示编辑与删除**）。
 * 子分组不由行内按钮创建，而是**在弹窗里选「上级分组」**。
 *
 * 本组件只依赖 MUI，文案由调用方传入（i18n 文案全部走 props），故不与任何一端的字典耦合。
 * 原为业务中台内部件（console/src/components/GroupSidebar.jsx），2026-10-14 上提公共层，
 * 终端平台 GroupSidebar 与之合并（终端不传 system 字段，`!g.system` 恒真 → 行为不变）。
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
import {
  Paper, Button, List, ListItemButton, ListItemText, Stack, Typography, IconButton, Tooltip,
} from '@mui/material';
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
