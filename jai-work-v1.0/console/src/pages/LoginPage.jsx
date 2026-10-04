import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, TextField, Button, CircularProgress, IconButton,
  Tooltip, Stack, Menu, ListItemButton, ListItemIcon, ListItemText,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { api } from '../api';
import { LANGS, useT, getLang, setLang } from '../i18n';
import FlagIcon from '@shared/components/FlagIcon';
import { DEF_COPYRIGHT, DEF_ICP } from './BrandPage';

/** 语言切换按钮（右上角，主题切换旁；登录背景图上图标用白色保证可读） */
function LangSwitch() {
  const t = useT();
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Tooltip title={t('lang_title')}>
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} sx={{ position: 'absolute', top: 16, right: 56, zIndex: 2, color: '#fff' }}>
          <LanguageOutlinedIcon />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {LANGS.map((l) => (
          <ListItemButton key={l.code} onClick={() => { setLang(l.code); setAnchor(null); }}>
            <ListItemIcon>{getLang() === l.code ? <CheckIcon fontSize="small" /> : <Box sx={{ width: 20 }} />}</ListItemIcon>
            <Stack direction="row" spacing={1} alignItems="center">
              <FlagIcon code={l.code} />
              <ListItemText primary={l.label} />
            </Stack>
          </ListItemButton>
        ))}
      </Menu>
    </>
  );
}

/** 中台登录页：品牌背景图 / 页面标题来自品牌管理配置（brand 可为 null，用默认） */
export default function LoginPage({ onLogin, brand, mode = 'light', onToggleMode }) {
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [captcha, setCaptcha] = useState(null);   // { id, svg }
  const [captchaInput, setCaptchaInput] = useState('');
  const loginBg = brand?.console_login_bg || '/api/uploads/wallpaper-01-tile.jpg';
  const pageTitle = brand?.console_page_title || '业务中台';
  const sub = brand?.console_slogan || '业务管理后台';

  // 图形验证码：进入/失败后刷新
  const loadCaptcha = useCallback(() => {
    api.getCaptcha().then((d) => { setCaptcha(d); setCaptchaInput(''); }).catch(() => {});
  }, []);
  useEffect(() => { loadCaptcha(); }, [loadCaptcha]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await api.login(username.trim(), password, captcha?.id, captchaInput.trim());
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
      loadCaptcha(); // 验证码一次性，失败即换图
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box sx={{
      position: 'relative',
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      p: 2,
      ...(loginBg ? {
        backgroundImage: `url(${loginBg})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      } : { bgcolor: 'background.default' }),
    }}>
      {/* 主题/语言切换（登录页也可一键切换，选择全局持久化） */}
      <Tooltip title={mode === 'light' ? t('theme_to_dark') : t('theme_to_light')}>
        <IconButton
          onClick={onToggleMode}
          sx={{ position: 'absolute', top: 16, right: 16, zIndex: 2, color: '#fff' }}
        >
          {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
        </IconButton>
      </Tooltip>
      <LangSwitch />
      {/* 背景图上的遮罩，保证登录卡可读 */}
      {loginBg && <Box sx={{ position: 'absolute', inset: 0, bgcolor: 'rgba(15, 23, 42, 0.3)' }} />}
      <Paper elevation={0} sx={{ p: 4, width: 380, borderRadius: '14px', border: '1px solid', borderColor: 'divider', position: 'relative', zIndex: 1 }}>
        <Box component="img" src={brand?.console_logo || '/api/uploads/logo.png'} alt="logo"
          sx={{ display: 'block', width: 96, height: 96, borderRadius: '8px', objectFit: 'contain', mb: 1, mx: 'auto' }} />
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, textAlign: 'center' }}>{pageTitle}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, textAlign: 'center' }}>
          {sub} · {t('login_admin_entry')}
        </Typography>
        {error && <ErrorAlert error={error} />}
        <Box component="form" onSubmit={submit}>
          <TextField
            label={t('username')} fullWidth size="small" sx={{ mb: 2 }}
            value={username} onChange={(e) => setUsername(e.target.value)}
            autoFocus required
          />
          <TextField
            label={t('password')} type="password" fullWidth size="small" sx={{ mb: 2 }}
            value={password} onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
            <TextField
              label={t('captcha')} fullWidth size="small" required
              placeholder={t('captcha_ph')}
              value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)}
              inputProps={{ maxLength: 4, autoCapitalize: 'characters' }}
            />
            <Tooltip title={t('captcha_refresh')}>
              <Box onClick={loadCaptcha} sx={{
                flexShrink: 0, width: 128, height: 44, borderRadius: '8px', cursor: 'pointer',
                overflow: 'hidden', bgcolor: '#EEF1F5',
                '&:hover': { opacity: 0.85 }, transition: 'opacity 0.15s',
              }}>
                {captcha?.svg && (
                  <Box component="img"
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`}
                    alt={t('captcha')} sx={{ width: '100%', height: '100%', display: 'block' }} />
                )}
              </Box>
            </Tooltip>
          </Stack>
          <Button type="submit" variant="contained" fullWidth disabled={loading}
            sx={{ py: 1, color: '#fff', '&.Mui-disabled': { color: 'rgba(255,255,255,0.7)' } }}>
            {loading ? <CircularProgress size={20} color="inherit" /> : t('login_btn')}
          </Button>
        </Box>
      </Paper>

      {/* 底部版权信息 + 备案号（品牌管理配置，白色小字居中，各占一行） */}
      <Box sx={{
        position: 'absolute', left: 0, right: 0, bottom: 8, zIndex: 2,
        textAlign: 'center', fontSize: 12, color: '#fff', px: 2,
      }}>
        <Box component="div">{brand?.footer_copyright || DEF_COPYRIGHT}</Box>
        <Box component="div">{brand?.footer_icp || DEF_ICP}</Box>
      </Box>
    </Box>
  );
}
