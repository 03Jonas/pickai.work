/**
 * 终端平台 · 列表页骨架（等价 v1.0 中台的 CrudPage + PagedList 合并版）
 *
 * 为什么自实现而不跨目录引用 console 的组件：那些组件 import 了 console 自己的 i18n 实例
 * （`../i18n`），跨端引用会把 console 的字典与注册顺序一并带进来，导致本端文案被覆盖。
 * 这里只复用 shared/ 里**零端内耦合**的公共件（PageToolbar / ErrorAlert）。
 *
 * 分页规范与 v1.0 一致：默认 50 条，可选 20 / 50 / 100 / 200。
 */
import React from 'react';
import { Box, Paper, TableContainer, TablePagination, CircularProgress } from '@mui/material';
import PageToolbar from '@shared/components/PageToolbar';
import ErrorAlert from '@shared/components/ErrorAlert';
import { useT } from '../i18n';

export default function ListShell({
  list, primary, filters, searchPlaceholder, right, children,
}) {
  const t = useT();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={primary}
        filters={filters}
        right={right}
        search={searchPlaceholder
          ? { placeholder: searchPlaceholder, value: list.q, onChange: (e) => list.setQ(e.target.value) }
          : undefined}
      />
      {list.error && <ErrorAlert error={list.error} sx={{ flexShrink: 0, mb: 1 }} />}
      <Paper variant="outlined" sx={{
        position: 'relative', overflow: 'hidden',
        flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
      }}>
        <TableContainer sx={{ flex: 1, minHeight: 0 }}>
          {children}
        </TableContainer>
        <TablePagination
          component="div"
          sx={{
            flexShrink: 0, borderTop: '1px solid', borderColor: 'divider',
            bgcolor: (th) => (th.palette.mode === 'dark' ? '#26231E' : '#FBFAF7'),
          }}
          count={list.total}
          page={list.page}
          onPageChange={(e, p) => list.setPage(p)}
          rowsPerPage={list.rowsPerPage}
          onRowsPerPageChange={(e) => list.changeRowsPerPage(parseInt(e.target.value, 10))}
          rowsPerPageOptions={[20, 50, 100, 200]}
          labelRowsPerPage={t('rows_per_page') || ''}
          labelDisplayedRows={({ from, to, count }) => `${from}-${to} / ${count}`}
        />
        {/* 加载遮罩：与中台 PagedList 同款（列表区域盖一层，避免旧数据闪动） */}
        {list.loading && (
          <Box sx={{
            position: 'absolute', inset: 0, zIndex: 2,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.72)'),
          }}>
            <CircularProgress size={26} />
          </Box>
        )}
      </Paper>
    </Box>
  );
}
