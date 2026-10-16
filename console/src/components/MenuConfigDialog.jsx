/**
 * pickai.work 业务中台 · 菜单配置弹窗（入口在中台账号管理页，2026-10-02 由模板库页迁来）
 * 调整中台菜单的显示名称与顺序（上移/下移）；保存后侧栏与顶栏页面标题即时生效。
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button,
  Stack, Box, IconButton, Typography, Paper, Alert,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import BusyButton from '@shared/components/BusyButton';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import { api } from '../api';
import { buildMenus } from '../menus';
import { useT } from '../i18n';

export default function MenuConfigDialog({ open, onClose, settings, source, onSaved }) {
  const t = useT();
  const [items, setItems] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // M3-04：终端接管后菜单为只读（实例侧改不了；后端也会拒绝保存）
  const readOnly = source === 'terminal';

  // 每次打开时按当前生效顺序初始化可编辑列表
  useEffect(() => {
    if (!open) return;
    setError('');
    setItems(buildMenus(settings, t).map(({ key, label, group }) => ({ key, label, group })));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (index, dir) => {
    const next = [...items];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
  };

  const rename = (index, label) => {
    const next = [...items];
    next[index] = { ...next[index], label };
    setItems(next);
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      // 只把「改过的名字」写入配置；保持默认名的项提交空串（后端存 null）→
      // 前端继续走 i18n 默认名，切换语言时菜单名才会跟着变。
      const defs = Object.fromEntries(buildMenus({}, t).map((d) => [d.key, d.label]));
      const payload = items.map((m, i) => {
        const name = m.label.trim();
        return { key: m.key, label: name === defs[m.key] ? '' : name, sort: i + 1 };
      });
      const r = await api.saveMenuSettings(payload);
      if (onSaved) onSaved(r.settings || {});
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('menucfg_title')}</DialogTitle>
      <DialogContent>
        {error && <ErrorAlert error={error} sx={{ mt: 1 }} />}
        {readOnly ? (
          <Alert severity="info" sx={{ mb: 2 }}>{t('menucfg_terminal_readonly')}</Alert>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('menucfg_hint')}
          </Typography>
        )}
        <Stack spacing={1}>
          {items.map((m, i) => (
            <Paper key={m.key} variant="outlined" sx={{ p: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Stack sx={{ flexShrink: 0 }}>
                <IconButton size="small" disabled={readOnly || i === 0} onClick={() => move(i, -1)}>
                  <ArrowUpwardIcon fontSize="inherit" />
                </IconButton>
                <IconButton size="small" disabled={readOnly || i === items.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDownwardIcon fontSize="inherit" />
                </IconButton>
              </Stack>
              <TextField
                size="small" fullWidth disabled={readOnly}
                value={m.label}
                onChange={(e) => rename(i, e.target.value)}
                InputProps={{ endAdornment: (
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    {m.group} · {m.key}
                  </Typography>
                ) }}
              />
            </Paper>
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: 'block' }}>
          {t('menucfg_hint2')}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{t('btn_cancel')}</Button>
        <BusyButton variant="contained" onClick={save} busy={saving} disabled={readOnly}>
          {t('menucfg_save')}
        </BusyButton>
      </DialogActions>
    </Dialog>
  );
}
