/**
 * pickai.work 业务中台 · 工作流市场（独立二级页，2026-10-25）
 *
 * 由「工作流」页 →「新建工作流」下拉 →「工作流市场」进入（原为弹窗，卡片多了弹窗看不过来）。
 * 数据源：**终端内容库**里 `market_visible = 1` 的工作流（本实例只透传，不落库、不缓存）。
 *
 * 页面结构对齐**用户端「新建任务」的选工作流列表**（app/src/components/WorkflowCards.jsx）：
 *   工具行（左：返回 + 标题 + 计数；右：搜索 + 视图切换 + 刷新）
 *   → 卡片网格（默认，桌面 4 列）/ 一行一个列表，两种视图可切换（偏好记 localStorage）
 *   → 底部小字：下载 ≈1 分钟经心跳落地，落地后是本地副本可自由改
 *
 * 每项展示：黄色文件夹图标 + 名称 + 形态标签 + 描述 + 更新时间 + 下载按钮（已下载 → 重新下载）。
 * 点「下载」→ 终端幂等写 assignment + 记 `download` 日志 → 本实例下一轮心跳（≤60s）落地为本地分组。
 *
 * 与「上传到终端」互为反向：上传 = 出站投递，这里 = 入站领取。
 * 不做上下架：上架由终端侧「内容 → 上传工作流」后显式上架决定（见 docs/03-功能设计/18-工作流市场功能设计.md）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Chip, Tooltip, IconButton, Button, Stack, Snackbar,
  CircularProgress,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorAlert from '@shared/components/ErrorAlert';
import PageLoading from '@shared/components/PageLoading';
import useCardListView from '@shared/hooks/useCardListView';
import CardListView from '@shared/components/CardListView';
import PageToolbar from '@shared/components/PageToolbar';
import WorkflowFolderIcon from '../components/WorkflowFolderIcon';
import { api } from '../api';
import { useT } from '../i18n';
import { FLOW_PRESET, workflowFlowColor, flowLabelKey } from '../constants';

/** 视图偏好（card | list）—— 与用户端同名规则，各端各自记 */
const VIEW_KEY = 'jai_wf_market_view';
/** 描述固定两行（卡片等高），全文交给 hover 浮窗 */
const CLAMP2 = {
  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
  overflow: 'hidden', wordBreak: 'break-word',
};

export default function WorkflowMarketPage({ onBack, onDownloaded }) {
  const t = useT();

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [busyId, setBusyId] = useState('');   // 正在下载的 id
  const [toast, setToast] = useState(null);   // { type, text }

  // 视图模式：卡片网格 ↔ 一行一个列表（公共 hook，与用户端同一套）
  const { view, toggle: toggleView } = useCardListView(VIEW_KEY);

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

  // 进页即拉（保证看到终端最新的上下架状态）
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const kw = keyword.trim().toLowerCase();
  const shown = useMemo(() => (kw
    ? items.filter((it) => (`${it.name} ${it.desc} ${it.flow}`).toLowerCase().includes(kw))
    : items), [items, kw]);

  const doDownload = async (it) => {
    setBusyId(it.id);
    try {
      await api.downloadWorkflowFromMarket(it.id);
      setItems((list) => list.map((x) => (x.id === it.id ? { ...x, downloaded: true } : x)));
      setToast({ type: 'success', text: t('wf_market_dl_ok') });
      if (onDownloaded) onDownloaded(it);
    } catch (e) {
      setToast({ type: 'error', text: e.message });
    } finally {
      setBusyId('');
    }
  };

/** 形态标签：与用户端卡片同一档（三形态未知则不显示，不外露空框） */
function FlowChip({ flow, sx }) {
  const t = useT();
  if (!FLOW_PRESET[flow]) return null;
  return (
    <Chip
      size="small" variant="outlined" color={workflowFlowColor(flow)}
      label={t(flowLabelKey(flow))}
      sx={{
        height: 20, fontSize: 11, fontWeight: 600, flexShrink: 0, maxWidth: '100%',
        '& .MuiChip-label': { px: 0.875, overflow: 'hidden', textOverflow: 'ellipsis' },
        ...sx,
      }}
    />
  );
}

/** 下载按钮（卡片 / 列表共用；宽度由外层控制）—— 定义为模块级组件，避免每次渲染换类型导致按钮重挂 */
function DlButton({ it, busyId, onDownload, full, compact = false }) {
  const t = useT();
  return (
    <Button
      size="small" fullWidth={full}
      variant={it.downloaded ? 'outlined' : 'contained'}
      disabled={busyId === it.id}
      startIcon={busyId === it.id
        ? <CircularProgress size={13} />
        : (it.downloaded ? <CheckCircleOutlineIcon /> : <DownloadOutlinedIcon />)}
      onClick={() => onDownload(it)}
      sx={{
        flexShrink: 0, whiteSpace: 'nowrap',
        // 5 列窄卡片：按钮再收一档（字号 / 图标 / 内边距），否则撑破卡片
        ...(compact ? {
          fontSize: 12, py: 0.375, px: 1, minWidth: 0,
          '& .MuiButton-startIcon': { mr: 0.5, '& svg': { fontSize: 15 } },
        } : {}),
      }}>
      {busyId === it.id
        ? t('wf_market_downloading')
        : (it.downloaded ? t('wf_market_download_again') : t('wf_market_download'))}
    </Button>
  );
}

  /** 空态（分「有搜索词 / 无搜索词」，后者带引导文案） */
  const emptyBlock = (
    <Box sx={{ py: 8, textAlign: 'center' }}>
      <Typography variant="body2" color="text.secondary">
        {kw ? t('wf_market_no_match') : t('wf_market_empty')}
      </Typography>
      {!kw && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, lineHeight: 1.6 }}>
          {t('wf_market_empty_hint')}
        </Typography>
      )}
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <PageToolbar
        primary={(
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
            <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ flexShrink: 0 }}>
              {t('btn_back')}
            </Button>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 15, fontWeight: 700, lineHeight: 1.35 }}>
                {t('wf_market_title')}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.4 }} noWrap>
                {t('wf_market_count', { n: items.length })}
              </Typography>
            </Box>
          </Stack>
        )}
        search={{ placeholder: t('wf_market_search_ph'), value: keyword, onChange: (e) => setKeyword(e.target.value) }}
        right={(
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Tooltip title={view === 'card' ? t('wf_market_view_list') : t('wf_market_view_card')}>
              <IconButton size="small" onClick={toggleView} data-jai-wf-market-view={view}>
                {view === 'card' ? <ViewListRoundedIcon fontSize="small" /> : <GridViewRoundedIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Tooltip title={t('wf_market_refresh')}>
              {/* 刷新时按钮 disabled —— Tooltip 需要可挂事件的子元素，故外面套一层 span（否则 MUI 报 disabled child 警告） */}
              <span>
                <IconButton size="small" onClick={load} disabled={loading}>
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
        )}
      />

      <ErrorAlert error={error} sx={{ flexShrink: 0, mb: 2 }} onClose={() => setError('')} />

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pr: 0.5 }}>
        {loading && shown.length === 0 ? (
          <PageLoading size={24} py={8} />
        ) : shown.length === 0 ? emptyBlock : (
          /* 卡片网格 / 一行一个列表（公共件：结构与间距统一，内容由本文件提供） */
          <CardListView
            items={shown}
            view={view}
            gap={1.5}
            rowGap={0.75}
            columns={{ xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' }}
            renderRow={(it) => (
              <Box key={it.id} data-jai-wf-market-item={it.id} sx={{
                display: 'flex', alignItems: 'center', gap: 1.5,
                px: 2, py: 1.25, borderRadius: '12px',
                bgcolor: 'background.paper',
                border: '1px solid', borderColor: 'divider',
                transition: 'all 0.18s ease',
                '&:hover': { borderColor: 'primary.main', boxShadow: '0 4px 14px rgba(31,41,55,0.07)' },
              }}>
                <WorkflowFolderIcon size={44} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 14.5, minWidth: 0 }} noWrap>{it.name}</Typography>
                    <FlowChip flow={it.flow} />
                    {it.downloaded && (
                      <Chip size="small" variant="outlined" color="success"
                        icon={<CheckCircleOutlineIcon />} label={t('wf_market_downloaded')}
                        sx={{ height: 20, fontSize: 11, flexShrink: 0 }} />
                    )}
                  </Stack>
                  {it.desc && (
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{it.desc}</Typography>
                  )}
                </Box>
                {it.updatedAt && (
                  <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                    {t('wf_market_updated', { time: String(it.updatedAt).slice(0, 10) })}
                  </Typography>
                )}
                <DlButton it={it} busyId={busyId} onDownload={doDownload} />
              </Box>
            )}
            renderCard={(it) => (
              <Box key={it.id} data-jai-wf-market-item={it.id} sx={{
                bgcolor: 'background.paper',
                border: '1px solid', borderColor: 'divider',
                borderRadius: '16px',
                px: 1.75, py: 2,
                display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
                // ⚠️ 选中态**不用 transform**：1px 边框 + translateY 会让 Chrome 把卡片提成合成层，
                //    栅格化到半像素后边框只剩顶部一条边可见（用户 2026-10-25 反馈「蓝色线显示有问题」）。
                //    改成整圈 inset 阴影与边框同色叠加（2px 主色），布局零位移，四边一定均匀。
                transition: 'border-color .18s ease, box-shadow .18s ease',
                '&:hover': {
                  borderColor: 'primary.main',
                  boxShadow: (th) => `inset 0 0 0 1px ${th.palette.primary.main}, 0 6px 16px rgba(31,41,55,0.08)`,
                  '& .wf-market-cover': { transform: 'scale(1.06)' },
                },
              }}>
                <Box className="wf-market-cover" sx={{ transition: 'transform 0.2s ease', display: 'flex' }}>
                  <WorkflowFolderIcon size={52} />
                </Box>
                <Typography title={it.name}
                  sx={{ mt: 1.25, fontWeight: 700, fontSize: 13.5, lineHeight: 1.4, maxWidth: '100%' }} noWrap>
                  {it.name}
                </Typography>
                <FlowChip flow={it.flow} sx={{ mt: 0.75, height: 18, fontSize: 10.5 }} />
                <Tooltip title={it.desc || ''} placement="top" arrow enterDelay={450}
                  slotProps={{ tooltip: { sx: { fontSize: 12.5, lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } } }}>
                  <Typography variant="body2" color="text.secondary"
                    sx={{ mt: 0.5, fontSize: 11.5, lineHeight: 1.6, minHeight: 36, ...CLAMP2 }}>
                    {it.desc}
                  </Typography>
                </Tooltip>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, fontSize: 10.5 }}>
                  {it.updatedAt ? t('wf_market_updated', { time: String(it.updatedAt).slice(0, 10) }) : '—'}
                </Typography>
                <Box sx={{ mt: 'auto', pt: 1.25, width: '100%' }}>
                  <DlButton it={it} busyId={busyId} onDownload={doDownload} full compact />
                </Box>
              </Box>
            )}
          />
        )}
      </Box>

      {/* 落地说明：下载 ≠ 立刻可见（走心跳对账），且落下来是本地副本可随意改 */}
      <Typography variant="caption" color="text.secondary"
        sx={{ display: 'block', mt: 1.5, flexShrink: 0, lineHeight: 1.6 }}>
        {t('wf_market_landing_hint')}
      </Typography>

      <Snackbar
        open={!!toast}
        autoHideDuration={toast && toast.type === 'error' ? 6000 : 3600}
        onClose={() => setToast(null)}
        message={toast ? toast.text : ''}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Box>
  );
}
