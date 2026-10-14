/**
 * 空间设置弹窗（挂在「中台账号管理」页工具行，工单设置之后）。
 *
 * 配置**构建产物**的自动清理周期与单用户配额 —— 存服务端 kv，
 * **保存后立即生效**（服务端 gc 运行时读取，无需重启）。
 * props: { open, onClose }
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions,
  Stack, Typography, Alert, CircularProgress, TextField, Button,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function StorageSettingsDialog({ open, onClose }) {
  const t = useT();
  const [form, setForm] = useState({ ttlHours: 72, quotaMb: 1024 });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true); setError(''); setNotice('');
    api.getStorageSettings()
      .then((r) => setForm({ ttlHours: r.ttlHours, quotaMb: r.quotaMb }))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      await api.saveStorageSettings({ ttlHours: Number(form.ttlHours), quotaMb: Number(form.quotaMb) });
      setNotice(t('storage_set_saved'));
      setTimeout(() => onClose(), 600);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('storage_set_title')}</DialogTitle>
      <DialogContent>
        {loading ? (
          <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={22} /></Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!!error && <Alert severity="error">{error}</Alert>}
            {!!notice && <Alert severity="success">{notice}</Alert>}

            <TextField
              type="number" size="small" fullWidth
              label={t('storage_set_ttl')}
              value={form.ttlHours}
              onChange={(e) => setForm((f) => ({ ...f, ttlHours: e.target.value }))}
              inputProps={{ min: 1, max: 8760 }}
              helperText={t('storage_set_ttl_hint')}
            />
            <TextField
              type="number" size="small" fullWidth
              label={t('storage_set_quota')}
              value={form.quotaMb}
              onChange={(e) => setForm((f) => ({ ...f, quotaMb: e.target.value }))}
              inputProps={{ min: 0, max: 1048576 }}
              helperText={t('storage_set_quota_hint')}
            />
            <Box>
              <Typography variant="caption" color="text.disabled">{t('storage_set_note')}</Typography>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>{t('btn_cancel')}</Button>
        <Button variant="contained" onClick={save} disabled={saving || loading}>{t('save')}</Button>
      </DialogActions>
    </Dialog>
  );
}
