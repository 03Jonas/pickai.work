/**
 * pickai.work · 公共层 · 表单弹窗骨架（用户端 / 业务中台 / 终端平台共用）
 *
 * 标题 + 顶部错误条 + 内容(children) + 底部「取消 / 提交（busy 转圈）」
 * 成功类动态提示（如重置密码的 ✓ 提示）由 children 自带 Alert，error 传空即可。
 *
 * ⚠️ MUI v5 对「DialogTitle 紧邻 DialogContent」这组结构会把内容区 paddingTop 归零
 *    （DialogContent 源码里 `.MuiDialogTitle-root + &` 规则）—— 所以 children 的**第一个
 *    元素必须自带 mt: 1**，否则输入框的浮动标签上沿会越出滚动容器被裁掉，表现为标签「缺一半」。
 *
 * 默认 maxWidth='xs'（沿用业务中台口径）；终端平台经 FormShell 薄壳转发并覆写为 'sm'。
 * i18n 走公共层 useT，不绑任何一端的字典。
 */
import React from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button,
} from '@mui/material';
import ErrorAlert from './ErrorAlert';
import BusyButton from './BusyButton';
import { useT } from '../i18n';

export default function FormDialog({
  open, onClose, title, children,
  busy = false, error = '', submitLabel, onSubmit,
  maxWidth = 'xs',
}) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} maxWidth={maxWidth} fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{title}</DialogTitle>
      <DialogContent>
        {!!error && <ErrorAlert error={error} sx={{ mt: 1 }} />}
        {children}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>{t('btn_cancel')}</Button>
        <BusyButton variant="contained" onClick={onSubmit} busy={busy}>
          {submitLabel || t('btn_confirm')}
        </BusyButton>
      </DialogActions>
    </Dialog>
  );
}
