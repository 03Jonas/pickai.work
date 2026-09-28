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

// 与 server/byok.cjs PROVIDERS 对齐
const PROVIDERS = [
  { value: 'deepseek', label: 'DeepSeek', model: 'deepseek-chat' },
  { value: 'openai', label: 'OpenAI', model: 'gpt-4o-mini' },
  { value: 'moonshot', label: 'Moonshot（Kimi）', model: 'moonshot-v1-8k' },
  { value: 'custom', label: '自定义（OpenAI 兼容）', model: '' },
];

const STATE = {
  IDLE: 'idle',         // 未绑定 / 表单待填
  VERIFYING: 'verifying', // 验证中
  SUCCESS: 'success',   // 验证通过
  FAILED: 'failed',     // 验证失败（可重输）
};

/**
 * API Key 绑定弹窗。
 * mode='gate'：新注册用户强制绑定——不可关闭、不可跳过，验证通过才能继续使用；
 * mode='manage'：已登录用户主动查看 / 重新绑定。
 * 状态机：未绑定(idle) → 验证中(verifying) → 通过(success) / 失败(failed → 改后重试)。
 */
export default function ByokDialog({ open, mode = 'gate', user, onSaved, onClose, onLogout }) {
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
        {isGate ? '绑定你的 API Key' : 'API Key 管理'}
      </DialogTitle>
      <DialogContent>
        {isGate && (
          <Alert severity="info" sx={{ mb: 2 }}>
            新账号需要绑定你自己的模型 API Key 并验证通过后，才能使用对话与自动开发功能。
            Key 仅用于调用你指定的模型服务，可随时更换。
          </Alert>
        )}

        {/* 当前绑定状态（manage 模式 / 已绑定回看） */}
        {bound && phase !== STATE.SUCCESS && (
          <Alert
            icon={<CheckCircleIcon fontSize="inherit" />}
            severity="success"
            sx={{ mb: 2 }}
          >
            当前已绑定：{user.apiKeyMeta?.provider} · {user.apiKeyMeta?.model}
            （{user.apiKeyMasked}，{String(user.apiKeyMeta?.verifiedAt || '').slice(0, 10)} 验证通过）。
            下方重新填写并验证即可更换。
          </Alert>
        )}

        {phase === STATE.SUCCESS ? (
          <Alert icon={<CheckCircleIcon fontSize="inherit" />} severity="success" sx={{ mb: 1 }}>
            API Key 验证通过，绑定成功！
          </Alert>
        ) : (
          <>
            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
                <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                  请修改后重新点击「验证并绑定」，或更换 Key / 模型名再试。
                </Typography>
              </Alert>
            )}
            {busy && (
              <Alert severity="warning" sx={{ mb: 2 }} icon={<CircularProgress size={16} />}>
                正在验证 Key（会真实调用一次模型接口，约 3-10 秒）…
              </Alert>
            )}
            <Box component="form" onSubmit={(e) => { e.preventDefault(); if (!busy) submit(); }}>
              <TextField
                select label="模型服务商" size="small" fullWidth sx={{ mb: 2 }}
                value={provider} onChange={(e) => pickProvider(e.target.value)} disabled={busy}
              >
                {PROVIDERS.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
              <TextField
                label="模型名" size="small" fullWidth sx={{ mb: 2 }}
                placeholder="如 deepseek-chat / gpt-4o-mini"
                value={model} onChange={(e) => setModel(e.target.value)} disabled={busy} required
              />
              {provider === 'custom' && (
                <TextField
                  label="API 地址（OpenAI 兼容，以 /v1 结尾）" size="small" fullWidth sx={{ mb: 2 }}
                  placeholder="https://your-gateway.com/v1"
                  value={apiBase} onChange={(e) => setApiBase(e.target.value)} disabled={busy} required
                />
              )}
              <TextField
                label="API Key" size="small" fullWidth
                type={showKey ? 'text' : 'password'}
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
                Key 仅保存在平台数据库用于调用你指定的模型，不会展示给其他人。
              </Typography>
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {isGate && (
          <Button color="inherit" onClick={onLogout} disabled={busy} sx={{ mr: 'auto' }}>
            退出登录
          </Button>
        )}
        {!isGate && (
          <Button onClick={onClose} disabled={busy}>
            {phase === STATE.SUCCESS ? '关闭' : '取消'}
          </Button>
        )}
        {phase === STATE.SUCCESS ? (
          <Button variant="contained" onClick={isGate ? onClose : onClose} autoFocus>
            {isGate ? '开始使用' : '完成'}
          </Button>
        ) : (
          <Button variant="contained" onClick={submit} disabled={busy}>
            {busy ? <CircularProgress size={18} color="inherit" /> : (bound ? '重新验证并绑定' : '验证并绑定')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
