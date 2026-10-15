import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Alert, Typography,
  CircularProgress, MenuItem, InputAdornment, IconButton, Divider, Box,
} from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import VpnKeyOutlinedIcon from '@mui/icons-material/VpnKeyOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { api } from '../api';
import { useT } from '../i18n';

// 与 server/byok.cjs PROVIDERS 对齐
const PROVIDERS = [
  { value: 'deepseek', label: 'DeepSeek', model: 'deepseek-chat' },
  { value: 'openai', label: 'OpenAI', model: 'gpt-4o-mini' },
  { value: 'moonshot', labelKey: 'byok_moonshot', model: 'moonshot-v1-8k' },
  { value: 'custom', labelKey: 'byok_custom', model: '' },
];

const STATE = {
  IDLE: 'idle',         // 未绑定 / 表单待填
  VERIFYING: 'verifying', // 验证中
  SUCCESS: 'success',   // 验证通过
  FAILED: 'failed',     // 验证失败（可重输）
};

/**
 * API Key 弹窗（三种模式）。
 *
 * mode='notice'（**默认**）：**未配置 API 信息提醒** —— 2026-10-15 用户口径。
 *   · 时机：由 App 在**登录完成后**判断并弹出（不在登录回调里立即弹）；
 *   · 条件：只看**是否已配置**（`user.apiKeyMasked` 有值即视为已配置），**不校验连通性、不要求已验证**；
 *   · 交互：**含取消按钮**「稍后再说」→ 关闭且不阻断使用；「立即配置」→ 切到 manage 模式填表。
 * mode='gate'：强制绑定——不可关闭、不可跳过，验证通过才能继续使用（能力保留，登录流程已不再自动使用）。
 * mode='manage'：已登录用户主动查看 / 重新绑定。
 * 状态机：未绑定(idle) → 验证中(verifying) → 通过(success) / 失败(failed → 改后重试)。
 */
export default function ByokDialog({ open, mode = 'notice', user, onSaved, onClose, onLogout, onGoConfig }) {
  const t = useT();
  const isNotice = mode === 'notice';
  const isGate = mode === 'gate';
  const [provider, setProvider] = useState('deepseek');
  const [model, setModel] = useState('');
  const [apiBase, setApiBase] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [phase, setPhase] = useState(STATE.IDLE);
  const [error, setError] = useState('');

  // 打开时：从已绑定信息回填（manage 重绑场景）
  useEffect(() => {
    if (!open) return;
    setPhase(STATE.IDLE);
    setError('');
    setApiKey('');
    setShowKey(false);
    const meta = user?.apiKeyMeta;
    if (meta?.provider) setProvider(meta.provider);
    if (meta?.model) setModel(meta.model);
    else setModel(PROVIDERS.find((p) => p.value === (meta?.provider || 'deepseek'))?.model || '');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const bound = !!user?.apiKeyVerified;

  const pickProvider = (v) => {
    setProvider(v);
    const preset = PROVIDERS.find((p) => p.value === v);
    setModel(preset?.model || '');
    if (v !== 'custom') setApiBase('');
  };

  const submit = async () => {
    setError('');
    setPhase(STATE.VERIFYING);
    try {
      const data = await api.verifyByok({ provider, model, apiKey, apiBase });
      setPhase(STATE.SUCCESS);
      // gate 模式等待用户点「开始使用」；manage 模式短提示后由用户关闭
      if (onSaved) onSaved(data.user);
    } catch (err) {
      setError(err.message);
      setPhase(STATE.FAILED); // 失败：保留输入，改后可重试
    }
  };

  const busy = phase === STATE.VERIFYING;

  // ⭐ notice 模式：纯提醒，**不渲染表单**。
  // 可关闭（Esc / 点遮罩 / 「稍后再说」）——取消即关，不阻断使用；「立即配置」交给 App 切到 manage。
  if (isNotice) {
    return (
      <Dialog open={open} maxWidth="sm" fullWidth onClose={onClose}>
        <DialogTitle sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
          <VpnKeyOutlinedIcon color="primary" />
          {t('byok_notice_t')}
        </DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>{t('byok_notice_hint')}</Alert>
          <Typography variant="caption" color="text.secondary" display="block">
            {t('byok_notice_path')}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {/* 取消按钮（需求硬要求）：关闭提醒，之后仍可从头像菜单的「API Key」入口随时配置 */}
          <Button color="inherit" onClick={onClose} sx={{ mr: 'auto' }}>
            {t('byok_notice_later')}
          </Button>
          <Button variant="contained" onClick={onGoConfig} autoFocus>
            {t('byok_notice_go')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      maxWidth="sm"
      fullWidth
      disableEscapeKeyDown={isGate}
      onClose={isGate ? undefined : onClose}
    >
      <DialogTitle sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
        <VpnKeyOutlinedIcon color="primary" />
        {isGate ? t('byok_gate_t') : t('byok_manage_t')}
      </DialogTitle>
      <DialogContent>
        {isGate && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t('byok_gate_hint')}
          </Alert>
        )}

        {/* 当前绑定状态（manage 模式 / 已绑定回看） */}
        {bound && phase !== STATE.SUCCESS && (
          <Alert
            icon={<CheckCircleIcon fontSize="inherit" />}
            severity="success"
            sx={{ mb: 2 }}
          >
            {t('byok_bound', {
              provider: user.apiKeyMeta?.provider,
              model: user.apiKeyMeta?.model,
              masked: user.apiKeyMasked,
              date: String(user.apiKeyMeta?.verifiedAt || '').slice(0, 10),
            })}
          </Alert>
        )}

        {phase === STATE.SUCCESS ? (
          <Alert icon={<CheckCircleIcon fontSize="inherit" />} severity="success" sx={{ mb: 1 }}>
            {t('byok_ok')}
          </Alert>
        ) : (
          <>
            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
                <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                  {t('byok_err_hint')}
                </Typography>
              </Alert>
            )}
            {busy && (
              <Alert severity="warning" sx={{ mb: 2 }} icon={<CircularProgress size={16} />}>
                {t('byok_verifying')}
              </Alert>
            )}
            {/* autoComplete：本表单填的是服务商凭证，不是站点账号密码——显式声明防止浏览器密码管理器按
                「相邻文本字段 + password 字段 = 用户名/密码」启发式自动填充（Chrome 对 password 字段忽略 off，
                必须用 new-password） */}
            {/* mt：上方几个 Alert 都是条件渲染，全为假时这个表单就是第一个元素、紧贴内容区上沿——
                MUI 对「DialogTitle 紧邻 DialogContent」会把 paddingTop 归零，浮动标签上沿会被裁掉一半。
                有 Alert 在上时其自带 mb:2，无需再补（条件式保证任何组合下间距都不变）。 */}
            <Box component="form" autoComplete="off" sx={{ mt: (isGate || bound || error || busy) ? 0 : 1 }}
              onSubmit={(e) => { e.preventDefault(); if (!busy) submit(); }}>
              <TextField
                select label={t('byok_f_provider')} size="small" fullWidth sx={{ mb: 2 }}
                value={provider} onChange={(e) => pickProvider(e.target.value)} disabled={busy}
              >
                {PROVIDERS.map((p) => <MenuItem key={p.value} value={p.value}>{p.labelKey ? t(p.labelKey) : p.label}</MenuItem>)}
              </TextField>
              <TextField
                label={t('byok_f_model')} size="small" fullWidth sx={{ mb: 2 }}
                name="byok_model" autoComplete="off"
                placeholder={t('byok_f_model_ph')}
                value={model} onChange={(e) => setModel(e.target.value)} disabled={busy} required
              />
              {provider === 'custom' && (
                <TextField
                  label={t('byok_f_apibase')} size="small" fullWidth sx={{ mb: 2 }}
                  name="byok_api_base" autoComplete="off"
                  placeholder="https://your-gateway.com/v1"
                  value={apiBase} onChange={(e) => setApiBase(e.target.value)} disabled={busy} required
                />
              )}
              <TextField
                label={t('byok_f_key')} size="small" fullWidth
                type={showKey ? 'text' : 'password'}
                name="byok_api_key" autoComplete="new-password"
                placeholder="sk-..."
                value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={busy} required
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton size="small" onClick={() => setShowKey((s) => !s)} edge="end">
                        {showKey ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                      </IconButton>
                    </InputAdornment>
                  ),
                }}
              />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                {t('byok_key_hint')}
              </Typography>
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {isGate && (
          <Button color="inherit" onClick={onLogout} disabled={busy} sx={{ mr: 'auto' }}>
            {t('byok_logout')}
          </Button>
        )}
        {!isGate && (
          <Button onClick={onClose} disabled={busy}>
            {phase === STATE.SUCCESS ? t('byok_close') : t('byok_cancel')}
          </Button>
        )}
        {phase === STATE.SUCCESS ? (
          <Button variant="contained" onClick={isGate ? onClose : onClose} autoFocus>
            {isGate ? t('byok_start') : t('byok_done')}
          </Button>
        ) : (
          <Button variant="contained" onClick={submit} disabled={busy}>
            {busy ? <CircularProgress size={18} color="inherit" /> : (bound ? t('byok_reverify') : t('byok_verify'))}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
