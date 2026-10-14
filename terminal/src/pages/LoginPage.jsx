/**
 * 终端管理平台 · 登录页
 *
 * 终端平台持有「授权签发私钥」，因此登录是硬前置——这里不是可选的门面。
 * 登录限流在中台（term-server/auth.cjs）：同一 IP + 账号连续失败 5 次锁 10 分钟。
 *
 * 品牌来自「品牌信息 → 终端」（`terminal_*` 字段）：标题 / Slogan / Logo / 登录背景 / 页脚版权与备案号；
 * 未配置时回落内置默认（默认 Logo 与壁纸由 term-server/assets 提供）。
 */
import React, { useEffect, useState } from 'react';
import { Box, Paper, TextField, Typography, Stack, Alert, Button } from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';
import { DEF_COPYRIGHT, DEF_ICP } from '@shared/components/BrandForm';
import CaptchaField from '@shared/components/CaptchaField';

export default function LoginPage({ onSuccess, brand }) {
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captcha, setCaptcha] = useState(null);        // { id, svg }
  const [captchaInput, setCaptchaInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** 取图形验证码（5 分钟有效、一次性；与 v1.0 / 中台同源实现） */
  const loadCaptcha = () => {
    api.getCaptcha().then((d) => setCaptcha(d)).catch(() => setCaptcha(null));
  };
  useEffect(() => { loadCaptcha(); }, []);

  const loginBg = brand?.terminal_login_bg || '/api/uploads/wallpaper-01-tile.jpg';
  const pageTitle = brand?.terminal_page_title || t('login_title');
  const sub = brand?.terminal_slogan || t('login_sub');
  const logo = brand?.terminal_logo || '/api/uploads/logo.png';
  const copyright = brand?.terminal_copyright || DEF_COPYRIGHT;
  const icp = brand?.terminal_icp || DEF_ICP;

  const submit = async (e) => {
    if (e) e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) { setError(t('login_user_ph')); return; }
    setBusy(true);
    setError('');
    try {
      const r = await api.login(username.trim(), password, captcha?.id, captchaInput.trim());
      onSuccess(r.user);
    } catch (err) {
      setError(err.message || String(err));
      // 图形验证码一次性消费：失败即换图（与中台一致）
      loadCaptcha();
      setCaptchaInput('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{
      minHeight: '100vh', position: 'relative', overflow: 'hidden',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      bgcolor: 'background.default', px: 2,
      ...(loginBg ? { backgroundImage: `url(${loginBg})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
    }}>
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.3)' }} />}

      <Paper variant="outlined" component="form" onSubmit={submit}
        sx={{ p: 4, width: '100%', maxWidth: 400, position: 'relative', zIndex: 1 }}>
        <Stack alignItems="center" spacing={1} sx={{ mb: 2 }}>
          <Box component="img" src={logo} alt="logo" sx={{ height: 44, maxWidth: 180, objectFit: 'contain' }} />
          <Typography variant="h6" textAlign="center">{pageTitle}</Typography>
          <Typography variant="body2" color="text.secondary" textAlign="center">{sub}</Typography>
        </Stack>

        {!!error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Stack spacing={2}>
          <TextField
            label={t('login_user')}
            placeholder={t('login_user_ph')}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            fullWidth
          />
          <TextField
            label={t('login_pass')}
            placeholder={t('login_pass_ph')}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            // Chrome 忽略 password 的 off，必须用 new-password（项目硬规范）
            autoComplete="new-password"
            fullWidth
          />
          <CaptchaField
            value={captchaInput}
            onChange={(e) => setCaptchaInput(e.target.value)}
            svg={captcha?.svg}
            onRefresh={loadCaptcha}
            label={t('captcha')}
            placeholder={t('captcha_ph')}
            refreshTitle={t('captcha_refresh')}
          />
          <Button type="submit" variant="contained" size="large" disabled={busy} fullWidth>
            {busy ? '…' : t('login_btn')}
          </Button>
        </Stack>
      </Paper>

      {/* 页脚：版权 / 备案号（来自「品牌信息 → 终端」；有背景图时用白色以适应深色遮罩） */}
      <Typography sx={{
        position: 'absolute', bottom: 16, left: 0, right: 0, textAlign: 'center',
        fontSize: 12, color: loginBg ? 'rgba(255,255,255,0.85)' : 'text.secondary',
        px: 2,
      }}>
        {copyright}{icp ? `　${icp}` : ''}
      </Typography>
    </Box>
  );
}
