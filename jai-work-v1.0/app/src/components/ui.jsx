/**
 * JAI-work · 用户端公共 UI 组件
 * ErrorAlert   —— 页面级错误条（**2026-10-03 上提到公共层**，此处仅转出，见 shared/components/ErrorAlert）
 * PageLoading  —— 页面级加载态（原来各页复制 justify-center + CircularProgress）
 * BackNextBar  —— 底部「上一步 / 下一步」操作条，固化配色规范：
 *                 灰底 = 次要动作（返回），青绿 = 主要动作（下一步/开始）
 */
import { Box, Button, CircularProgress, Paper, Stack, Typography, useTheme } from '@mui/material';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import CloudOffRounded from '@mui/icons-material/CloudOffRounded';

// 错误条已收编到公共层（中台同样需要）；此处转出，用户端既有 `from './ui'` 的引用无需改动
export { default as ErrorAlert } from '@shared/components/ErrorAlert';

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

/** 页面级加载态：水平垂直居中的转圈 */
export function PageLoading() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
      <CircularProgress />
    </Box>
  );
}

/**
 * 模型连接中断卡（步骤 3 / 步骤 4 的就地错误处理）
 *
 * 使用约定（重要）：**渲染本卡时，调用方不得同时渲染任何兜底内容**
 * （规则版摘要 / 骨架需求书）。理由：兜底内容看起来「正常」，用户会把规则拼装
 * 误当成「AI 理解了我的需求」，一路确认下去，整个循环在用户视角下就是错的。
 *
 * 本卡只做两件事：① 明确告知「这一页需要 AI 现场生成，但连接断了」；
 * ② 提供由用户主动触发的重连入口（不做自动重试，避免用户不知道内容何时会变）。
 *
 * @param {string} title      标题（如「AI 连接已中断」）
 * @param {string} desc       说明正文
 * @param {string} detail     技术细节（可选，小字展示，便于排查）
 * @param {string} retryLabel 重连按钮文案
 * @param {string} busyLabel  重连进行中的按钮文案
 * @param {string} backLabel  返回上一步文案（不传则不渲染）
 * @param {bool}   busy       重连请求进行中
 * @param {func}   onRetry    重连回调
 * @param {func}   onBack     返回上一步回调
 */
export function LlmOfflineCard({
  title, desc, detail, retryLabel, busyLabel, backLabel,
  busy = false, onRetry, onBack,
}) {
  return (
    <Box sx={{ maxWidth: 720, mx: 'auto', py: 4 }}>
      <Paper
        elevation={0}
        sx={(t) => ({
          p: { xs: 2.5, md: 3.5 },
          textAlign: 'center',
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: t.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
          borderRadius: '16px',
        })}
      >
        <CloudOffRounded sx={{ fontSize: 56, color: 'warning.main', mb: 1.5 }} />
        <Typography variant="h6" sx={{ mb: 1 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 460, mx: 'auto', lineHeight: 1.9 }}>
          {desc}
        </Typography>
        {detail && (
          <Box
            component="code"
            sx={{
              display: 'block', mt: 1.5, px: 1.5, py: 0.75, borderRadius: '8px',
              bgcolor: 'action.hover', color: 'text.secondary',
              fontSize: 12, wordBreak: 'break-all', textAlign: 'left',
            }}
          >
            {detail}
          </Box>
        )}
        <Stack direction="row" spacing={2} justifyContent="center" sx={{ mt: 3 }}>
          {onRetry && (
            <Button
              variant="contained"
              startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <RefreshRounded />}
              disabled={busy}
              onClick={onRetry}
            >
              {busy && busyLabel ? busyLabel : retryLabel}
            </Button>
          )}
          {onBack && (
            <Button variant="contained" disabled={busy} onClick={onBack}>{backLabel}</Button>
          )}
        </Stack>
      </Paper>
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
