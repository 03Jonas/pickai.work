/**
 * 工单设置弹窗（挂在「中台账号管理」页工具行，「调整中台菜单」之后）。
 * 设计为**可扩展容器**：后续工单的新配置项直接往 settings / autoreply state 与表单区加字段即可。
 * 现有配置：
 *   - autoWorkflow  AI 自动处理（全局；workflow 类工单由 AI 直接建工作流，仅提交者可见）
 *   - notifyEmail   汇总邮件接收邮箱（全局；9:00/21:00 待处理工单汇总）
 *   - 自动回复       **按后台账号独立设置、独立生效**（编辑的是当前登录账号的配置）
 * props: { open, onClose, username }
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions,
  Stack, FormControlLabel, Switch, Typography, Alert, CircularProgress, Divider, TextField, Button,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function TicketSettingsDialog({ open, onClose, username }) {
  const t = useT();
  const [settings, setSettings] = useState({ autoWorkflow: false, notifyEmail: '' }); // 可扩展：新增配置项加字段
  const [ar, setAr] = useState({ enabled: false, mode: 'every', content: '' }); // 当前登录账号的自动回复配置
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true); setError(''); setNotice('');
    api.getTicketSettings()
      .then((r) => setSettings((s) => ({ ...s, autoWorkflow: !!r.autoWorkflow, notifyEmail: r.notifyEmail || '' })))
      .catch((e) => setError(e.message));
    api.getTicketAutoreply()
      .then((r) => setAr({ enabled: !!r.enabled, mode: r.mode || 'every', content: r.content || '' }))
      .catch((e) => setError((prev) => prev || e.message))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      await api.saveTicketSettings(settings);
      await api.saveTicketAutoreply(ar);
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
              value={settings.notifyEmail || ''}
              onChange={(e) => setSettings((s) => ({ ...s, notifyEmail: e.target.value }))}
              helperText={t('tk_set_email_desc')}
            />

            <Divider />
            {/* —— 自动回复（按后台账号独立设置：编辑的是当前登录账号）—— */}
            <Typography variant="overline" sx={{ color: 'text.secondary', letterSpacing: 1 }}>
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
