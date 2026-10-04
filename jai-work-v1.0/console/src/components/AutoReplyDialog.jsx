/**
 * 自动回复配置弹窗（工单管理页工具行入口，**不与工单设置混在一起**）。
 * 配置对象 = **当前登录后台账号**（按账号独立设置、独立生效）：
 *   - 启用开关 / 触发模式（每次触发 · 每日首次触发）/ 回复内容（纯文本，≤1000 字）
 * 接口：GET/POST /admin/tickets/autoreply（服务端绑定当前登录账号，前端不传 userId）
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions,
  Stack, FormControlLabel, Switch, Typography, Alert, CircularProgress, TextField, Button,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function AutoReplyDialog({ open, onClose, username }) {
  const t = useT();
  const [ar, setAr] = useState({ enabled: false, mode: 'every', content: '' });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true); setError(''); setNotice('');
    api.getTicketAutoreply()
      .then((r) => setAr({ enabled: !!r.enabled, mode: r.mode || 'every', content: r.content || '' }))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      await api.saveTicketAutoreply(ar);
      setNotice(t('tk_ar_saved'));
      setTimeout(() => onClose(), 600);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('tk_ar_title')}</DialogTitle>
      <DialogContent>
        {loading ? (
          <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={22} /></Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!!error && <Alert severity="error">{error}</Alert>}
            {!!notice && <Alert severity="success">{notice}</Alert>}

            <Typography variant="caption" color="text.secondary">
              {t('tk_ar_section', { username: username || '' })}
            </Typography>

            <FormControlLabel
              control={(
                <Switch
                  checked={!!ar.enabled}
                  onChange={(e) => setAr((s) => ({ ...s, enabled: e.target.checked }))}
                />
              )}
              label={(
                <Box>
                  <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{t('tk_ar_enabled')}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t('tk_ar_scope_hint')}
                  </Typography>
                </Box>
              )}
              sx={{ alignItems: 'flex-start', m: 0 }}
            />

            {ar.enabled && (
              <>
                <TextField
                  select fullWidth size="small"
                  label={t('tk_ar_mode')}
                  value={ar.mode}
                  onChange={(e) => setAr((s) => ({ ...s, mode: e.target.value }))}
                  SelectProps={{ native: true }}
                >
                  <option value="every">{t('tk_ar_mode_every')}</option>
                  <option value="daily_first">{t('tk_ar_mode_daily')}</option>
                </TextField>
                <TextField
                  label={t('tk_ar_content')} multiline minRows={3} maxRows={8} fullWidth size="small"
                  value={ar.content}
                  onChange={(e) => setAr((s) => ({ ...s, content: e.target.value }))}
                  inputProps={{ maxLength: 1000 }}
                  helperText={`${(ar.content || '').length}/1000 · ${t('tk_ar_content_hint')}`}
                />
              </>
            )}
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
