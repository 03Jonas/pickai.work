/**
 * JAI-work · 界面背景设置弹窗（顶栏头像菜单「界面背景」进入）
 * 三个选项卡（即时生效）：
 *   默认背景   → 跟随中台品牌管理配置（清个人背景+透明度）
 *   自定义背景 → 上传个人图片 + 个人透明度滑杆（默认 15%，拖动结束提交）
 *   无背景     → 不使用背景图，界面纯主题色
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, Typography,
  Box, Slider, CircularProgress, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import WallpaperRounded from '@mui/icons-material/WallpaperRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from './ui';

const DEF_OPACITY = 15;

export default function BackgroundDialog({ open, user, defaultBg, onClose, onSaved }) {
  const t = useT();
  const bgFileRef = useRef(null);
  const [bgBusy, setBgBusy] = useState(false);
  const [mode, setMode] = useState('default');            // default | custom | none
  const [opacityDraft, setOpacityDraft] = useState(DEF_OPACITY); // 拖动中只改草稿，松手提交
  const [error, setError] = useState(null);

  // 打开时根据当前用户状态定位选项卡
  useEffect(() => {
    if (open) {
      setBgBusy(false);
      setMode(user?.bgNone ? 'none' : user?.backgroundUrl ? 'custom' : 'default');
      setOpacityDraft(user?.bgOpacity != null && user.bgOpacity !== '' ? Number(user.bgOpacity) : DEF_OPACITY);
      setError(null);
    }
  }, [open, user?.bgNone, user?.backgroundUrl, user?.bgOpacity]);

  const close = () => { onClose(); };

  // ---- 即时提交 ----
  const applyChange = async (fn) => {
    setBgBusy(true);
    setError(null);
    try {
      const d = await fn();
      onSaved?.(d.user);
    } catch (e2) {
      setError(e2.message);
    } finally {
      setBgBusy(false);
    }
  };

  // 切选项卡：默认/无背景立即提交；自定义仅切换视图（上传后才落库）
  const switchMode = (m) => {
    if (!m || m === mode || bgBusy) return;
    setMode(m);
    if (m === 'default') applyChange(() => api.updateBackground('', null));
    if (m === 'none') applyChange(() => api.setBackgroundNone());
  };

  const submitBg = (dataUrl) => applyChange(() => api.updateBackground(dataUrl));
  const submitOpacity = (v) => applyChange(() => api.updateBgOpacity(v));

  const pickBgFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) {
      setError('仅支持 png / jpg / webp / gif 图片');
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      setError('图片不能超过 2MB，请压缩后再上传');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => submitBg(String(reader.result || ''));
    reader.onerror = () => setError('图片读取失败，请重试');
    reader.readAsDataURL(f);
  };

  const hasCustomBg = !!user?.backgroundUrl;
  const customPreview = user?.backgroundUrl || null;
  const preview = mode === 'custom' ? customPreview : mode === 'default' ? defaultBg : null;

  return (
    <Dialog open={open} onClose={bgBusy ? undefined : close} maxWidth="xs" fullWidth>
      <DialogTitle>{t('menu_bg')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ py: 1.5 }}>
          {/* 三选项卡 */}
          <ToggleButtonGroup
            exclusive fullWidth size="small"
            value={mode}
            onChange={(e, m) => switchMode(m)}
            disabled={bgBusy}
          >
            <ToggleButton value="default">{t('bg_mode_default')}</ToggleButton>
            <ToggleButton value="custom">{t('bg_mode_custom')}</ToggleButton>
            <ToggleButton value="none">{t('bg_mode_none')}</ToggleButton>
          </ToggleButtonGroup>

          {/* 预览 */}
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{
              width: 120, height: 64, borderRadius: 1.5, overflow: 'hidden', flexShrink: 0,
              bgcolor: 'background.default', border: '1px dashed', borderColor: 'divider',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              {preview
                ? <Box component="img" src={preview} alt={t('menu_bg')} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <Typography variant="caption" color="text.secondary">{t('profile_bg_none')}</Typography>}
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
              {mode === 'default' && t('bg_desc_default')}
              {mode === 'none' && t('bg_desc_none')}
              {mode === 'custom' && (hasCustomBg ? t('profile_bg_hint') : t('bg_desc_custom_empty'))}
            </Typography>
          </Stack>

          {/* 自定义背景：上传 + 透明度 */}
          {mode === 'custom' && (
            <Box sx={{ pr: 1 }}>
              <Button size="small" variant="outlined" startIcon={bgBusy ? <CircularProgress size={14} /> : <WallpaperRounded />}
                onClick={() => bgFileRef.current?.click()} disabled={bgBusy}>
                {bgBusy ? t('profile_saving') : hasCustomBg ? t('bg_btn_change') : t('profile_bg_upload')}
              </Button>
              {hasCustomBg && (
                <Box sx={{ mt: 1 }}>
                  <Stack direction="row" alignItems="center" spacing={1.5}>
                    <Typography variant="body2" sx={{ fontWeight: 600, flexShrink: 0 }}>{t('profile_bg_opacity')}</Typography>
                    <Slider size="small" min={0} max={100} step={5} sx={{ mx: 1 }}
                      value={Number.isFinite(opacityDraft) ? opacityDraft : DEF_OPACITY}
                      disabled={bgBusy}
                      onChange={(e, v) => setOpacityDraft(v)}
                      onChangeCommitted={(e, v) => submitOpacity(v)} />
                    <Typography variant="body2" color="text.secondary" sx={{ width: 40, textAlign: 'right', flexShrink: 0 }}>
                      {Number.isFinite(opacityDraft) ? opacityDraft : DEF_OPACITY}%
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">{t('profile_bg_opacity_hint')}</Typography>
                </Box>
              )}
            </Box>
          )}

          <input ref={bgFileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pickBgFile} />
          <ErrorAlert error={error} onClose={() => setError(null)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} disabled={bgBusy} sx={{ color: 'text.secondary' }}>{t('profile_cancel')}</Button>
      </DialogActions>
    </Dialog>
  );
}
