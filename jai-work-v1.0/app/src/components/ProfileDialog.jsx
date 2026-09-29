/**
 * JAI-work · 个人中心弹窗（头像 + 昵称）
 * 头像默认 = 首字母；上传新头像（png/jpg/webp/gif ≤2MB）→ POST /api/me/avatar → 全局生效
 * 昵称 ≤20 字，留空恢复默认；保存时两者有改动才分别提交
 * （界面背景已拆到独立的 BackgroundDialog，顶栏头像菜单「界面背景」进入）
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Avatar, Stack, Typography,
  IconButton, Box, TextField, CircularProgress,
} from '@mui/material';
import PhotoCameraRounded from '@mui/icons-material/PhotoCameraRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from './ui';

export default function ProfileDialog({ open, user, onClose, onSaved }) {
  const t = useT();
  const fileRef = useRef(null);
  const [preview, setPreview] = useState(null);       // dataUrl（选完即预览）
  const [nickname, setNickname] = useState('');       // 昵称草稿
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // 打开时重置草稿
  useEffect(() => {
    if (open) {
      setPreview(null);
      setNickname(user?.nickname || '');
      setBusy(false);
      setError(null);
    }
  }, [open, user?.nickname]);

  const close = () => { onClose(); };

  // 选文件 → 本地读成 dataURL 预览 + 校验大小
  const pickFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = ''; // 允许重复选同一文件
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
    reader.onload = () => setPreview(String(reader.result || ''));
    reader.onerror = () => setError('图片读取失败，请重试');
    reader.readAsDataURL(f);
  };

  const dirtyAvatar = !!preview;
  const dirtyNickname = (nickname.trim() || '') !== (user?.nickname || '');
  const canSave = (dirtyAvatar || dirtyNickname) && !busy;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let u = null;
      if (dirtyNickname) u = (await api.updateNickname(nickname.trim())).user;
      if (dirtyAvatar) u = (await api.updateAvatar(preview)).user;
      if (u) onSaved(u);
      onClose();
    } catch (e2) {
      setBusy(false);
      setError(e2.message);
    }
  };

  const initial = (nickname.trim() || user?.nickname || user?.username || '友').slice(0, 1);
  const currentAvatar = preview || user?.avatarUrl || null;

  return (
    <Dialog open={open} onClose={busy ? undefined : close} maxWidth="xs" fullWidth>
      <DialogTitle>{t('profile_title')}</DialogTitle>
      <DialogContent>
        <Stack alignItems="center" spacing={1.5} sx={{ py: 2 }}>
          <Box sx={{ position: 'relative' }}>
            <Avatar
              src={currentAvatar || undefined}
              sx={{ width: 96, height: 96, fontSize: 34, bgcolor: 'primary.main', boxShadow: '0 4px 14px rgba(31,41,55,0.15)' }}
            >
              {!currentAvatar && initial}
            </Avatar>
            <IconButton
              size="small"
              onClick={() => fileRef.current?.click()}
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
            label={t('profile_nickname')}
            placeholder={t('profile_nickname_ph')}
            value={nickname}
            disabled={busy}
            inputProps={{ maxLength: 20 }}
            onChange={(e) => setNickname(e.target.value)}
            sx={{ mt: 1 }}
          />
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pickFile} />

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
