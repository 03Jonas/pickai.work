import React, { useEffect, useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell, Chip, Button, TextField, Stack,
  IconButton, Tooltip, MenuItem, Drawer, Typography, Divider, Alert, Box, CircularProgress, Checkbox,
  Dialog, DialogTitle, DialogContent, DialogActions, Autocomplete,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { api } from '../api';
import CrudPage from '../components/CrudPage';
import FormDialog from '../components/FormDialog';
import CodeBlock from '@shared/components/CodeBlock';
import useCopy from '@shared/hooks/useCopy';
import useBatchSelect from '@shared/hooks/useBatchSelect';
import EmptyState from '@shared/components/EmptyState';
import FilterChips from '@shared/components/FilterChips';
import { useConfirm } from '@shared/components/ConfirmDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';
import { flowLabelKey, workflowFlowColor } from '../constants';
import { fmtDateTime } from '@shared/utils/format';

// AI 测试组的 id 与 server/db.cjs 的 AI_TEST_GROUP_ID 对应（系统内置分组，id 固定）
const AI_GROUP_ID = 'ug_ai_test';
const RUNNING = ['queued', 'running'];
const ST_COLOR = { queued: 'default', running: 'info', done: 'success', failed: 'error', stopped: 'default' };
// 状态筛选（label 复用 ai_st_* 词条；「全部」复用 tasks_filter_all）
const STATUS_FILTERS = [
  { key: 'all', labelKey: 'tasks_filter_all' },
  { key: 'queued', labelKey: 'ai_st_queued' },
  { key: 'running', labelKey: 'ai_st_running' },
  { key: 'done', labelKey: 'ai_st_done' },
  { key: 'failed', labelKey: 'ai_st_failed' },
  { key: 'stopped', labelKey: 'ai_st_stopped' },
];

/**
 * 中台「测试工作流」（2026-10-09）
 * 下发一条测试指令 → 以「AI 测试组」里某个真实账号的身份跑一遍用户端完整流程
 * （建会话 → 需求对话 → 需求书 → 确认 → 构建），产物落在该账号「我的项目」（项目名 AI+…）。
 * 完成口径（2026-10-10 用户拍板）：**跑到「构建已启动」即标记为已完成**（步骤「完成（构建已启动）」），
 * 不等构建终态 —— 构建/交付在用户端继续跑，详细结果人工登录该账号查看，不做独立报告页。
 * 这里只做「发起 / 看状态 / 看日志 / 停止」。
 */
export default function AiTestPage() {
  const t = useT();

  const list = useCrudList({
    fetcher: async () => (await api.listAiRuns()).runs || [],
    initialFilter: 'all',
    filterFn: (f) => (row) => f === 'all' || row.status === f,
    searchFn: (kw) => (row) => [row.username, row.instruction, row.projectName, row.workflowName, row.step, row.error]
      .some((x) => String(x || '').toLowerCase().includes(kw)),
  });

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ userId: '', workflow: '', instruction: '' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [optimizing, setOptimizing] = useState(false); // 「AI 优化」指令中
  const [accounts, setAccounts] = useState([]);
  const [modes, setModes] = useState([]);
  const [detail, setDetail] = useState(null);
  // 批量删除（对齐知识库范式：工具行进批量模式 → 首列变勾选 → 确认弹窗一次删）
  const [batchMode, setBatchMode] = useState(false);
  // 批量多选（公共 hook：勾选 / 全选 / 退出多选）
  const { sel: selected, toggleRow, toggleAll, allChecked, someChecked, clear } = useBatchSelect();
  const [batchBusy, setBatchBusy] = useState(false);
  const [instrView, setInstrView] = useState(null); // 指令全文弹窗（列表里是截断的，点击看全并可复制）
  const [copiedInstr, copy] = useCopy();   // 复制回显（公共 hook）
  const [confirmDialog, confirm] = useConfirm();
  // 重试设置（用户端 AI 断线重试次数）
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryMax, setRetryMax] = useState(5);
  const [retryBusy, setRetryBusy] = useState(false);
  const [retryError, setRetryError] = useState('');

  const openRetry = async () => {
    setRetryError('');
    setRetryOpen(true);
    try {
      const r = await api.getAiSettings();
      // 后端保证返回数字；异常时兜底 5（与后端 RETRY_MAX_DEFAULT 一致）
      const n = Number(r.retryMax);
      setRetryMax(Number.isFinite(n) ? n : 5);
    } catch (e) { setRetryError(e.message); }
  };
  const saveRetry = async () => {
    setRetryError('');
    setRetryBusy(true);
    try {
      await api.saveAiSettings({ retryMax: Number(retryMax) });
      setRetryOpen(false);
    } catch (e) {
      setRetryError(e.message);
    } finally { setRetryBusy(false); }
  };

  const openAdd = async () => {
    setForm({ userId: '', workflow: '', instruction: '' });
    setFormError('');
    setOpen(true);
    try {
      const [u, m] = await Promise.all([api.listUsers(), api.listModes()]);
      setAccounts((u.users || []).filter((x) => (x.groupId || '') === AI_GROUP_ID));
      // 排除「继续迭代」：它必须带原项目上下文（iterateOf）才能跑，单跑必失败，不该出现在被测清单里
      setModes((m.modes || []).filter((x) => (x.mode || x.key) !== 'iterate'));
    } catch (e) { setFormError(e.message); }
  };

  const save = async () => {
    setFormError('');
    if (!form.userId) { setFormError(t('ai_err_user')); return; }
    if (!form.instruction.trim()) { setFormError(t('ai_err_instruction')); return; }
    setSaving(true);
    try {
      await api.createAiRun({ userId: form.userId, workflow: form.workflow, instruction: form.instruction });
      setOpen(false);
      list.load();
    } catch (e) {
      setFormError(e.message);
    } finally { setSaving(false); }
  };

  /** AI 优化测试指令：用中台（平台兜底）模型把简短指令扩写成可直接作需求输入的完整描述 */
  const optimizeInstruction = async () => {
    setFormError('');
    setOptimizing(true);
    try {
      const r = await api.optimizeAiInstruction({ instruction: form.instruction, workflow: form.workflow });
      if (r.instruction) setForm((f) => ({ ...f, instruction: r.instruction }));
    } catch (e) {
      setFormError(e.message);
    } finally { setOptimizing(false); }
  };

  /** 复制完整指令到剪贴板（公共 hook：按钮图标回显，不再弹原生 alert） */
  const copyInstr = async () => { await copy(String(instrView || '')); };

  const exitBatch = () => { setBatchMode(false); clear(); };

  /** 批量删除测试记录：只删中台的操作记录，用户端已生成的项目不受影响（后端也只删 ai_runs） */
  const doBatchDelete = async () => {
    setBatchBusy(true);
    try {
      await api.deleteAiRuns([...selected]);
      list.load();
      exitBatch();
    } catch (e) {
      alert(e.message);
    } finally { setBatchBusy(false); }
  };
  const askBatchDelete = async () => {
    const okGo = await confirm({
      title: t('ai_btn_batch'),
      message: t('ai_del_confirm', { n: selected.size }),
      danger: true,
      confirmLabel: t('delete'),
    });
    if (okGo) doBatchDelete();
  };

  const stop = async (row) => {
    try { await api.stopAiRun(row.id); list.load(); } catch (e) { alert(e.message); }
  };
  const openDetail = async (row) => {
    try { setDetail((await api.getAiRun(row.id)).run); } catch (e) { alert(e.message); }
  };

  // 有排队/运行中的任务时每 5s 自动刷新（其余情况不轮询）
  useEffect(() => {
    if (!list.rows.some((r) => RUNNING.includes(r.status))) return undefined;
    const timer = setInterval(() => list.load(), 5000);
    return () => clearInterval(timer);
  }, [list.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // 工作流显示名：listModes 的名称在 meta.name（不是顶层 name）；拿不到才退回 key
  const wfOf = (key) => modes.find((x) => (x.mode || x.key) === key);
  const wfName = (key) => {
    const m = wfOf(key);
    return (m && (m.meta?.name || m.name)) || key || '—';
  };
  // 工作形态（项目型 / 单次任务型 / 问答型）：配置缺省回落 full，与工作流列表页口径一致
  const wfFlow = (key) => wfOf(key)?.config?.flow || 'full';
  // 形态标签（Chip）：与工作流列表页同一套配色 + 词条，禁自造颜色
  const flowChip = (flow) => (
    <Chip size="small" variant="outlined" color={workflowFlowColor(flow)}
      label={t(flowLabelKey(flow))}
      sx={{ height: 20, fontSize: 11, flexShrink: 0, '& .MuiChip-label': { px: 0.75 } }} />
  );
  // 搜索匹配：名称 / 标识 / 形态文案（中文可直接搜「项目开发」「单次任务」「知识问答」）
  const matchWorkflow = (o, input) => {
    const q = String(input || '').trim().toLowerCase();
    if (!q) return true;
    return [o.meta?.name, o.name, o.mode, o.key, t(flowLabelKey(o.config?.flow || 'full'))]
      .some((x) => String(x || '').toLowerCase().includes(q));
  };

  return (
    <>
      {confirmDialog}
      <CrudPage
        list={list}
        primary={(
          <Stack direction="row" spacing={1}>
            {batchMode ? (
              <>
                <Button variant="contained" color="error" startIcon={<DeleteOutlineIcon />}
                  disabled={batchBusy || selected.size === 0} onClick={askBatchDelete}>
                  {t('ai_btn_del')}（{selected.size}）
                </Button>
                <Button variant="text" onClick={exitBatch} disabled={batchBusy}>{t('btn_cancel')}</Button>
              </>
            ) : (
              <>
                <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('ai_btn_new')}</Button>
                <Button variant="outlined" startIcon={<TuneOutlinedIcon />} onClick={openRetry}>{t('ai_btn_retry_cfg')}</Button>
                <Button variant="outlined" color="error" startIcon={<DeleteSweepOutlinedIcon />}
                  onClick={() => setBatchMode(true)}>{t('ai_btn_batch')}</Button>
              </>
            )}
          </Stack>
        )}
        banners={batchMode ? (
          <Alert severity="info" sx={{ mb: 2, flexShrink: 0 }}>{t('ai_batch_selected', { n: selected.size })}</Alert>
        ) : null}
        filters={(
          <FilterChips
            options={STATUS_FILTERS.map((f) => ({ key: f.key, label: t(f.labelKey) }))}
            value={list.filter}
            onChange={list.setFilter}
          />
        )}
        searchPlaceholder={t('ai_search_ph')}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={() => list.load()} disabled={list.loading}>
              <RefreshIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        dialogs={(
          <>
          <FormDialog
            open={open} onClose={() => setOpen(false)} maxWidth="sm"
            title={t('ai_dialog_title')} busy={saving} error={formError}
            submitLabel={t('ai_btn_start')} onSubmit={save}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              {accounts.length === 0 && (
                <Alert severity="warning">{t('ai_no_account')}</Alert>
              )}
              <TextField select label={t('ai_f_account')} size="small"
                value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
                {accounts.map((u) => (
                  <MenuItem key={u.id} value={u.id}>{u.username}</MenuItem>
                ))}
              </TextField>
              {/* 被测工作流：可搜索下拉（工作流多起来后逐条翻不动）——按名称 / 标识 / 形态都能搜 */}
              <Autocomplete
                size="small"
                options={modes}
                value={wfOf(form.workflow) || null}
                onChange={(_, v) => setForm((f) => ({ ...f, workflow: v ? (v.mode || v.key) : '' }))}
                getOptionLabel={(o) => (o.meta?.name || o.name || o.mode || o.key || '')}
                isOptionEqualToValue={(o, v) => (o.mode || o.key) === (v.mode || v.key)}
                filterOptions={(opts, { inputValue }) => opts.filter((o) => matchWorkflow(o, inputValue))}
                noOptionsText={t('no_match')}
                placeholder={t('ai_wf_search_ph')}
                slotProps={{ paper: { sx: { minWidth: 360 } } }}
                renderOption={(props, o) => {
                  const { key, ...rest } = props;
                  return (
                    <li key={key} {...rest}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        {flowChip(o.config?.flow || 'full')}
                        <span>{o.meta?.name || o.name || o.mode || o.key}</span>
                      </Stack>
                    </li>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label={t('ai_f_workflow')}
                    size="small"
                    // 选中态也带形态 Chip（放在输入区最前，搜索时清空不影响）
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: form.workflow ? (
                        <>
                          <Box component="span" sx={{ display: 'inline-flex', mr: 0.75 }}>
                            {flowChip(wfFlow(form.workflow))}
                          </Box>
                          {params.InputProps.startAdornment}
                        </>
                      ) : params.InputProps.startAdornment,
                    }}
                  />
                )}
              />
              <Box>
                <TextField label={t('ai_f_instruction')} size="small" multiline minRows={3} maxRows={8} fullWidth
                  placeholder={t('ai_f_instruction_ph')}
                  helperText={t('ai_f_instruction_lang_hint')}
                  value={form.instruction} onChange={(e) => setForm({ ...form, instruction: e.target.value })} />
                <Stack direction="row" justifyContent="flex-end" sx={{ mt: 0.5 }}>
                  <Button size="small" variant="text" disabled={optimizing || !form.instruction.trim()}
                    startIcon={optimizing ? <CircularProgress size={14} /> : <AutoFixHighOutlinedIcon fontSize="small" />}
                    onClick={optimizeInstruction}>
                    {optimizing ? t('ai_optimizing') : t('ai_btn_optimize')}
                  </Button>
                </Stack>
              </Box>
            </Stack>
          </FormDialog>
          {/* 重试设置：用户端 AI 断线时自动点「重新连接 AI」的次数 */}
          <FormDialog
            open={retryOpen} onClose={() => setRetryOpen(false)} maxWidth="xs"
            title={t('ai_retry_title')} busy={retryBusy} error={retryError}
            submitLabel={t('btn_save')} onSubmit={saveRetry}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('ai_retry_label')} size="small" type="number" fullWidth
                inputProps={{ min: 0, max: 10 }}
                value={retryMax} onChange={(e) => setRetryMax(e.target.value)} />
              <Typography variant="caption" color="text.secondary">{t('ai_retry_hint')}</Typography>
            </Stack>
          </FormDialog>
          </>
        )}
      >
        <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" stickyHeader sx={{ minWidth: 960 }}>
          <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>
              {batchMode ? (
                <Checkbox size="small" sx={{ p: 0 }} checked={allChecked}
                  indeterminate={!allChecked(list.rows) && someChecked(list.rows)} onChange={() => toggleAll(list.rows)} />
              ) : t('col_op')}
            </TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('ai_col_account')}</TableCell>
              <TableCell>{t('ai_f_workflow')}</TableCell>
              <TableCell>{t('ai_col_instruction')}</TableCell>
              <TableCell>{t('ai_col_project')}</TableCell>
              <TableCell>{t('ai_col_step')}</TableCell>
              <TableCell>{t('ai_col_time')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {list.rows.length === 0 && !list.loading && (
              <EmptyState variant="row" colSpan={9} title={t('ai_empty')} />
            )}
            {list.pagedRows.map((row, idx) => (
              <TableRow key={row.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {batchMode ? (
                    <Checkbox size="small" sx={{ p: 0.5 }} checked={selected.has(row.id)}
                      onChange={() => toggleRow(row)} />
                  ) : (
                    <>
                      <Tooltip title={t('ai_tip_log')}>
                        <IconButton size="small" onClick={() => openDetail(row)}><ArticleOutlinedIcon fontSize="small" /></IconButton>
                      </Tooltip>
                      {RUNNING.includes(row.status) && (
                        <Tooltip title={t('ai_tip_stop')}>
                          <IconButton size="small" color="error" onClick={() => stop(row)}><StopCircleOutlinedIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      )}
                    </>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                  {list.page * list.rowsPerPage + idx + 1}
                </TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={ST_COLOR[row.status] || 'default'}
                    label={t(`ai_st_${row.status}`)} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>{row.username || '—'}</TableCell>
                <TableCell sx={{ fontSize: 12.5 }}>{row.workflowName || wfName(row.workflow)}</TableCell>
                <TableCell
                  onClick={() => setInstrView(row.instruction)}
                  title={t('ai_instr_tip')}
                  sx={{ minWidth: 140, maxWidth: 180, cursor: 'pointer', '&:hover': { color: 'primary.main' } }}
                >
                  {/* 两行截断（不挤成一团）；完整内容点一下就能看/复制，所以列不必占太宽 */}
                  <Box sx={{
                    fontSize: 12, lineHeight: 1.6, display: '-webkit-box',
                    WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                  }}>
                    {row.instruction}
                  </Box>
                </TableCell>
                <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{row.projectName || '—'}</TableCell>
                <TableCell sx={{ fontSize: 12, color: row.status === 'failed' ? 'error.main' : 'text.secondary' }}>
                  {row.error || row.step || '—'}
                </TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                  {row.createdAt ? fmtDateTime(row.createdAt) : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
      </Table>
      </Box>
    </CrudPage>

      {/* 指令全文：列表里按列宽截断，点一下看完整并可一键复制 */}
      <Dialog open={!!instrView} onClose={() => setInstrView(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1 }}>
          {t('ai_instr_title')}
          <IconButton size="small" onClick={() => setInstrView(null)}><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13.5, lineHeight: 1.8 }}>
            {instrView}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setInstrView(null)}>{t('ai_btn_close')}</Button>
          <Button variant="contained"
            startIcon={copiedInstr ? <CheckCircleOutlineIcon /> : <ContentCopyIcon />}
            onClick={copyInstr}>
            {copiedInstr ? t('btn_copied') : t('ai_btn_copy')}
          </Button>
        </DialogActions>
      </Dialog>

      <Drawer anchor="right" open={!!detail} onClose={() => setDetail(null)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 520 }, p: 2 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6">{t('ai_detail_title')}</Typography>
          <IconButton size="small" onClick={() => setDetail(null)}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        {detail && (
          <>
            <Box sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.9 }}>
              <div>{t('ai_col_account')}：{detail.username || '—'}</div>
              <div>{t('ai_f_workflow')}：{detail.workflowName || wfName(detail.workflow)}</div>
              <div>{t('ai_col_project')}：{detail.projectName || '—'}</div>
              <div>taskId：{detail.taskId || '—'}</div>
              <div>{t('col_status')}：{t(`ai_st_${detail.status}`)}（{detail.step || '—'}）</div>
            </Box>
            {detail.error && <Alert severity="error" sx={{ mt: 1.5 }}>{detail.error}</Alert>}
            <Divider sx={{ my: 1.5 }} />
            <CodeBlock sx={{ lineHeight: 1.8 }}>{(detail.log || []).join('\n') || '—'}</CodeBlock>
          </>
        )}
      </Drawer>
    </>
  );
}
