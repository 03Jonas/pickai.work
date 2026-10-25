/**
 * 等宽只读代码块 · 公共层
 *
 * 收编前散落 9 处手写「等宽 + 圆角 + 内边距 + 可滚动」的代码/日志块，各写一套样式参数
 * （圆角 8/2/16、字号 12/12.5、背景 action.hover/background.paper、有的带边框），
 * 视觉漂移且复制按钮各写一份。
 *
 * @param {node|string} [children]  内容（React 节点优先；纯文本用 text）
 * @param {string}     [text]      纯文本内容（同时作为复制内容）
 * @param {number}     [maxHeight] 最大高度（超出滚动）
 * @param {'hover'|'paper'|'error'} [tone='hover']  底色/文字色
 * @param {boolean}    [bordered]  是否加边框
 * @param {boolean}    [copyable]  是否显示右上角复制按钮
 * @param {number}     [fontSize=12]
 * @param {string|number} [radius='8px']  圆角
 * @param {number}     [pad=1.5]
 * @param {object}     [sx]        样式覆盖
 */
import React from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import useCopy from '../hooks/useCopy';
import { useT } from '../i18n';

export default function CodeBlock({
  children,
  text,
  maxHeight,
  tone = 'hover',
  bordered = false,
  copyable = false,
  fontSize = 12,
  radius = '8px',
  pad = 1.5,
  sx,
}) {
  const t = useT();
  const [copied, copy] = useCopy();
  const body = children != null ? children : (text || '');
  // 复制内容：显式 text 优先；否则 children 是纯字符串时用它
  const copyText = text != null ? text : (typeof body === 'string' ? body : '');

  const bg = tone === 'paper' || tone === 'error' ? 'background.paper' : 'action.hover';
  const color = tone === 'error' ? 'error.main' : 'text.primary';

  return (
    <Box
      component="pre"
      sx={{
        m: 0, p: pad,
        fontSize, lineHeight: 1.7, fontFamily: 'monospace',
        whiteSpace: 'pre-wrap', wordBreak: 'break-all',
        overflow: 'auto',
        bgcolor: bg, color, borderRadius: radius,
        position: 'relative',
        ...(bordered ? { border: '1px solid', borderColor: 'divider' } : {}),
        ...(maxHeight ? { maxHeight } : {}),
        ...(copyable ? { pr: 5 } : {}),
        ...sx,
      }}
    >
      {body}
      {copyable && (
        <Tooltip title={copied ? t('btn_copied') : t('btn_copy')}>
          <IconButton
            size="small"
            onClick={() => copy(copyText)}
            sx={{ position: 'absolute', top: 6, right: 6 }}
          >
            {copied
              ? <CheckCircleOutlineIcon fontSize="small" color="success" />
              : <ContentCopyIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
}
