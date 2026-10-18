/**
 * 工作流市场弹窗（V2.2，2026-10-17）
 *
 * 入口：中台「工作流」页 →「新建工作流」菜单 → 「批量创建工作流」下面的「工作流市场」。
 * 数据源：**终端内容库**里 `market_visible = 1` 的工作流（本实例只透传，不落库、不缓存）。
 *
 * 流程：
 *   ① 打开即拉货架列表（含搜索框，按名称/说明/形态过滤）
 *   ② 每条显示：黄色文件夹图标 + 名称 + 说明 + 形态标签 + 更新时间 + 下载状态
 *   ③ 点「下载」→ 终端幂等写 assignment + 记 `download` 动作日志
 *      → 本实例下一轮心跳（≤60s）落地为本地 tasks 分组
 *   ④ 落地后**全量可改**（本地副本，与终端再无绑定关系；除非再次下载覆盖）
 *
 * 与「上传到终端」互为反向：上传 = 出站投递，这里 = 入站领取。
 * 不做上下架：上架由终端侧「内容 → 上传工作流」后显式上架决定（见 18-工作流市场功能设计.md）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  Typography, Box, Chip, CircularProgress, InputAdornment,
} from '@mui/material';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import ErrorAlert from '@shared/components/ErrorAlert';
import WorkflowFolderIcon from './WorkflowFolderIcon';
import { api } from '../api';
import { useT } from '../i18n';
import { FLOW_PRESET, workflowFlowColor, flowLabelKey } from '../constants';

/** 列表区最大高度（超出滚动，避免长列表把弹窗撑爆） */
const LIST_MAX_H = 380;

export default function WorkflowMarketDialog({ open, onClose, onDownloaded }) {
  const t = useT();

  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [busyId, setBusyId] = useState('');      // 正在下载的 id
  const [done, setDone] = useState({});          // { [id]: 'ok' | 错误文案 }

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const r = await api.workflowMarket();
      setItems(r.items || []);
    } catch (e) {
      setError(e.message);
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  // 每次打开都重新拉（保证看到终端最新的上下架状态）
  useEffect(() => {
    if (!open) return;
    setKeyword('');
    setBusyId('');
    setDone({});
    load();
  }, [open]);

  const kw = keyword.trim().toLowerCase();
  const shown = useMemo(() => (kw
    ? items.filter((it) => (`${it.name} ${it.desc} ${it.flow}`).toLowerCase().includes(kw))
    : items), [items, kw]);

  const doDownload = async (it) => {
    setBusyId(it.id);
    try {
      await api.downloadWorkflowFromMarket(it.id);
      setItems((list) => list.map((x) => (x.id === it.id ? { ...x, downloaded: true } : x)));
      setDone((s) => ({ ...s, [it.id]: 'ok' }));
      if (onDownloaded) onDownloaded(it);
    } catch (e) {
      setDone((s) => ({ ...s, [it.id]: e.message }));
    } finally {
      setBusyId('');
    }
  };

  return (
    <Dialog open={open} onClose={() => !busyId && onClose()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_market_title')}</DialogTitle>
      <DialogContent>
        {/* ⚠️ DialogTitle 紧邻 DialogContent 会把 paddingTop 归零 → 首元素自带 mt: 1 */}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">{t('wf_market_intro')}</Typography>

          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              size="small" fullWidth value={keyword}
              placeholder={t('wf_market_search_ph')}
              onChange={(e) => setKeyword(e.target.value)}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchOutlinedIcon fontSize="small" />
                  </InputAdornment>
                ),
              }}
            />
            <Button onClick={load} disabled={loading} sx={{ flexShrink: 0 }}
              startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />}>
              {t('wf_market_refresh')}
            </Button>
          </Stack>

          <ErrorAlert error={error} />

          {!loading && !error && shown.length === 0 && (
            <Box sx={{ py: 5, textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {kw ? t('wf_market_no_match') : t('wf_market_empty')}
              </Typography>
              {!kw && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, lineHeight: 1.6 }}>
                  {t('wf_market_empty_hint')}
                </Typography>
              )}
            </Box>
          )}

          {shown.length > 0 && (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '14px', maxHeight: LIST_MAX_H, overflowY: 'auto' }}>
              {shown.map((it, idx) => (
                <Box key={it.id} sx={{
                  p: 1.25, display: 'flex', alignItems: 'flex-start', gap: 1.5,
                  borderTop: idx ? '1px solid' : 'none', borderColor: 'divider',
                  '&:hover': { bgcolor: 'action.hover' },
                }}>
                  {/* 黄色文件夹图标 —— 与用户端「新工作」卡片同一份画法 */}
                  <Box sx={{ pt: 0.25 }}>
                    <WorkflowFolderIcon size={34} />
                  </Box>

                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography sx={{ fontSize: 14, fontWeight: 600, lineHeight: 1.4 }}>{it.name}</Typography>
                      {FLOW_PRESET[it.flow] && (
                        <Chip size="small" variant="outlined" color={workflowFlowColor(it.flow)}
                          label={t(flowLabelKey(it.flow))}
                          sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />
                      )}
                      {it.downloaded && (
                        <Chip size="small" variant="outlined" color="success"
                          icon={<CheckCircleOutlineIcon />} label={t('wf_market_downloaded')}
                          sx={{ height: 20, fontSize: 11 }} />
                      )}
                    </Stack>
                    {it.desc && (
                      <Typography variant="body2" color="text.secondary"
                        sx={{ mt: 0.5, fontSize: 12.5, lineHeight: 1.6, wordBreak: 'break-word' }}>
                        {it.desc}
                      </Typography>
                    )}
                    {it.updatedAt && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {t('wf_market_updated', { time: String(it.updatedAt).slice(0, 10) })}
                      </Typography>
                    )}
                    {done[it.id] && done[it.id] !== 'ok' && (
                      <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>
                        {done[it.id]}
                      </Typography>
                    )}
                    {done[it.id] === 'ok' && (
                      <Typography variant="caption" color="success.main" sx={{ display: 'block', mt: 0.5 }}>
                        {t('wf_market_dl_ok')}
                      </Typography>
                    )}
                  </Box>

                  <Button
                    size="small" variant={it.downloaded ? 'outlined' : 'contained'}
                    sx={{ flexShrink: 0, mt: 0.25 }}
                    disabled={busyId === it.id}
                    startIcon={busyId === it.id ? <CircularProgress size={13} /> : <DownloadOutlinedIcon />}
                    onClick={() => doDownload(it)}>
                    {busyId === it.id
                      ? t('wf_market_downloading')
                      : (it.downloaded ? t('wf_market_download_again') : t('wf_market_download'))}
                  </Button>
                </Box>
              ))}
            </Box>
          )}

          {/* 落地说明：下载 ≠ 立刻可见（走心跳对账），且落下来是本地副本可随意改 */}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.6 }}>
            {t('wf_market_landing_hint')}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={!!busyId}>{t('wf_market_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
