import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, IconButton, Button, Alert, Drawer, Stack, Divider, Tooltip, CircularProgress,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReplayIcon from '@mui/icons-material/Replay';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import { api } from '../api';
import PagedList from '../components/PagedList';

const STATUS_META = {
  BUILDING: { label: '开发中', color: 'primary' },
  TESTING: { label: '测试中', color: 'info' },
  PACKAGING: { label: '打包中', color: 'warning' },
  READY_FOR_REVIEW: { label: '待验收', color: 'success' },
  DELIVERED: { label: '已交付', color: 'success' },
  FAILED: { label: '失败', color: 'error' },
  STOPPED: { label: '已停止', color: 'default' },
  DRAFTING: { label: '需求中', color: 'default' },
  PRD_READY: { label: '已出方案', color: 'default' },
};
const statusMeta = (s) => STATUS_META[s] || { label: s || '未知', color: 'default' };

// 状态筛选（纯前端过滤，任务量级小不走接口参数）；
// 「进行中」= 开发中/测试中/打包中 三态归并（均为构建管线运行态，单独筛意义不大）
const RUNNING_STATUSES = ['BUILDING', 'TESTING', 'PACKAGING'];
const STATUS_FILTERS = [
  { key: 'ALL', label: '全部' },
  { key: 'RUNNING', label: '进行中' },
  { key: 'READY_FOR_REVIEW', label: '待验收' },
  { key: 'DELIVERED', label: '已交付' },
  { key: 'STOPPED', label: '已停止' },
  { key: 'FAILED', label: '失败' },
];

export default function TasksPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);   // 详情抽屉任务
  const [detailData, setDetailData] = useState(null);
  const [monitor, setMonitor] = useState(null); // B5 执行器监控
  const [failedOpen, setFailedOpen] = useState(false);
  const [filter, setFilter] = useState('ALL');  // 状态筛选

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.listTasks();
      setRows(d.tasks || []);
      // B5：并行拉监控
      api.monitor().then((m) => setMonitor(m.monitor)).catch(() => {});
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 状态筛选（前端过滤；RUNNING 为三运行态归并）
  const shown = filter === 'ALL' ? rows
    : filter === 'RUNNING' ? rows.filter((t) => RUNNING_STATUSES.includes(t.status))
    : rows.filter((t) => t.status === filter);

  // 分页（先筛后分；数据收缩时防越界空页）
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const maxPage = Math.max(0, Math.ceil(shown.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = shown.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  const openDetail = async (taskId) => {
    setDetail(taskId);
    setDetailData(null);
    try {
      const d = await api.taskDetail(taskId);
      setDetailData(d.task || null);
    } catch (err) {
      setDetailData({ error: err.message });
    }
  };

  const retry = async (taskId) => {
    try {
      await api.retryTask(taskId);
      alert('已重新发起，请刷新查看新任务');
      load();
    } catch (err) {
      alert(`重试失败：${err.message}`);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, flexShrink: 0 }}>
        {/* 状态筛选：全部 / 进行中 / 待验收 / 已交付 / 已停止 / 失败（样式对齐敏感词库筛选） */}
        <Stack direction="row" spacing={0.5}>
          {STATUS_FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <Chip
                key={f.key}
                label={f.label}
                clickable
                onClick={() => { setFilter(f.key); setPagerPage(0); }}
                color={active ? 'primary' : 'default'}
                variant={active ? 'filled' : 'outlined'}
              />
            );
          })}
        </Stack>
        <IconButton onClick={load} disabled={loading}><RefreshIcon /></IconButton>
      </Stack>

      {/* B5 监控横幅：运行中任务 + 失败告警 */}
      {monitor && (monitor.runningTasks.length > 0 || monitor.failedRecent.length > 0) && (
        <Paper variant="outlined" sx={(t) => ({
          mb: 2, p: 1.5, flexShrink: 0,
          bgcolor: monitor.failedRecent.length > 0
            ? (t.palette.mode === 'dark' ? 'rgba(220,38,38,0.14)' : '#FEE2E2')
            : (t.palette.mode === 'dark' ? 'rgba(37,99,235,0.12)' : '#F5F9FF'),
        })}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ flexWrap: 'wrap', gap: 1 }}>
            {monitor.runningTasks.length > 0 && (
              <Chip icon={<SyncOutlinedIcon />} color="primary" variant="outlined"
                label={`运行中 ${monitor.runningTasks.length} 个：${monitor.runningTasks.map((t) => t.projectName).join('、')}`} />
            )}
            {monitor.failedRecent.length > 0 && (
              <Chip
                icon={<ReportProblemOutlinedIcon />}
                label={`${monitor.failedRecent.length} 个任务最近失败`}
                onClick={() => setFailedOpen(true)}
                clickable
                sx={(t) => ({
                  bgcolor: 'background.paper',
                  border: '1px solid',
                  borderColor: t.palette.mode === 'dark' ? 'rgba(248,113,113,0.45)' : '#FECACA',
                  boxShadow: '0 1px 2px rgba(220, 38, 38, 0.08)',
                  '&:hover': { bgcolor: t.palette.mode === 'dark' ? 'rgba(248,113,113,0.12)' : '#FFF7F7' },
                  '& .MuiChip-icon': { color: 'error.main' },
                  '& .MuiChip-label': { color: 'error.main', fontWeight: 600 },
                })}
              />
            )}
            <Box sx={{ flex: 1 }} />
            {monitor.failedRecent.length > 0 && (
              <Typography variant="body2" color="error" sx={{ cursor: 'pointer' }} onClick={() => setFailedOpen(true)}>
                点击查看失败详情 →
              </Typography>
            )}
          </Stack>
        </Paper>
      )}
      {error && <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }}>{error}</Alert>}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={shown.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>操作</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>状态</TableCell>
              <TableCell>项目名</TableCell>
              <TableCell>用户</TableCell>
              <TableCell>类型</TableCell>
              <TableCell>页面</TableCell>
              <TableCell>开始时间</TableCell>
              <TableCell>结束时间</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.length === 0 && !loading && (
              <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                {rows.length === 0
                  ? '暂无任务——用户端开始做第一个应用后，会实时出现在这里'
                  : '该状态下暂无任务'}
              </TableCell></TableRow>
            )}
            {pagedRows.map((t, idx) => {
              const sm = statusMeta(t.status);
              const seq = safePage * rowsPerPage + idx + 1;
              return (
                <TableRow key={t.taskId} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title="详情"><IconButton size="small" onClick={() => openDetail(t.taskId)}><VisibilityOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                    {(t.status === 'FAILED' || t.status === 'STOPPED') && (
                      <Tooltip title="重新构建"><IconButton size="small" color="primary" onClick={() => retry(t.taskId)}><ReplayIcon fontSize="small" /></IconButton></Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{seq}</TableCell>
                  <TableCell><Chip size="small" label={sm.label} color={sm.color} variant="outlined" /></TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{t.projectName}</TableCell>
                  <TableCell>{t.nickname}{t.username ? `（${t.username}）` : ''}</TableCell>
                  <TableCell>{t.projectType || '-'}</TableCell>
                  <TableCell>{t.c3Pages ? `${t.c3Pages} 页` : '-'}</TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {t.createdAt ? new Date(t.createdAt).toLocaleString('zh-CN') : '-'}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {t.finishedAt ? new Date(t.finishedAt).toLocaleString('zh-CN') : '—'}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </PagedList>

      {/* 详情抽屉 */}
      <Drawer anchor="right" open={!!detail} onClose={() => setDetail(null)} PaperProps={{ sx: { width: 520 } }}>
        <Box sx={{ p: 3 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>任务详情</Typography>
          {!detailData && <CircularProgress size={22} sx={{ my: 3 }} />}
          {detailData?.error && <Alert severity="error">{detailData.error}</Alert>}
          {detailData && !detailData.error && (
            <Stack spacing={1.5} divider={<Divider />}>
              <DetailRow k="任务 ID" v={detailData.taskId} mono />
              <DetailRow k="项目" v={`${detailData.projectName}（${detailData.projectType || '未知类型'}）`} />
              <DetailRow k="用户" v={`${detailData.nickname || '-'}${detailData.username ? `（${detailData.username}）` : ''}`} />
              <DetailRow k="状态" v={<Chip size="small" label={statusMeta(detailData.status).label} color={statusMeta(detailData.status).color} variant="outlined" />} />
              <DetailRow k="页面" v={detailData.prdSummary ? `${detailData.prdSummary.pages} 页 / ${detailData.prdSummary.features} 个功能` : '-'} />
              <DetailRow k="创建时间" v={detailData.createdAt ? new Date(detailData.createdAt).toLocaleString('zh-CN') : '-'} />
              <DetailRow k="结束时间" v={detailData.finishedAt ? new Date(detailData.finishedAt).toLocaleString('zh-CN') : '（未结束）'} />
              {detailData.previewUrl && (
                <DetailRow k="预览" v={<Button size="small" href={detailData.previewUrl} target="_blank" variant="outlined">打开预览</Button>} />
              )}
              <DetailRow k="交付包" v={detailData.packagePath ? <span style={{ wordBreak: 'break-all', fontSize: 12 }}>{detailData.packagePath}</span> : '（未生成）'} mono />
              {detailData.error && <DetailRow k="失败原因" v={detailData.error} />}
              <Typography variant="subtitle2" sx={{ pt: 1 }}>最近日志</Typography>
              <Box sx={(t) => ({
                bgcolor: t.palette.mode === 'dark' ? '#26231E' : '#F6F7FA',
                borderRadius: 1, p: 1.5, maxHeight: 180, overflow: 'auto', fontSize: 12, fontFamily: 'monospace',
              })}>
                {(detailData.logs || []).map((l, i) => <Box key={i}>{l}</Box>)}
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button onClick={() => setDetail(null)}>关闭</Button>
              </Box>
            </Stack>
          )}
        </Box>
      </Drawer>

      {/* B5 失败告警弹窗 */}
      <Drawer anchor="right" open={failedOpen} onClose={() => setFailedOpen(false)} PaperProps={{ sx: { width: 460 } }}>
        <Box sx={{ p: 2.5 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>失败任务告警</Typography>
          {monitor?.failedRecent.map((f) => (
            <Paper key={f.taskId} variant="outlined" sx={(t) => ({
              p: 1.5, mb: 1.5,
              bgcolor: t.palette.mode === 'dark' ? 'rgba(220,38,38,0.14)' : '#FEE2E2',
            })}>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{f.projectName}</Typography>
                <Button size="small" color="primary" onClick={() => { setFailedOpen(false); retry(f.taskId); }}>
                  重试
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {f.nickname || '未登录'}{f.finishedAt ? ` · ${new Date(f.finishedAt).toLocaleString('zh-CN')}` : ''}
              </Typography>
              <Box sx={{ mt: 0.5, fontSize: 12, color: 'error.main', bgcolor: 'background.paper', borderRadius: 1, p: 1, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                {f.error}
              </Box>
            </Paper>
          ))}
          {monitor?.failedRecent.length === 0 && (
            <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>没有失败任务 🎉</Typography>
          )}
        </Box>
      </Drawer>
    </Box>
  );
}

function DetailRow({ k, v, mono }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
      <Typography variant="body2" color="text.secondary" sx={{ width: 76, flexShrink: 0 }}>{k}</Typography>
      <Box sx={{ flexGrow: 1, fontSize: mono ? 12 : 14, fontFamily: mono ? 'monospace' : 'inherit' }}>{v}</Box>
    </Box>
  );
}
