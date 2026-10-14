/**
 * 「发送验证码」按钮 · 公共层
 *
 * 为什么抽出来：原本 4 处逐字重复 ——
 *   用户端 `pages/LoginPage`（注册）、`components/AuthDialog`（游客注册弹窗）、
 *   中台 `components/ChangeEmailDialog`（改邮箱）、`components/UnlockDialog`（解锁）。
 *   四处的按钮结构、禁用条件、转圈尺寸完全一致，只是文案 key 与外观略有差别。
 *
 * 文案为什么用 props 传而不是组件内取 t()：
 *   两端既有 i18n key 不同（用户端 `send_code` / `resend_in`，中台 `send_code_btn` / `resend_in_s`），
 *   组件内硬取任一端的 key 都会让另一端显示原始 key 名。故由调用方传入，避免为抽组件而改 i18n。
 *
 * @param {bool}     sending      发送中（显示转圈并禁用）
 * @param {number}   cooldown     剩余秒数（>0 时禁用并显示倒计时文案）
 * @param {func}     onSend       点击回调
 * @param {string}   labelSend    未发送时的文案（如 t('send_code')）
 * @param {func}     labelResend  (s) => 倒计时文案（如 (s) => t('resend_in', { s })）
 * @param {string}   size         MUI Button 尺寸（可选）
 * @param {string}   variant      MUI Button variant（可选，用户端为文字按钮、中台为 outlined）
 */
import React from 'react';
import { Button, CircularProgress } from '@mui/material';

export default function SendCodeButton({
  sending = false,
  cooldown = 0,
  onSend,
  labelSend,
  labelResend,
  size,
  variant,
  sx,
  ...rest
}) {
  const left = Math.max(0, Number(cooldown) || 0);
  return (
    <Button
      size={size}
      variant={variant}
      onClick={onSend}
      disabled={sending || left > 0}
      sx={{ whiteSpace: 'nowrap', flexShrink: 0, ...sx }}
      {...rest}
    >
      {sending ? <CircularProgress size={16} /> : (left > 0 ? labelResend(left) : labelSend)}
    </Button>
  );
}
