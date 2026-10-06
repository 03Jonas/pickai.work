/**
 * 工单设置弹窗（挂在「中台账号管理」页工具行，「调整中台菜单」之后）。
 * **只放全局设置**（自动回复已独立到「工单管理」页的 AutoReplyDialog，按账号配置）。
 * 设计为可扩展容器：后续工单的全局配置项直接往 settings state 与表单区加字段即可。
 * 现有配置：
 *   - autoWorkflow  AI 自动处理（workflow 类工单由 AI 直接建工作流，仅提交者可见）
 *   - notifyEmail   汇总邮件接收邮箱（9:00/21:00 待处理工单汇总）
 * props: { open, onClose }
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions,
  Stack, FormControlLabel, Switch, Typography, Alert, CircularProgress, TextField, Button,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function TicketSettingsDialog({ open, onClose }) {
  const t = useT();
  const [settings, setSettings] = useState({ autoWorkflow: false, notifyEmail: '' }); // 可扩展：新增配置项加字段
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true); setError(''); setNotice('');
    api.getTicketSettings()
      .then((r) => setSettings((s) => ({ ...s, autoWorkflow: !!r.autoWorkflow, notifyEmail: r.notifyEmail || '' })))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      await api.saveTicketSettings(settings);
      setNotice(t('tk_set_saved'));
      setTimeout(() => onClose(), 600);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('tk_set_title')}</DialogTitle>
      <DialogContent>
        {loading ? (
          <Stack alignItems="center" sx={{ py: 4 }}><CircularProgress size={22} /></Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!!error && <Alert severity="error">{error}</Alert>}
            {!!notice && <Alert severity="success">{notice}</Alert>}

            {/* —— 全局配置区（可扩展：新增项往下加 FormControlLabel/字段）—— */}
            <FormControlLabel
              control={(
                <Switch
                  checked={!!settings.autoWorkflow}
                  onChange={(e) => setSettings((s) => ({ ...s, autoWorkflow: e.target.checked }))}
                />
              )}
              label={(
                <Box>
                  <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{t('tk_set_auto')}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t('tk_set_auto_desc')}
                  </Typography>
                </Box>
              )}
              sx={{ alignItems: 'flex-start', m: 0 }}
            />
            <TextField
              label={t('tk_set_email')} size="small" fullWidth type="email"
              placeholder={t('tk_set_email_ph')}
              name="tk_notify_email" autoComplete="off"
              value={settings.notifyEmail || ''}
              onChange={(e) => setSettings((s) => ({ ...s, notifyEmail: e.target.value }))}
              helperText={t('tk_set_email_desc')}
            />
            <Typography variant="caption" color="text.disabled">{t('tk_set_more_hint')}</Typography>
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
