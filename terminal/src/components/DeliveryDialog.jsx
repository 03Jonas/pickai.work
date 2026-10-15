/**
 * 终端 · 交付弹窗（V2.1 远程部署 · S1-09 / S2-01）
 *
 * 用途：把一个实例「交给」目标机 —— 生成**一次性引导令牌**并给出安装命令。
 *
 * 交互要点：
 *   · 令牌**明文只在生成时展示一次**（库里只存哈希），此后只能「重新生成」（旧令牌立即失效）；
 *   · 安装命令一键复制；同时给出公钥指纹（客户可核对）与目标机要求；
 *   · 目标机**只出站**：不需要公网 IP、不需要开入站端口、终端不持有目标机任何凭据。
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Alert, Typography, Box,
  Stack, Chip, Divider, IconButton, Tooltip, CircularProgress,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import { api } from '../api';
import { useT } from '../i18n';

/** 安装命令块：等宽字体 + 可滚动 + 复制按钮 */
function CommandBlock({ command, t }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* 剪贴板不可用时用户可手动选中 */ }
  };
  return (
    <Box sx={{
      position: 'relative', bgcolor: 'grey.100', border: '1px solid', borderColor: 'divider',
      borderRadius: 1, p: 1.5, pr: 5, fontFamily: 'monospace', fontSize: 12.5,
      whiteSpace: 'pre-wrap', wordBreak: 'break-all', lineHeight: 1.7,
    }}>
      {command}
      <Tooltip title={copied ? t('dlv_copied') : t('dlv_copy')}>
        <IconButton size="small" onClick={copy} sx={{ position: 'absolute', top: 6, right: 6 }}>
          {copied ? <CheckCircleOutlineIcon fontSize="small" color="success" /> : <ContentCopyIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
    </Box>
  );
}

export default function DeliveryDialog({ open, instance, onClose }) {
  const t = useT();
  const [status, setStatus] = useState(null);
  const [issued, setIssued] = useState(null);   // { token, expiresAt, installCommand, publicKeyFingerprint }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !instance) return;
    setIssued(null);
    setError('');
    api.bootstrapStatus(instance.id)
      .then(setStatus)
      .catch((e) => setError(e.message));
  }, [open, instance]);

  const issue = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.issueBootstrap(instance.id);
      setIssued(r);
      setStatus(await api.bootstrapStatus(instance.id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setError('');
    try {
      await api.revokeBootstrap(instance.id);
      setIssued(null);
      setStatus(await api.bootstrapStatus(instance.id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!instance) return null;

  const tokenLine = () => {
    if (!status) return null;
    if (!status.hasToken) return <Chip size="small" label={t('dlv_token_none')} />;
    if (status.usedAt) return <Chip size="small" color="success" label={t('dlv_token_used', { at: String(status.usedAt).slice(0, 16).replace('T', ' ') })} />;
    if (status.expired) return <Chip size="small" color="error" label={t('dlv_token_expired')} />;
    return <Chip size="small" color="warning" label={t('dlv_token_usable', { d: status.daysLeft })} />;
  };

  return (
    <Dialog open={open} maxWidth="md" fullWidth onClose={onClose}>
      <DialogTitle sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
        <KeyOutlinedIcon color="primary" />
        {t('dlv_title', { name: instance.name })}
      </DialogTitle>

      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Alert severity="info" sx={{ mb: 2 }}>{t('dlv_intro')}</Alert>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">{t('dlv_token_status')}</Typography>
          {tokenLine()}
          {status && status.usable && (
            <Button size="small" color="inherit" onClick={revoke} disabled={busy}>{t('dlv_btn_revoke')}</Button>
          )}
        </Stack>

        {issued ? (
          <>
            <Alert severity="warning" sx={{ mb: 1 }}>{t('dlv_cmd_once')}</Alert>
            <CommandBlock command={issued.installCommand} t={t} />
            <Stack direction="row" spacing={2} sx={{ mt: 1.5, flexWrap: 'wrap' }}>
              <Typography variant="caption" color="text.secondary">
                {t('dlv_expires', { at: String(issued.expiresAt).slice(0, 16).replace('T', ' '), d: issued.ttlDays })}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('dlv_pubkey')}：{issued.publicKeyFingerprint}
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              {t('dlv_cmd_again')}
            </Typography>
          </>
        ) : (
          <>
            <Divider sx={{ mb: 2 }} />
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('dlv_requirement')}</Typography>
            <Button variant="contained" onClick={issue} disabled={busy || !status}>
              {busy ? <CircularProgress size={18} color="inherit" /> : (status && status.hasToken ? t('dlv_btn_reissue') : t('dlv_btn_issue'))}
            </Button>
            {status && status.hasToken && !status.usedAt && !status.expired && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                {t('dlv_reissue_warn')}
              </Typography>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{t('dlv_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
