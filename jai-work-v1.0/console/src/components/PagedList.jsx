/**
 * JAI-work 业务中台 · 分页列表容器（共享）
 * 结构：Paper(flex 列) + TableContainer(内部滚动, stickyHeader) + TablePagination(中文)
 * 用法：children 传 <Table stickyHeader size="small">…</Table>；页面自己切片 pagedRows。
 * 配合 App.jsx 的 flex 布局（flex:1, minHeight:0）实现「滚动只在列表区域，整页不滚」。
 */
import React from 'react';
import { Paper, TableContainer, TablePagination, Box, CircularProgress } from '@mui/material';

export default function PagedList({ page, rowsPerPage, count, onPageChange, onRowsPerPageChange, loading, children }) {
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
        rowsPerPageOptions={[10, 20, 50]}
        labelRowsPerPage="每页"
        labelDisplayedRows={({ from, to, count: c }) => `第 ${from}-${to} 条，共 ${c} 条`}
        sx={{
          borderTop: '1px solid', borderColor: 'divider', flexShrink: 0,
          bgcolor: (t) => (t.palette.mode === 'dark' ? '#26231E' : '#FBFAF7'),
        }}
      />
      {loading && (
        <Box sx={{
          position: 'absolute', inset: 0, zIndex: 2,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.72)'),
        }}>
          <CircularProgress size={26} />
        </Box>
      )}
    </Paper>
  );
}
