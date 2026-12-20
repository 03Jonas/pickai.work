/**
 * pickai.work · 公共层 · 列表页容器（用户端 / 业务中台 / 终端平台共用）
 *
 * 把列表页的标准骨架串起来，页面只提供「工具行内容 + 表格 + 弹窗」：
 *   工具行（左主操作 / 右筛选+搜索+刷新） → banners → 错误条 → 分页表格容器（内部滚动） → dialogs
 *
 * `onRefresh`：传了就在搜索框**之后**渲染一个刷新图标按钮（2026-10-26 用户定：套餐 / 内容库 / 官网配置
 * 三个页面的工具行「搜索后面就是刷新，不放别的东西」）。
 *
 * 原为业务中台 CrudPage（console/src/components/CrudPage.jsx），2026-10-14 上提公共层，
 * 与终端平台 ListShell 合并（终端只用到 list/primary/filters/searchPlaceholder/right/children，
 * dialogs 与 banners 不传即为空）。
 *
 * 用法（配合 useCrudList）：
 *   const list = useCrudList({ fetcher, filterFn, searchFn });
 *   <ListPage list={list}
 *     primary={<Button>新增</Button>}
 *     filters={<FilterChips options={...} value={list.filter} onChange={list.setFilter} />}
 *     searchPlaceholder={t('users_search_ph')}
 *     dialogs={<FormDialog …/>}>
 *     <Table size="small" stickyHeader>…</Table>
 *   </ListPage>
 */
import React from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import ErrorAlert from './ErrorAlert';
import PageToolbar from './PageToolbar';
import PagedList from './PagedList';
import { useT } from '../i18n';

export default function ListPage({
  list, primary, filters, searchPlaceholder, right, onRefresh, children, dialogs, banners,
}) {
  const t = useT();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={primary}
        filters={filters}
        right={(
          <>
            {right}
            {onRefresh && (
              <Tooltip title={t('btn_refresh')}>
                <IconButton size="small" onClick={onRefresh}><RefreshIcon fontSize="small" /></IconButton>
              </Tooltip>
            )}
          </>
        )}
        search={searchPlaceholder
          ? { placeholder: searchPlaceholder, value: list.q, onChange: (e) => list.setQ(e.target.value) }
          : undefined}
      />
      {banners}
      {list.error && <ErrorAlert error={list.error} sx={{ flexShrink: 0 }} />}
      <PagedList
        page={list.page}
        rowsPerPage={list.rowsPerPage}
        count={list.total}
        loading={list.loading}
        onPageChange={list.setPage}
        onRowsPerPageChange={list.changeRowsPerPage}
      >
        {children}
      </PagedList>
      {dialogs}
    </Box>
  );
}
