/**
 * 图形验证码输入行 · 公共层
 *
 * 收编前：app / console 两端登录页各写一份，JSX **逐字相同** ——
 * 连 `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` 这种容易写错的拼法都一模一样。
 *
 * 文案为什么由调用方传而不是组件内 t()：两端 i18n key 不同（用户端 `captcha_refresh` /
 * 中台同名但分属两套词表），组件内硬取任一端都会让另一端显示原始 key 名。
 *
 * @param {string}   value         输入值
 * @param {func}     onChange      (e) => void
 * @param {string}   svg           验证码 SVG 源码（来自 GET /api/auth/captcha）
 * @param {func}     onRefresh     点击图片刷新
 * @param {string}   label         输入框 label（如 t('captcha')）
 * @param {string}   placeholder   输入框 placeholder
 * @param {string}   refreshTitle  刷新 Tooltip 文案
 * @param {number}   [maxLength=4] 输入长度上限
 * @param {object}   [sx]          外层 Stack 覆盖
 */
import React from 'react';
import { Box, Stack, TextField, Tooltip } from '@mui/material';

export default function CaptchaField({
  value,
  onChange,
  svg,
  onRefresh,
  label,
  placeholder,
  refreshTitle,
  maxLength = 4,
  sx,
}) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3, ...sx }}>
      <TextField
        label={label}
        size="small"
        fullWidth
        required
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        inputProps={{ maxLength, autoCapitalize: 'characters' }}
      />
      <Tooltip title={refreshTitle || ''}>
        <Box
          onClick={onRefresh}
          sx={{
            flexShrink: 0, width: 128, height: 44, borderRadius: '8px', cursor: 'pointer',
            overflow: 'hidden', bgcolor: '#EEF1F5',
            '&:hover': { opacity: 0.85 }, transition: 'opacity 0.15s',
          }}
        >
          {svg && (
            <Box
              component="img"
              src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
              alt={label || 'captcha'}
              sx={{ width: '100%', height: '100%', display: 'block' }}
            />
          )}
        </Box>
      </Tooltip>
    </Stack>
  );
}
