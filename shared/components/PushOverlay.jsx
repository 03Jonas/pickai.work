/**
 * 登录上推覆盖层 · 公共层
 *
 * 动画期间用登录页覆盖主界面，随 pushPhase=run 被推出视口顶部后卸载。
 * 两端实现完全相同（fixed inset:0 + zIndex 1300 + translateY），故收进公共层。
 *
 * 用法（配合 usePushTransition）：
 *   <PushOverlay phase={pushPhase}><LoginPage ... /></PushOverlay>
 */
import React from 'react';
import { Box } from '@mui/material';
import { pushOverlayTransform } from '@shared/hooks/usePushTransition';

export default function PushOverlay({ phase, children }) {
  if (phase === 'idle') return null;
  return (
    <Box sx={{
      position: 'fixed', inset: 0, zIndex: 1300, overflow: 'hidden',
      ...pushOverlayTransform(phase),
    }}>
      {children}
    </Box>
  );
}
