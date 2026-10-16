/**
 * pickai.work · 个人中心弹窗（头像 + 用户名）
 * 头像默认 = 首字母；上传新头像（png/jpg/webp/gif ≤2MB）→ POST /api/me/avatar → 全局生效
 * 用户名 = 登录名 = 展示名（2-20 字，全局唯一；2026-10-05 起昵称字段已移除，与用户名合并）
 * （界面背景已拆到独立的 BackgroundDialog，顶栏头像菜单「界面背景」进入）
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, Typography,
  IconButton, Box, TextField, CircularProgress,
} from '@mui/material';
import PhotoCameraRounded from '@mui/icons-material/PhotoCameraRounded';
import { useImagePicker } from '@shared/hooks/useImagePicker';
import UserAvatar from '@shared/components/UserAvatar';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from './ui';

export default function ProfileDialog({ open, user, onClose, onSaved }) {
  const t = useT();
  const [preview, setPreview] = useState(null);       // dataUrl（选完即预览）
  const [uname, setUname] = useState('');             // 用户名草稿
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // 打开时重置草稿
  useEffect(() => {
    if (open) {
      setPreview(null);
      setUname(user?.username || '');
      setBusy(false);
      setError(null);
    }
  }, [open, user?.username]);

  const close = () => { onClose(); };

  // 选文件 → 本地读成 dataURL 预览（类型/体积校验与读取由公共层 useImagePicker 统一处理）
  const picker = useImagePicker({
    maxMB: 2,
    onPick: (dataUrl) => setPreview(dataUrl),
    onError: (msg) => setError(msg),
  });

  const dirtyAvatar = !!preview;
  const dirtyUsername = (uname.trim() || '') !== (user?.username || '');
  const canSave = (dirtyAvatar || dirtyUsername) && !busy;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let u = null;
      if (dirtyUsername) u = (await api.updateUsername(uname.trim())).user;
      if (dirtyAvatar) u = (await api.updateAvatar(preview)).user;
      if (u) onSaved(u);
      onClose();
    } catch (e2) {
      setBusy(false);
      setError(e2.message);
    }
  };

  const initial = (uname.trim() || user?.username || '友').slice(0, 1);
  const currentAvatar = preview || user?.avatarUrl || null;

  return (
    <Dialog open={open} onClose={busy ? undefined : close} maxWidth="xs" fullWidth>
      <DialogTitle>{t('profile_title')}</DialogTitle>
      <DialogContent>
        <Stack alignItems="center" spacing={1.5} sx={{ py: 2 }}>
          <Box sx={{ position: 'relative' }}>
            <UserAvatar
              src={currentAvatar || undefined}
              size={96} fontSize={34}
              name={currentAvatar ? '' : initial}
              sx={{ boxShadow: '0 4px 14px rgba(31,41,55,0.15)', fontWeight: 400 }}
            />
            <IconButton
              size="small"
              onClick={picker.open}
              disabled={busy}
              sx={{
                position: 'absolute', right: -4, bottom: -4,
                bgcolor: 'primary.main', color: '#fff',
                '&:hover': { bgcolor: 'primary.dark' },
                boxShadow: '0 2px 8px rgba(31,41,55,0.25)',
              }}
            >
              <PhotoCameraRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </Box>
          <Typography variant="body2" color="text.secondary">
            {t('profile_avatar_hint')}
          </Typography>
          <TextField
            size="small"
            fullWidth
            label={t('profile_username')}
            placeholder={t('profile_username_ph')}
            value={uname}
            disabled={busy}
            inputProps={{ maxLength: 20 }}
            onChange={(e) => setUname(e.target.value)}
            sx={{ mt: 1 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'flex-start' }}>
            {t('profile_username_hint')}
          </Typography>
          <input {...picker.inputProps} />

          <ErrorAlert error={error} onClose={() => setError(null)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} disabled={busy} sx={{ color: 'text.secondary' }}>{t('profile_cancel')}</Button>
        <Button variant="contained" disabled={!canSave} onClick={save}>
          {busy ? t('profile_saving') : t('profile_save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
