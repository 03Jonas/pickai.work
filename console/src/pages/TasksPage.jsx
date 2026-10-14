import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Paper, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, IconButton, Button, Drawer, Stack, Divider, Tooltip, CircularProgress,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReplayIcon from '@mui/icons-material/Replay';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import { api } from '../api';
import PagedList from '../components/PagedList';
import { useT } from '../i18n';
import { statusKey, statusColor, RUNNING } from '@shared/constants/taskStatus';
import { workflowFlowColor } from '../constants';
import { fmtDateTime } from '@shared/utils/format';
import EmptyState from '@shared/components/EmptyState';

// 项目类型 → i18n key（后端存的是 site/portal/tool/doc/chat，原来是直接渲染英文 key）。
// 中台新建的自定义模式没有对应词条 → 回退原样显示。
const TYPE_I18N = {
  site: 'ttype_site',
  portal: 'ttype_portal',
  tool: 'ttype_tool',
  doc: 'ttype_doc',
  chat: 'ttype_chat',
};

// 状态筛选（纯前端过滤，任务量级小不走接口参数）；
// 「进行中」= 开发中/测试中/打包中 三态归并（均为构建管线运行态，单独筛意义不大）
const STATUS_FILTERS = [
  { key: 'ALL', label: 'tasks_filter_all' },
  { key: 'RUNNING', label: 'tasks_filter_running' },
  { key: 'READY_FOR_REVIEW', label: 'tasks_filter_review' },
  { key: 'DELIVERED', label: 'tasks_filter_delivered' },
  { key: 'STOPPED', label: 'tasks_filter_stopped' },
  { key: 'FAILED', label: 'tasks_filter_failed' },
];

export default function TasksPage({ initialFilterReq }) {
  const t = useT();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);   // 详情抽屉任务
  const [detailData, setDetailData] = useState(null);
  const [monitor, setMonitor] = useState(null); // B5 执行器监控
  const [failedOpen, setFailedOpen] = useState(false);
  const [filter, setFilter] = useState('ALL');  // 状态筛选
  const [wfNames, setWfNames] = useState({});  // 模式 key → 工作流模式名称（类型列显示用，2026-10-02）

  // 类型列显示工作流的**模式名称**（中台「改文案」同步的那个，含自定义工作流名）；
  // 接口返回结构是 modes[].mode + modes[].meta.name；拉取失败（如无工作流菜单权限）→ 回退内置三语映射
  useEffect(() => {
    api.listModes()
      .then((d) => setWfNames(Object.fromEntries((d.modes || []).map((m) => [m.mode, m.meta?.name || m.mode]))))
      .catch(() => {});
  }, []);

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
    : filter === 'RUNNING' ? rows.filter((row) => RUNNING.has(row.status))
    : rows.filter((t) => t.status === filter);

  // 分页（先筛后分；数据收缩时防越界空页）
  const [pagerPage, setPagerPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const maxPage = Math.max(0, Math.ceil(shown.length / rowsPerPage) - 1);
  const safePage = Math.min(pagerPage, maxPage);
  const pagedRows = shown.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage);

  // 响应侧栏快捷卡的筛选跳转（{key, ts}：ts 变化才应用，页内手动切筛选不被覆盖）
  React.useEffect(() => {
    if (!initialFilterReq) return;
    setFilter(initialFilterReq.key);
    setPagerPage(0);
  }, [initialFilterReq]);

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

  /** 忽略（2026-10-09）：只把任务从总览隐藏，**不改任务状态**（后端 ignored 标记） */
  const ignore = async (taskId) => {
    try {
      await api.ignoreTask(taskId);
      load();
    } catch (err) {
      alert(err.message);
    }
  };

  const retry = async (taskId) => {
    try {
      await api.retryTask(taskId);
      alert(t('tasks_retry_ok'));
      load();
    } catch (err) {
      alert(t('tasks_retry_fail', { msg: err.message }));
    }
  };

  // 停止运行中的任务（T61，2026-10-11）：活跃态任务（3101 重启后留下孤儿 BUILDING 是常见痛点，
  //   仅凭重试已不够——BUILDING 不在重试范围；后端 stopBuild 把任务设为 STOPPED 即可释放锁，
  //   用户端「删除项目」也不再被「运行态拦截」挡住）。
  const stop = async (taskId) => {
    if (!confirm(t('tasks_stop_confirm'))) return;
    try {
      const r = await api.stopTask(taskId);
      if (!r.ok) throw new Error(r.error || t('tasks_stop_fail_short'));
      load();
    } catch (err) {
      alert(t('tasks_stop_fail', { msg: err.message }));
    }
  };

  // 项目类型展示：优先取工作流模式名称（meta.name，跟随中台改文案）；
  // 模式不存在（工作流已删）→ 回退内置三语映射并追加「(删除)」标记；空值显示 -
  const typeText = (v) => {
    if (!v) return '-';
    if (wfNames[v]) return wfNames[v];
    const base = TYPE_I18N[v] ? t(TYPE_I18N[v]) : v;
    return `${base}${t('tasks_type_deleted')}`;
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
                label={t(f.label)}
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
                label={t('tasks_monitor_running', { n: monitor.runningTasks.length, names: monitor.runningTasks.map((x) => x.projectName).join('、') })} />
            )}
            {monitor.failedRecent.length > 0 && (
              <Chip
                icon={<ReportProblemOutlinedIcon />}
                label={t('tasks_monitor_failed', { n: monitor.failedRecent.length })}
                onClick={() => setFailedOpen(true)}
                clickable
                sx={(t) => ({
                  bgcolor: 'background.paper',
                  border: '1px solid',
                  borderColor: t.palette.mode === 'dark' ? 'rgba(248,113,113,0.45)' : '#FECACA',
                  '&:hover': { bgcolor: t.palette.mode === 'dark' ? 'rgba(248,113,113,0.12)' : '#FFF7F7' },
                  '& .MuiChip-icon': { color: 'error.main' },
                  '& .MuiChip-label': { color: 'error.main', fontWeight: 600 },
                })}
              />
            )}
            <Box sx={{ flex: 1 }} />
            {monitor.failedRecent.length > 0 && (
              <Typography variant="body2" color="error" sx={{ cursor: 'pointer' }} onClick={() => setFailedOpen(true)}>
                {t('tasks_view_failed')}
              </Typography>
            )}
          </Stack>
        </Paper>
      )}
      {error && <ErrorAlert error={error} sx={{ flexShrink: 0 }} />}
      <PagedList
        page={safePage} rowsPerPage={rowsPerPage} count={shown.length} loading={loading}
        onPageChange={setPagerPage}
        onRowsPerPageChange={(n) => { setRowsPerPage(n); setPagerPage(0); }}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('tasks_col_project')}</TableCell>
              <TableCell>{t('tasks_col_version')}</TableCell>
              <TableCell>{t('tasks_col_user')}</TableCell>
              <TableCell>{t('tasks_col_type')}</TableCell>
              <TableCell>{t('tasks_col_flow')}</TableCell>
              <TableCell>{t('tasks_col_started')}</TableCell>
              <TableCell>{t('tasks_col_finished')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.length === 0 && !loading && (
              <EmptyState variant="row" colSpan={10}
                title={rows.length === 0 ? t('tasks_empty') : t('tasks_empty_filter')} />
            )}
            {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数，渲染数据行时直接崩（09-30 白屏根因） */}
            {pagedRows.map((row, idx) => {
              const seq = safePage * rowsPerPage + idx + 1;
              return (
                <TableRow key={row.taskId} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Tooltip title={t('tasks_tip_detail')}><IconButton size="small" onClick={() => openDetail(row.taskId)}><VisibilityOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                    {(row.status === 'FAILED' || row.status === 'STOPPED') && (
                      <>
                        {/* 已忽略的任务不再显示「忽略」按钮（点了也没意义）；任务本身仍在列表里 */}
                        {!row.ignored && (
                          <Tooltip title={t('tasks_tip_ignore')}><IconButton size="small" onClick={() => ignore(row.taskId)}><VisibilityOffOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                        )}
                        <Tooltip title={t('tasks_tip_retry')}><IconButton size="small" color="primary" onClick={() => retry(row.taskId)}><ReplayIcon fontSize="small" /></IconButton></Tooltip>
                      </>
                    )}
                    {/* T61（2026-10-11）：活跃态任务显示「停止」按钮 —— 解决「3101 重启后留下 BUILDING 孤儿任务
                       → 既不能删（运行态拦截）也不能重试（仅 FAILED）」的死锁。中台主动 stop →
                       后端 build.stopBuild 把状态切到 STOPPED，释放锁后用户可删项目 */}
                    {['BUILDING', 'TESTING', 'PACKAGING', 'READY_FOR_REVIEW'].includes(row.status) && (
                      <Tooltip title={t('tasks_tip_stop')}>
                        <IconButton size="small" color="warning" onClick={() => stop(row.taskId)}><StopRoundedIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{seq}</TableCell>
                  <TableCell><Chip size="small" label={t(statusKey(row.status))} color={statusColor(row.status)} variant="outlined" /></TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{row.projectName}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    {row.version || '—'}
                  </TableCell>
                  {/* 用户列显示**账号名**（username）：同一账号的 nickname 可能不同（如 jonas 的昵称是「朋友」），
                      按账号看才一致；无账号才退回昵称，都没有则显示「未登录」 */}
                  <TableCell>{row.username || row.nickname || t('never_logged')}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{typeText(row.projectType)}</TableCell>
                  {/* 形态 = 工作形态（项目型 / 单次任务型 / 问答型），与「工作流」列表同一套标签与配色 */}
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Chip size="small" variant="outlined" color={workflowFlowColor(row.flow)}
                      label={t(`wf_flow_${row.flow || 'full'}`)} />
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {row.createdAt ? fmtDateTime(row.createdAt) : '-'}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {row.finishedAt ? fmtDateTime(row.finishedAt) : '—'}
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
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>{t('tasks_detail_title')}</Typography>
          {!detailData && <CircularProgress size={22} sx={{ my: 3 }} />}
          {detailData?.error && <ErrorAlert error={detailData.error} sx={{ mb: 0 }} />}
          {detailData && !detailData.error && (
            <Stack spacing={1.5} divider={<Divider />}>
              <DetailRow k={t('tasks_k_task_id')} v={detailData.taskId} mono />
              <DetailRow k={t('tasks_k_project')} v={`${detailData.projectName}（${detailData.projectType ? typeText(detailData.projectType) : t('tasks_unknown_type')}）`} />
              <DetailRow k={t('tasks_k_version')} v={detailData.version || '—'} mono />
              <DetailRow k={t('tasks_k_user')} v={detailData.username || detailData.nickname || '-'} />
              <DetailRow k={t('col_status')} v={<Chip size="small" label={t(statusKey(detailData.status))} color={statusColor(detailData.status)} variant="outlined" />} />
              <DetailRow k={t('tasks_k_pages')} v={detailData.prdSummary ? `${t('tasks_pages_n', { n: detailData.prdSummary.pages })} / ${t('tasks_func_n', { n: detailData.prdSummary.features })}` : '-'} />
              <DetailRow k={t('tasks_k_created')} v={detailData.createdAt ? fmtDateTime(detailData.createdAt) : '-'} />
              <DetailRow k={t('tasks_k_finished')} v={detailData.finishedAt ? fmtDateTime(detailData.finishedAt) : t('tasks_not_finished')} />
              {detailData.previewUrl && (
                <DetailRow k={t('tasks_k_preview')} v={<Button size="small" href={detailData.previewUrl} target="_blank" variant="outlined">{t('tasks_open_preview')}</Button>} />
              )}
              <DetailRow k={t('tasks_k_package')} v={detailData.packagePath ? <span style={{ wordBreak: 'break-all', fontSize: 12 }}>{detailData.packagePath}</span> : t('tasks_pkg_none')} mono />
              {detailData.credentials && (
                <DetailRow k={t('tasks_k_cred')} v={<span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{detailData.credentials.username} / {detailData.credentials.password}</span>} />
              )}
              {detailData.error && <DetailRow k={t('tasks_k_error')} v={detailData.error} />}
              <Typography variant="subtitle2" sx={{ pt: 1 }}>{t('tasks_recent_logs')}</Typography>
              <Box sx={(t) => ({
                bgcolor: t.palette.mode === 'dark' ? '#26231E' : '#F6F7FA',
                borderRadius: '8px', p: 1.5, maxHeight: 180, overflow: 'auto', fontSize: 12, fontFamily: 'monospace',
              })}>
                {(detailData.logs || []).map((l, i) => <Box key={i}>{l}</Box>)}
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button onClick={() => setDetail(null)}>{t('btn_close')}</Button>
              </Box>
            </Stack>
          )}
        </Box>
      </Drawer>

      {/* B5 失败告警弹窗 */}
      <Drawer anchor="right" open={failedOpen} onClose={() => setFailedOpen(false)} PaperProps={{ sx: { width: 460 } }}>
        <Box sx={{ p: 2.5 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>{t('tasks_failed_title')}</Typography>
          {monitor?.failedRecent.map((f) => (
            <Paper key={f.taskId} variant="outlined" sx={(t) => ({
              p: 1.5, mb: 1.5,
              bgcolor: t.palette.mode === 'dark' ? 'rgba(220,38,38,0.14)' : '#FEE2E2',
            })}>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{f.projectName}</Typography>
                <Button size="small" color="primary" onClick={() => { setFailedOpen(false); retry(f.taskId); }}>
                  {t('tasks_btn_retry')}
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {f.username || f.nickname || t('never_logged')}{f.finishedAt ? ` · ${fmtDateTime(f.finishedAt)}` : ''}
              </Typography>
              <Box sx={{ mt: 0.5, fontSize: 12, color: 'error.main', bgcolor: 'background.paper', borderRadius: '8px', p: 1, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                {f.error}
              </Box>
            </Paper>
          ))}
          {monitor?.failedRecent.length === 0 && (
            <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>{t('stats_fail_empty')}</Typography>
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
