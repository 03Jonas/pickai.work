/**
 * pickai.work · 公共层 · 分页列表容器（用户端 / 业务中台 / 终端平台共用）
 *
 * 结构：Paper(flex 列) + TableContainer(内部滚动, stickyHeader) + TablePagination + 加载遮罩
 * 用法：children 传 <Table stickyHeader size="small">…</Table>；页面自己切片 pagedRows。
 * 配合应用外壳的 flex 布局（flex:1, minHeight:0）实现「滚动只在列表区域，整页不滚」。
 *
 * 原为业务中台内部件（console/src/components/PagedList.jsx），2026-10-14 上提公共层；
 * i18n 走公共层 useT —— 分页文案键 per_page / pager_info 各端字典都需具备。
 */
import React from 'react';
import { Paper, TableContainer, TablePagination, Box, CircularProgress } from '@mui/material';
import { useT } from '../i18n';

export default function PagedList({ page, rowsPerPage, count, onPageChange, onRowsPerPageChange, loading, children }) {
  const t = useT();
  return (
    <Paper variant="outlined" sx={{
      position: 'relative', overflow: 'hidden',
      display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0,
    }}>
      <TableContainer sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {children}
      </TableContainer>
      <TablePagination
        component="div"
        count={count}
        page={page}
        rowsPerPage={rowsPerPage}
        onPageChange={(e, p) => onPageChange(p)}
        onRowsPerPageChange={(e) => onRowsPerPageChange(parseInt(e.target.value, 10))}
        rowsPerPageOptions={[20, 50, 100, 200]}
        labelRowsPerPage={t('per_page')}
        labelDisplayedRows={({ from, to, count: c }) => t('pager_info', { from, to, n: c })}
        sx={{
          borderTop: '1px solid', borderColor: 'divider', flexShrink: 0,
          bgcolor: (th) => (th.palette.mode === 'dark' ? '#26231E' : '#FBFAF7'),
        }}
      />
      {loading && (
        <Box sx={{
          position: 'absolute', inset: 0, zIndex: 2,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.72)'),
        }}>
          <CircularProgress size={26} />
        </Box>
      )}
    </Paper>
  );
}
