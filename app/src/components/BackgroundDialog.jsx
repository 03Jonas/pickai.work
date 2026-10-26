/**
 * pickai.work · 界面背景设置弹窗（顶栏头像菜单「界面背景」进入）
 * 三个选项卡（即时生效）：
 *   默认背景   → 跟随中台品牌管理配置（清个人背景+透明度）
 *   自定义背景 → 上传个人图片 + 个人透明度滑杆（默认 15%，拖动结束提交）
 *   无背景     → 不使用背景图，界面纯主题色
 * 弹窗底部另有「栏位不透明度」：首页左栏（我的项目）/ 中栏（版本）/ 右栏（版本详情）的白底可各自调透明，
 * 默认 100%（不透明）；与背景图来源无关，故独立于三个选项卡，任何模式下都可调。
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, Typography,
  Box, Slider, CircularProgress, ToggleButton, ToggleButtonGroup, Divider,
} from '@mui/material';
import WallpaperRounded from '@mui/icons-material/WallpaperRounded';
import { useImagePicker } from '@shared/hooks/useImagePicker';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from './ui';

const DEF_OPACITY = 15;
/** 栏位底色不透明度的缺省值：100 = 完全不透明（与后端「空值 = 100」语义一致） */
const DEF_BAR_OPACITY = 100;

export default function BackgroundDialog({ open, user, defaultBg, onClose, onSaved }) {
  const t = useT();
  const [bgBusy, setBgBusy] = useState(false);
  const [mode, setMode] = useState('default');            // default | custom | none
  const [opacityDraft, setOpacityDraft] = useState(DEF_OPACITY); // 拖动中只改草稿，松手提交
  const [barDraft, setBarDraft] = useState(DEF_BAR_OPACITY);     // 我的项目栏
  const [versDraft, setVersDraft] = useState(DEF_BAR_OPACITY);   // 版本栏
  const [detDraft, setDetDraft] = useState(DEF_BAR_OPACITY);     // 版本详情栏
  const [error, setError] = useState(null);

  // 打开时根据当前用户状态定位选项卡
  useEffect(() => {
    if (open) {
      setBgBusy(false);
      setMode(user?.bgNone ? 'none' : user?.backgroundUrl ? 'custom' : 'default');
      setOpacityDraft(user?.bgOpacity != null && user.bgOpacity !== '' ? Number(user.bgOpacity) : DEF_OPACITY);
      setBarDraft(user?.barOpacity != null && user.barOpacity !== '' ? Number(user.barOpacity) : DEF_BAR_OPACITY);
      setVersDraft(user?.versOpacity != null && user.versOpacity !== '' ? Number(user.versOpacity) : DEF_BAR_OPACITY);
      setDetDraft(user?.detailOpacity != null && user.detailOpacity !== '' ? Number(user.detailOpacity) : DEF_BAR_OPACITY);
      setError(null);
    }
  }, [open, user?.bgNone, user?.backgroundUrl, user?.bgOpacity, user?.barOpacity, user?.versOpacity, user?.detailOpacity]);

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
  const submitBarOpacity = (v) => applyChange(() => api.updateBarOpacity(v));
  const submitVersOpacity = (v) => applyChange(() => api.updateVersOpacity(v));
  const submitDetOpacity = (v) => applyChange(() => api.updateDetailOpacity(v));

  // 选图（类型/体积校验与 dataUrl 读取由公共层 useImagePicker 统一处理）
  const bgPicker = useImagePicker({
    maxMB: 2,
    onPick: (dataUrl) => submitBg(dataUrl),
    onError: (msg) => setError(msg),
  });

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
              width: 120, height: 64, borderRadius: '8px', overflow: 'hidden', flexShrink: 0,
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
              <Button size="small" variant="contained" startIcon={bgBusy ? <CircularProgress size={14} /> : <WallpaperRounded />}
                onClick={bgPicker.open} disabled={bgBusy}>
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

          {/* 栏位不透明度：首页左栏 / 中栏的白底可各自调透明（默认 100% 不透明）。
              与背景图来源无关 → 不放在三个选项卡内，任何模式下都能调 */}
          <Divider sx={{ mt: 0.5 }} />
          <Box sx={{ pr: 1 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t('profile_layout_opacity')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('profile_layout_opacity_hint')}</Typography>
            {[
              { key: 'bar', label: t('profile_bar_opacity'), value: barDraft, set: setBarDraft, submit: submitBarOpacity, testid: 'bg-opacity-bar' },
              { key: 'vers', label: t('profile_vers_opacity'), value: versDraft, set: setVersDraft, submit: submitVersOpacity, testid: 'bg-opacity-vers' },
              { key: 'detail', label: t('profile_detail_opacity'), value: detDraft, set: setDetDraft, submit: submitDetOpacity, testid: 'bg-opacity-detail' },
            ].map((row) => (
              <Stack key={row.key} direction="row" alignItems="center" spacing={1.5} sx={{ mt: row.key === 'bar' ? 1 : 0.5 }}>
                <Typography variant="body2" noWrap sx={{ fontWeight: 600, flexShrink: 0, minWidth: 72 }}>
                  {row.label}
                </Typography>
                <Slider size="small" min={0} max={100} step={5} sx={{ mx: 1 }}
                  value={Number.isFinite(row.value) ? row.value : DEF_BAR_OPACITY}
                  disabled={bgBusy}
                  data-jai={row.testid}
                  onChange={(e, v) => row.set(v)}
                  onChangeCommitted={(e, v) => row.submit(v)} />
                <Typography variant="body2" color="text.secondary" sx={{ width: 40, textAlign: 'right', flexShrink: 0 }}>
                  {Number.isFinite(row.value) ? row.value : DEF_BAR_OPACITY}%
                </Typography>
              </Stack>
            ))}
          </Box>

          <input {...bgPicker.inputProps} />
          <ErrorAlert error={error} onClose={() => setError(null)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {/* 底部只有关闭：弹窗内所有改动都是即时生效，没有「取消」语义 */}
        <Button onClick={close} disabled={bgBusy} sx={{ color: 'text.secondary' }}>{t('profile_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
