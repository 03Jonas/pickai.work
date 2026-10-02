/**
 * 工作流排序弹窗：仅展示「正常 + 已锁定」的工作流（与用户端向导可见范围一致），
 * 每行上移 / 下移 / 置顶；每次操作调 moveMode 落库后重新拉取，顺序即所见即所得。
 * props: { open, onClose }
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Stack, Typography, IconButton, Tooltip, Button, CircularProgress, Divider,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { api } from '../api';
import { useT } from '../i18n';

export default function WorkflowSortDialog({ open, onClose }) {
  const t = useT();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const r = await api.listModes();
      // 只显示向导可见的工作流：正常（active）或已锁定（草稿/已禁用不下发用户端，不占视觉位）
      setRows((r.modes || [])
        .filter((m) => (m.config?.status || 'active') === 'active' || m.locked)
        .map((m) => ({ mode: m.mode, name: m.meta?.name || m.mode, locked: !!m.locked })));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) load();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (mode, dir) => {
    setError('');
    try {
      await api.moveMode(mode, dir);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_sort_title')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('wf_sort_hint')}
        </Typography>
        {!!error && <ErrorAlert error={error} sx={{ mb: 1.5 }} />}
        {loading && rows.length === 0 ? (
          <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={22} /></Stack>
        ) : (
          <Stack divider={<Divider flexItem />} sx={{ maxHeight: 380, overflow: 'auto' }}>
            {rows.map((row, i) => (
              <Stack key={row.mode} direction="row" alignItems="center" spacing={1} sx={{ py: 1 }}>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {row.name}
                  {row.locked && <LockOutlinedIcon sx={{ fontSize: 13, ml: 0.5, verticalAlign: 'middle', color: 'text.disabled' }} />}
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{row.mode}</Typography>
                </Typography>
                <Tooltip title={t('wf_sort_top')}>
                  <span>
                    <IconButton size="small" disabled={i === 0} onClick={() => move(row.mode, 'top')}>
                      <VerticalAlignTopIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title={t('wf_sort_up')}>
                  <span>
                    <IconButton size="small" disabled={i === 0} onClick={() => move(row.mode, 'up')}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title={t('wf_sort_down')}>
                  <span>
                    <IconButton size="small" disabled={i === rows.length - 1} onClick={() => move(row.mode, 'down')}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{t('btn_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
