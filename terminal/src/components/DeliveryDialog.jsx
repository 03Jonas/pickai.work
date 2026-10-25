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
  Stack, Chip, Divider, IconButton, Tooltip, CircularProgress, Select, MenuItem,
} from '@mui/material';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import CodeBlock from '@shared/components/CodeBlock';
import { fmtDateTime } from '@shared/utils/format';

export default function DeliveryDialog({ open, instance, onClose }) {
  const t = useT();
  const [status, setStatus] = useState(null);
  const [issued, setIssued] = useState(null);   // { token, expiresAt, installCommand, publicKeyFingerprint }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // V2.2 · 升级令牌（2026-10-18）：签发时锁定版本，外部运维机用它触发升级
  const [upgStatus, setUpgStatus] = useState(null);
  const [upgVersions, setUpgVersions] = useState([]);
  const [upgVer, setUpgVer] = useState('');
  const [upgIssued, setUpgIssued] = useState(null);
  const [upgBusy, setUpgBusy] = useState(false);
  const [upgErr, setUpgErr] = useState('');

  useEffect(() => {
    if (!open || !instance) return;
    setIssued(null);
    setError('');
    setUpgIssued(null);
    setUpgErr('');
    setUpgVer('');
    api.bootstrapStatus(instance.id)
      .then(setStatus)
      .catch((e) => setError(e.message));
    api.upgradeTokenStatus(instance.id).then(setUpgStatus).catch(() => setUpgStatus(null));
    api.upgradeVersions().then((r) => setUpgVersions((r && r.versions) || [])).catch(() => setUpgVersions([]));
  }, [open, instance]);

  const issueUpg = async () => {
    setUpgBusy(true);
    setUpgErr('');
    try {
      const r = await api.issueUpgradeToken(instance.id, upgVer);
      setUpgIssued(r);
      setUpgStatus(await api.upgradeTokenStatus(instance.id));
    } catch (e) {
      setUpgErr(e.message);
    } finally {
      setUpgBusy(false);
    }
  };

  const revokeUpg = async () => {
    setUpgBusy(true);
    setUpgErr('');
    try {
      await api.revokeUpgradeToken(instance.id);
      setUpgIssued(null);
      setUpgStatus(await api.upgradeTokenStatus(instance.id));
    } catch (e) {
      setUpgErr(e.message);
    } finally {
      setUpgBusy(false);
    }
  };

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
    if (status.usedAt) return <Chip size="small" color="success" label={t('dlv_token_used', { at: fmtDateTime(status.usedAt) })} />;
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
            <CodeBlock text={issued.installCommand} copyable bordered />
            <Stack direction="row" spacing={2} sx={{ mt: 1.5, flexWrap: 'wrap' }}>
              <Typography variant="caption" color="text.secondary">
                {t('dlv_expires', { at: fmtDateTime(issued.expiresAt), d: issued.ttlDays })}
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

        {/* ---- V2.2 · 升级令牌（2026-10-18）：只授权升到**签发时锁定的版本**，TTL 48h，可重复使用 ---- */}
        <Divider sx={{ my: 3 }} />
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>{t('upgtok_title')}</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
          {t('upgtok_intro')}
        </Typography>

        {upgErr && <Alert severity="error" sx={{ mb: 1.5 }}>{upgErr}</Alert>}

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
          <Typography variant="body2" color="text.secondary">{t('upgtok_status')}</Typography>
          {!upgStatus || !upgStatus.hasToken
            ? <Chip size="small" label={t('dlv_token_none')} />
            : upgStatus.expired
              ? <Chip size="small" color="error" label={t('dlv_token_expired')} />
              : <Chip size="small" color="warning" label={t('upgtok_usable', { v: upgStatus.version, h: upgStatus.hoursLeft })} />}
          {upgStatus && upgStatus.hasToken && (
            <Button size="small" color="inherit" onClick={revokeUpg} disabled={upgBusy}>{t('dlv_btn_revoke')}</Button>
          )}
        </Stack>

        {upgIssued ? (
          <>
            <Alert severity="warning" sx={{ mb: 1 }}>{t('upgtok_once')}</Alert>
            <CodeBlock text={`curl -s -X POST ${window.location.origin}/api/agent/upgrade -H 'Content-Type: application/json' -d '{"token":"${upgIssued.token}","version":"${upgIssued.version}"}'`} copyable bordered />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              {t('upgtok_expires', { at: fmtDateTime(upgIssued.expiresAt), h: upgIssued.ttlHours })}
            </Typography>
          </>
        ) : (
          <Stack direction="row" spacing={1} alignItems="center">
            <Select size="small" value={upgVer} onChange={(e) => setUpgVer(e.target.value)} displayEmpty sx={{ minWidth: 160, fontSize: 13 }}>
              <MenuItem value="" disabled>{t('upgtok_pick')}</MenuItem>
              {upgVersions.map((v) => (
                <MenuItem key={v.version} value={v.version} sx={{ fontSize: 13 }}>{v.version}</MenuItem>
              ))}
            </Select>
            <Button variant="outlined" onClick={issueUpg} disabled={upgBusy || !upgVer}>
              {upgBusy ? <CircularProgress size={18} color="inherit" /> : (upgStatus && upgStatus.hasToken ? t('dlv_btn_reissue') : t('upgtok_btn'))}
            </Button>
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{t('dlv_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
