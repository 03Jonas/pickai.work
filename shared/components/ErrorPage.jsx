/**
 * 通用错误页 · 公共层
 * 目的：任何"打不开"的情况都不给空白页 —— 一律给出 状态码 + 错误码 + 可行动作。
 * 复用场景：渲染异常（500 ERR-RENDER）/ 未知页面（404 ERR-ROUTE）/ 启动失败（ERR-BOOT）/ 会话校验超时
 *
 * i18n：t 从 @shared/i18n 的注册实例取（各端 src/i18n/index.js 启动时 registerI18n）。
 */
import React from 'react';
import { Box, Typography, Button, Stack, Paper } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import { useT } from '@shared/i18n';
import { MONO_FAMILY } from '@shared/theme';

export default function ErrorPage({
  status = '500', code = 'ERR-RENDER',
  title, desc, detail,
  onRetry, onReload = true, onHome, homeLabel,
  fullHeight = false,
}) {
  const t = useT();
  return (
    <Box sx={{
      flex: 1, minHeight: fullHeight ? '100vh' : 0, display: 'flex',
      alignItems: 'center', justifyContent: 'center', p: { xs: 2, md: 4 },
    }}>
      {/* data-jai-errorpage：供 QA 冒烟脚本识别"这一页渲染成了错误页" */}
      <Paper data-jai-errorpage={code} variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, maxWidth: 600, width: '100%', borderRadius: 3 }}>
        <Stack direction="row" spacing={2.5} alignItems="flex-start">
          <Typography sx={{
            fontSize: 52, fontWeight: 900, lineHeight: 1, color: 'text.disabled',
            fontVariantNumeric: 'tabular-nums', letterSpacing: -2,
          }}>
            {status}
          </Typography>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
              {title || t('err_render_title')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {desc || t('err_render_desc')}
            </Typography>
            <Typography component="span" variant="caption" sx={{
              fontFamily: MONO_FAMILY, color: 'text.secondary', bgcolor: 'action.hover',
              px: 0.75, py: 0.3, borderRadius: 1,
            }}>
              {t('err_code')}: {code}
            </Typography>
          </Box>
        </Stack>

        {detail && (
          <Box sx={{
            mt: 2.5, p: 1.5, borderRadius: 2, bgcolor: 'action.hover', maxHeight: 168,
            overflow: 'auto', fontSize: 12, fontFamily: MONO_FAMILY,
            whiteSpace: 'pre-wrap', wordBreak: 'break-all',
          }}>
            {detail}
          </Box>
        )}

        <Stack direction="row" spacing={1.5} sx={{ mt: 3, flexWrap: 'wrap', gap: 1 }}>
          {onRetry && (
            <Button variant="contained" onClick={onRetry}>{t('err_btn_retry')}</Button>
          )}
          {/* 全站按钮实心化（2026-10-09）：原「有重试时用线框」的次要态取消，统一实心 */}
          {onReload && (
            <Button variant="contained" startIcon={<RefreshIcon />}
              onClick={() => window.location.reload()}>
              {t('err_btn_reload')}
            </Button>
          )}
          {onHome && (
            <Button variant="text" startIcon={<HomeOutlinedIcon />} onClick={onHome}>
              {homeLabel || t('err_btn_home')}
            </Button>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}
