/**
 * 语言切换菜单 · 公共层
 *
 * 两端菜单本体（语言清单 + 当前项打勾 + 国旗）完全相同，
 * 只有「触发按钮」样式不同（用户端是顶栏图标按钮、中台是侧栏列表项），故触发按钮仍由各端自己写。
 *
 * 用法：
 *   <IconButton onClick={(e) => setAnchor(e.currentTarget)}><LanguageOutlinedIcon /></IconButton>
 *   <LangMenu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}
 *             onChanged={(code) => saveLang(code)} />   // onChanged 可选：切换后回调（中台用于按账号保存）
 */
import React from 'react';
import { Menu, MenuItem, ListItemIcon, Stack, Box } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import FlagIcon from './FlagIcon';
import { useLang, getLangs, setLang } from '@shared/i18n';

export default function LangMenu({ anchorEl, open, onClose, menuProps, onChanged }) {
  const lang = useLang();
  return (
    <Menu anchorEl={anchorEl} open={open} onClose={onClose} {...menuProps}>
      {getLangs().map((l) => (
        <MenuItem key={l.code} onClick={() => { setLang(l.code); onChanged?.(l.code); onClose(); }}>
          <ListItemIcon>
            {lang === l.code ? <CheckIcon fontSize="small" /> : <Box sx={{ width: 20 }} />}
          </ListItemIcon>
          <Stack direction="row" spacing={1} alignItems="center">
            <FlagIcon code={l.code} />
            <span>{l.label}</span>
          </Stack>
        </MenuItem>
      ))}
    </Menu>
  );
}
