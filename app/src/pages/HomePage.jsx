/**
 * pickai.work · 我的项目（工作台「我的项目」标签内容）
 * 历史项目卡片网格（蓝色文件夹，与「新工作」的黄色创建卡区分）；创建入口在「新工作」标签（向导第 1 步）。
 * 项目卡片支持删除（物理删除）：hover 出删除按钮 → 弹窗风险提示 → 确认后调 DELETE 接口。
 *
 * ⚠️ 2026-10-06 起本页**已下线**（风格1 → 风格2）：首页改为「项目管理中心」
 *    （pages/ProjectPage.jsx，三栏）。项目列表 / 搜索 / 新建 / 删除均已并入该页左栏。
 *    本文件保留仅作回滚参考，App.jsx 已不再引用。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, useTheme, IconButton, Tooltip, TextField,
  Dialog, DialogTitle, DialogContent, DialogActions, Button, CircularProgress,
  Stack, Chip,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../api';
import { useT } from '../i18n';
import EmptyState from '@shared/components/EmptyState';
import { ErrorAlert, PageLoading, ellipsisSx } from '../components/ui';

// 构建进行中的状态：不提供删除入口（须先停止，服务端同样拦截）
const BUSY_STATES = new Set(['BUILDING', 'TESTING', 'PACKAGING']);

/**
 * 项目名（首页卡片标题）：单行省略显示（MUI noWrap），鼠标悬停浮窗看完整名称。
 * 实现注意（2026-10-11）：Tooltip 的 child 直接放 Typography（**不再多包一层 Box**）——
 * 层级越少越不容易出「悬停无反应」；且无条件挂 title，不做长度/截断判定。
 */
function ProjectName({ name }) {
  return (
    <Tooltip
      title={name || ''}
      enterDelay={300}
      slotProps={{ tooltip: { sx: { maxWidth: 360, fontSize: 13, lineHeight: 1.6, wordBreak: 'break-word' } } }}
    >
      <Typography
        variant="h6"
        noWrap
        sx={{ mt: 2, maxWidth: '100%', fontWeight: 700, fontSize: 16 }}
      >
        {name}
      </Typography>
    </Tooltip>
  );
}

export default function HomePage({ onOpenProject }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [rows, setRows] = useState(null);   // null=加载中
  const [error, setError] = useState(null);
  const [delTarget, setDelTarget] = useState(null); // 待确认删除的项目行
  const [delConfirmName, setDelConfirmName] = useState(''); // 手动输入项目名（一致才能删，防误操作）
  const [deleting, setDeleting] = useState(false);

  // 项目列表加载（可重入：中台改工作流后自动重拉，类型标签实时）
  const loadRows = () => {
    api.myTasks()
      .then((d) => {
        // 同名项目聚合：迭代产生的多版本只显示**最新一条**（版本历史在项目页内看）；
        // allTaskIds 供删除时清理同名全部版本
        const groups = new Map();
        for (const t of d.tasks || []) {
          const g = groups.get(t.projectName) || { latest: null, ids: [] };
          g.ids.push(t.taskId);
          if (!g.latest || new Date(t.createdAt || 0) > new Date(g.latest.createdAt || 0)) g.latest = t;
          groups.set(t.projectName, g);
        }
        const merged = [...groups.values()]
          .map((g) => ({ ...g.latest, allTaskIds: g.ids }))
          .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        setRows(merged);
      })
      // 请求失败：按空列表处理并提示（2026-10-04 起无游客模式，此处必然是已登录用户）
      // 且必须存 message 字符串（存 Error 对象会崩渲染）
      .catch((e) => { setRows([]); setError(e?.message || String(e)); });
  };

  useEffect(() => {
    loadRows();
    // 中台改了工作流（改名/上下架等）→ 项目列表的类型标签实时刷新，无需手动刷新页面
    const onEvt = () => loadRows();
    window.addEventListener('jai:workflows', onEvt);
    // 兜底（不依赖 SSE）：页面重新可见/窗口聚焦时重拉项目列表
    const onVis = () => { if (!document.hidden) loadRows(); };
    window.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      window.removeEventListener('jai:workflows', onEvt);
      window.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 确认删除（物理删除，服务端已做归属校验与运行态拦截）
  const doDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    setError(null);
    try {
      // 同名聚合后一次删除 = 清掉该项目全部版本（串行，SQLite 写并发限制）
      for (const id of (delTarget.allTaskIds || [delTarget.taskId])) {
        const r = await api.deleteProject(id);
        if (!r.ok) throw new Error(r.error || '删除失败');
      }
      setRows((list) => list.filter((x) => x.projectName !== delTarget.projectName));
      setDelTarget(null);
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setDeleting(false);
    }
  };

  if (!rows) {
    return (
      <Box sx={{ maxWidth: 900, mx: 'auto' }}>
        <ErrorAlert error={error} />
        <PageLoading />
      </Box>
    );
  }

  // 项目状态 → i18n key / Chip 颜色（与项目页同一套 key；就绪类青色、失败红、进行中描边）
  const ST_KEY = {
    ACTIVE: 'st_active',
    DRAFTING: 'st_drafting', PRD_READY: 'st_prd_ready', BUILDING: 'st_building',
    TESTING: 'st_testing', PACKAGING: 'st_packaging', READY_FOR_REVIEW: 'st_review',
    DELIVERED: 'st_delivered', FAILED: 'st_failed', STOPPED: 'st_stopped',
  };
  const stFilled = (st) => st === 'READY_FOR_REVIEW' || st === 'DELIVERED' || st === 'FAILED';

  const cardSx = {
    cursor: 'pointer',
    position: 'relative',
    bgcolor: dark ? '#1E242E' : '#FFFFFF',
    border: '1px solid', borderColor: dark ? '#343A45' : '#E8ECF2',
    borderRadius: '14px',
    boxShadow: dark ? 'none' : '0 1px 3px rgba(31,41,55,0.05)',
    px: 2.5, py: 3.5,
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    textAlign: 'center',
    transition: 'all 0.2s ease',
    '&:hover': {
      borderColor: 'primary.main',
      transform: 'translateY(-2px)',
      boxShadow: dark ? 'none' : '0 10px 22px rgba(255,102,51,0.1)',
      '& .card-icon': { transform: 'scale(1.06)' },
      '& .card-del': { opacity: 1 },
    },
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <ErrorAlert error={error} />

      {rows.length === 0 ? (
        <EmptyState title={t('wt_projects_empty')} />
      ) : (
        <Box sx={{ mt: 3, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 3 }}>
          {/* 项目卡片：名称 + 描述（点击进入项目，可继续迭代）；蓝色文件夹 = 历史项目，与新工作的黄色区分
              hover 出右上角删除按钮（构建进行中的项目不提供，须先停止） */}
          {rows.map((p) => (
            <Box
              key={p.taskId}
              // 点项目即刷新一次列表（状态/类型名/版本都是最新的），再进项目页
              onClick={() => { loadRows(); if (onOpenProject) onOpenProject(p); }}
              sx={cardSx}
            >
              {!BUSY_STATES.has(p.status) && (
                <Tooltip title={t('proj_delete')}>
                  <IconButton
                    className="card-del"
                    size="small"
                    aria-label={t('proj_delete')}
                    onClick={(e) => { e.stopPropagation(); setDelConfirmName(''); setDelTarget(p); }}
                    sx={{
                      position: 'absolute', top: 8, right: 8, opacity: 0, transition: 'opacity 0.15s ease',
                      color: dark ? '#9CA3AF' : '#98A2B3',
                      '&:hover': { color: 'error.main', bgcolor: 'action.hover' },
                    }}
                  >
                    <DeleteOutlineRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {/* 大文件夹图标（双色拟物，同「新工作」，蓝色 = 历史项目） */}
              <Box
                className="card-icon"
                component="svg"
                viewBox="0 0 64 52"
                sx={{ width: 68, height: 56, transition: 'transform 0.2s ease' }}
              >
                {/* 后盖（深一档） */}
                <path
                  d="M4 8 C4 5.8 5.8 4 8 4 H24 L30 11 H56 C58.2 11 60 12.8 60 15 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                  fill={dark ? '#1D5C99' : '#2F7BC4'}
                />
                {/* 前盖（亮一档，圆角） */}
                <path
                  d="M4 18 C4 15.8 5.8 14 8 14 H56 C58.2 14 60 15.8 60 18 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                  fill={dark ? '#5AA7E8' : '#7CC0F0'}
                />
              </Box>
              {/* 项目名：超宽截断 + 悬停浮窗看全名（是否截断按实际渲染宽度判断，见 ProjectName） */}
              <ProjectName name={p.projectName} />
              {/* 版本号 + 状态。**一卡 = 一个版本**（同名项目会有多张卡），
                  新的版本内容是从空开始的，所以标出哪张是「最新」，避免用户点开旧版本以为内容丢了。 */}
              <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="center" sx={{ mt: 0.75 }}>
                <Chip
                  size="small"
                  label={p.version || '—'}
                  sx={{
                    height: 20, fontSize: 11, fontFamily: 'monospace', fontWeight: 700,
                    bgcolor: 'action.hover', color: 'text.secondary',
                  }}
                />
                {p.isLatest && (
                  <Chip
                    size="small"
                    label={t('proj_latest')}
                    color="primary"
                    sx={{ height: 20, fontSize: 11, fontWeight: 700 }}
                  />
                )}
                {ST_KEY[p.status] && (
                  <Chip
                    size="small"
                    label={t(ST_KEY[p.status])}
                    variant={stFilled(p.status) ? 'filled' : 'outlined'}
                    color={p.status === 'FAILED' || p.status === 'STOPPED' ? 'error' : p.status === 'READY_FOR_REVIEW' || p.status === 'DELIVERED' ? 'success' : 'default'}
                    sx={{ height: 20, fontSize: 11 }}
                  />
                )}
              </Stack>
              {/* 描述一行：超出省略 */}
              <Typography variant="body2" color="text.secondary"
                sx={{ mt: 0.5, lineHeight: 1.7, width: '100%', ...ellipsisSx(1) }}>
                {p.description || t('home_no_desc')}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {/* 删除确认弹窗：物理删除风险提示（会话/PRD/构建记录/交付文件一并删除，不可恢复） */}
      <Dialog open={!!delTarget} onClose={() => { if (!deleting) setDelTarget(null); }} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {t('proj_delete_title', { name: delTarget?.projectName || '' })}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>
            {t('proj_delete_risk')}
          </Typography>
          {/* 防误操作：手动输入项目名称，完全一致才能确认删除 */}
          <TextField
            size="small" fullWidth sx={{ mt: 2 }}
            label={t('proj_delete_input')}
            placeholder={t('proj_delete_input_ph', { name: delTarget?.projectName || '' })}
            value={delConfirmName}
            onChange={(e) => setDelConfirmName(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setDelTarget(null)} disabled={deleting}>{t('proj_cancel')}</Button>
          <Button onClick={doDelete} color="error" variant="contained" disabled={deleting || delConfirmName.trim() !== (delTarget?.projectName || '')}
            startIcon={deleting ? <CircularProgress size={16} color="inherit" /> : null}>
            {t('proj_delete_confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
