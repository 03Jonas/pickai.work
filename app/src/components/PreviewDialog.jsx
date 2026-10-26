/**
 * pickai.work · 产物在线运行弹窗（2026-10-27）
 *
 * 为什么用**弹窗 + iframe**而不是在右栏里内嵌：
 *   ① 生成的是桌面站点（min-width 常见 1200+），右栏只有 600-800px，内嵌必然挤成手机视图；
 *   ② 弹窗可以给到近满屏，且「新窗口打开」能随时脱离平台看真实效果。
 *
 * 安全（两道，缺一不可）：
 *   ① **跨源**：iframe 的 src 指向**独立端口的预览服务**（server/preview.cjs），
 *      端口不同即 origin 不同 → 生成代码读不到主站的 localStorage / token；
 *   ② **sandbox**：allow-scripts 让它能跑 JS，但配合跨源后 allow-same-origin 也只是给它
 *      自己的源，够不到父页面；不给 allow-top-navigation，避免它把主站页面导航走。
 *
 * 工具条：刷新 / 新窗口打开 / 打包下载 —— 「满意再打包」的落点就在最后这个按钮。
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Box, Stack, Typography,
  IconButton, Button, Tooltip, CircularProgress, Alert,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PlayCircleOutlineRoundedIcon from '@mui/icons-material/PlayCircleOutlineRounded';
import { useT } from '../i18n';

export default function PreviewDialog({
  open, url, loading, error, title, subtitle, onClose, onRetry, onDownload, downloading,
}) {
  const t = useT();
  // 刷新 = 换 key 强制 iframe 重挂载（比 contentWindow.location.reload 可靠：跨源时读不了 location）
  const [nonce, setNonce] = useState(0);
  useEffect(() => { if (open) setNonce(0); }, [open, url]);

  const openExternally = () => { if (url) window.open(url, '_blank', 'noopener,noreferrer'); };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xl" fullWidth
      PaperProps={{ sx: { height: 'calc(100vh - 64px)', borderRadius: '16px' } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1.25, pr: 1 }}>
        <Tooltip title={t('proj_preview_t')}>
          <PlayCircleOutlineRoundedIcon sx={{ color: 'primary.main', fontSize: 20 }} />
        </Tooltip>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.3 }} noWrap>
            {title || t('proj_preview_t')}
          </Typography>
          {subtitle && (
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        <Tooltip title={t('proj_preview_refresh')}>
          <span>
            <IconButton size="small" disabled={!url || loading} onClick={() => setNonce((n) => n + 1)}>
              <RefreshRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={t('proj_preview_open')}>
          <span>
            <IconButton size="small" disabled={!url} onClick={openExternally}>
              <OpenInNewRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Button
          size="small" variant="contained" sx={{ ml: 0.5 }}
          startIcon={downloading ? <CircularProgress size={14} color="inherit" /> : <DownloadRoundedIcon />}
          disabled={downloading} onClick={onDownload}
        >
          {t('proj_package_download')}
        </Button>
        <IconButton size="small" onClick={onClose} sx={{ ml: 0.5 }}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 0, bgcolor: 'background.default', position: 'relative' }}>
        {loading && (
          <Stack alignItems="center" justifyContent="center" spacing={1.5} sx={{ height: '100%' }}>
            <CircularProgress size={26} />
            <Typography variant="body2" color="text.secondary">{t('proj_preview_preparing')}</Typography>
          </Stack>
        )}
        {!loading && error && (
          <Box sx={{ p: 3 }}>
            <Alert severity="error" action={
              <Button size="small" color="inherit" onClick={onRetry}>{t('proj_preview_retry')}</Button>
            }>
              {error}
            </Alert>
          </Box>
        )}
        {!loading && !error && url && (
          <Box
            component="iframe"
            key={nonce}
            src={url}
            title={title || t('proj_preview_t')}
            // 跨源 + sandbox：可跑脚本/表单/弹窗，但拿不到父页面（top navigation 也不给）
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-same-origin"
            referrerPolicy="no-referrer"
            sx={{ width: '100%', height: '100%', border: 0, display: 'block', bgcolor: '#fff' }}
          />
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1 }}>
        <Typography variant="caption" color="text.disabled" sx={{ flex: 1, textAlign: 'left' }} noWrap>
          {t('proj_preview_hint')}
        </Typography>
        <Button size="small" onClick={onClose} sx={{ color: 'text.secondary' }}>{t('proj_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
