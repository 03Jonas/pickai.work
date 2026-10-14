/**
 * 邮箱输入 + 发送验证码 · 公共层
 *
 * 收编前这套组合手写了 5 处：
 *   · 用户端 `pages/LoginPage` —— 邀请码注册 / 邮箱验证码登录 / 忘记密码弹窗（3 处）
 *   · 中台   `pages/LoginPage` —— 邮箱验证码登录
 *   · 中台   `components/ChangeEmailDialog` —— 并排形态（layout="stack"）
 *
 * 文案由调用方传入，理由同 SendCodeButton：两端 i18n key 不同。
 *
 * @param {string} value            邮箱值
 * @param {func}   onValueChange    (e) => void
 * @param {bool}   [sending]        发码请求进行中
 * @param {number} [cooldown]       剩余倒计时秒数
 * @param {func}   onSend           点击发码
 * @param {string} labelEmail       邮箱 label
 * @param {string} labelSend        未发送时按钮文案
 * @param {func}   labelResend      (s) => 倒计时文案
 * @param {'adornment'|'stack'} [layout='adornment']
 *        adornment = 按钮内嵌在输入框右侧（登录/注册页）；
 *        stack     = 输入框与按钮并排（改邮箱弹窗）。
 * @param {object} [emailProps]     透传给 TextField（如 required / autoComplete / sx）
 * @param {object} [sendProps]      透传给 SendCodeButton（如 variant / sx）
 * @param {object} [sx]             外层（stack 布局时为 Stack）覆盖
 */
import React from 'react';
import { InputAdornment, Stack, TextField } from '@mui/material';
import SendCodeButton from './SendCodeButton';

export default function EmailCodeField({
  value,
  onValueChange,
  sending = false,
  cooldown = 0,
  onSend,
  labelEmail,
  labelSend,
  labelResend,
  layout = 'adornment',
  emailProps,
  sendProps,
  sx,
}) {
  const button = (
    <SendCodeButton
      size="small"
      sending={sending}
      cooldown={cooldown}
      onSend={onSend}
      labelSend={labelSend}
      labelResend={labelResend}
      {...sendProps}
    />
  );

  const field = (
    <TextField
      label={labelEmail}
      type="email"
      size="small"
      fullWidth
      sx={{ mb: 2 }}
      value={value}
      onChange={onValueChange}
      {...emailProps}
      {...(layout === 'adornment'
        ? { InputProps: { endAdornment: <InputAdornment position="end">{button}</InputAdornment> } }
        : {})}
    />
  );

  if (layout === 'stack') {
    return (
      <Stack direction="row" spacing={1} alignItems="flex-start" sx={sx}>
        {field}
        {button}
      </Stack>
    );
  }
  return field;
}
