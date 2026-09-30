/**
 * JAI-work · 用户端公共 UI 组件（第一批收编）
 * ErrorAlert   —— 页面级错误条（原来 8 处复制 Alert severity="error"）
 * PageLoading  —— 页面级加载态（原来各页复制 justify-center + CircularProgress）
 * BackNextBar  —— 底部「上一步 / 下一步」操作条，固化配色规范：
 *                 灰底 = 次要动作（返回），青绿 = 主要动作（下一步/开始）
 */
import { Alert, Box, Button, CircularProgress, useTheme } from '@mui/material';

/** 项目「一句话描述」最长字数（与后端 server/index.cjs 的 PROJECT_DESC_MAX 保持一致） */
export const PROJECT_DESC_MAX = 100;

/** 多行截断省略号：超出 maxLines 行显示 …（配合 Typography 使用，展开传给 sx） */
export const ellipsisSx = (maxLines = 2) => ({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: maxLines,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  wordBreak: 'break-word',
});

/** 页面级错误条。error 为空时渲染 null；onClose 可选（带关闭按钮） */
export function ErrorAlert({ error, onClose }) {
  if (!error) return null;
  // 兜底：调用方若误传 Error 对象（规范是传 e.message），React 渲染对象会抛
  // "Objects are not valid as a React child" 并触发整树 ErrorBoundary 兜底页。此处统一取 message。
  const text = typeof error === 'string' ? error : (error?.message || String(error));
  return <Alert severity="error" sx={{ mb: 2 }} onClose={onClose}>{text}</Alert>;
}

/** 页面级加载态：水平垂直居中的转圈 */
export function PageLoading() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
      <CircularProgress />
    </Box>
  );
}

/**
 * 底部操作条。
 * @param {func}   onBack       返回回调（不传则不渲染返回按钮）
 * @param {string} backLabel    返回文案
 * @param {func}   onNext       前进回调（不传则不渲染主按钮）
 * @param {string} nextLabel    主按钮文案
 * @param {bool}   nextDisabled 主按钮禁用
 * @param {bool}   busy         提交中（两侧按钮都禁用）
 * @param {node}   nextStartIcon 主按钮左侧图标（可选）
 * @param {string} nextSize     主按钮尺寸（默认 'medium'）
 */
export function BackNextBar({
  onBack, backLabel, onNext, nextLabel, busyLabel,
  nextDisabled = false, busy = false, nextStartIcon, nextSize,
}) {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  return (
    <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
      {onBack && (
        <Button
          variant="contained"
          color="inherit"
          disableElevation
          disabled={busy}
          sx={{
            bgcolor: dark ? '#2A3038' : '#EEF1F5',
            color: dark ? '#B7BEC9' : '#4B5563',
            '&:hover': { bgcolor: dark ? '#343B45' : '#E2E7EE' },
          }}
          onClick={onBack}
        >
          {backLabel}
        </Button>
      )}
      {onNext && (
        <Button
          variant="contained"
          size={nextSize}
          // busy 时把图标换成转圈 +（可选）换成进行中文案 —— AI 响应较慢时避免用户以为卡住
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : nextStartIcon}
          disabled={busy || nextDisabled}
          onClick={onNext}
        >
          {busy && busyLabel ? busyLabel : nextLabel}
        </Button>
      )}
    </Box>
  );
}
