/**
 * pickai.work · 工作流卡片网格（新建项目时「选一个工作流」）
 *
 * 两处共用这一份，避免样式各自漂移：
 *   ① 首页（项目管理中心）新建态右栏
 *   ② 新建项目向导页第 1 步
 *
 * 视觉沿用风格1「今天想做点什么？」的卡片：白底 / 圆角 16 / 细边 / hover 橙边 + 上浮 2px + 橙色投影 + 封面微放大。
 * 封面优先用中台配的图（tp.cover），没配就用双色文件夹 SVG（与左栏项目行同一份画法）。
 * 列数固定：桌面 4 列（卡片更大，一排 4 个）/ 平板 3 / 小屏 2。
 * （原为 `auto-fill minmax(156px)` 自适应，首页新建态约 860px 宽会排到 5 列，卡片偏小。）
 *
 * 描述：卡片内固定两行（超出省略，保证等高）；鼠标在卡片上**停留** 450ms 弹出浮窗完整展示
 * —— 浮窗是局部换肤的 Tooltip（浅色纸 + 细阴影 + 自动换行），不继承全局那颗默认深灰小框。
 *
 * 视图切换（2026-10-07）：右上角图标按钮在「卡片网格 / 一行一个列表」之间切换，
 * 选择记在 localStorage（jai_wf_view），下次进入沿用；列表视图更紧凑，工作流多时好找。
 */
import React from 'react';
import { Box, Typography, Chip, Tooltip, useTheme, IconButton, Stack } from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import ViewListRoundedIcon from '@mui/icons-material/ViewListRounded';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import useCardListView from '@shared/hooks/useCardListView';
import CardListView from '@shared/components/CardListView';
import { useT } from '../i18n';
import { ellipsisSx } from './ui';
import { FLOW_COLOR as FLOW_COLOR_ALL } from '@shared/constants/workflowFlow';

/**
 * 工作形态 → i18n 键（静态映射表，勿写 `t('flow_' + k)` 这类拼接）。
 * 三档：full 项目开发 / result 单次任务 / answer 知识问答，见 13-可配置工作流框架 §2.1。
 * 形态由服务端 `appTypes[].flow` 下发（build.flowOf(mode)），用户端不自行推断。
 */
const FLOW_KEY = { full: 'flow_full', result: 'flow_result', answer: 'flow_answer' };
/** 标签配色：项目型=品牌橙 / 单次任务=信息蓝 / 问答=青绿（公共常量，与中台同源） */
const FLOW_COLOR = FLOW_COLOR_ALL;

const VIEW_KEY = 'jai_wf_view'; // 视图偏好（card | list）

export default function WorkflowCards({ types = [], onPick, onBack = null }) {
  const dark = useTheme().palette.mode === 'dark';
  const t = useT();

  // 视图模式：记忆用户选择（localStorage 不可用时回退卡片，不影响功能）—— 公共 hook（两端同一套）
  const { view, toggle: toggleView } = useCardListView(VIEW_KEY);

  // ---- 分组标签（2026-10-12）----
  // 分组由中台维护、随卡片下发（wfGroupId / wfGroupName）；用户端只做**展示与筛选**，不改可见性：
  // 能看到的卡片 = 服务端已按可见范围（公开 / 分组 / 个人）过滤过的集合，标签只在这个集合内再切分。
  // 规则：只列出「该用户可见工作流」实际涉及的分组（空组不出现）；未分组的工作流归入「其他」；
  //       标签行仅在多于一个标签时渲染（只有「全部」时隐藏，不给界面添噪音）。
  const groupTags = React.useMemo(() => {
    const map = new Map(); // groupId → { id, name, count }
    let noneCount = 0;
    for (const tp of types) {
      if (tp.wfGroupId && tp.wfGroupName) {
        const it = map.get(tp.wfGroupId) || { id: tp.wfGroupId, name: tp.wfGroupName, count: 0 };
        it.count += 1;
        map.set(tp.wfGroupId, it);
      } else noneCount += 1;
    }
    const tags = [{ id: 'all', name: null, count: types.length }];
    for (const g of map.values()) tags.push(g);
    if (noneCount) tags.push({ id: '__none__', name: null, count: noneCount });
    return tags;
  }, [types, t]);

  const [tag, setTag] = React.useState('all');
  const effTag = groupTags.some((g) => g.id === tag) ? tag : 'all'; // 卡片集合变化后标签失效 → 自动回「全部」
  const shownTypes = effTag === 'all'
    ? types
    : types.filter((tp) => (effTag === '__none__'
      ? !(tp.wfGroupId && tp.wfGroupName)
      : tp.wfGroupId === effTag));

  /** 封面：中台配图优先，否则双色文件夹 SVG（卡片/列表共用一份画法） */
  const renderCover = (tp, w, h, radius) => (tp.cover ? (
    <Box
      className="folder-big" component="img" src={tp.cover} alt={tp.name}
      sx={{ width: w, height: h, objectFit: 'cover', borderRadius: radius, transition: 'transform 0.2s ease', flexShrink: 0 }}
    />
  ) : (
    <Box className="folder-big" component="svg" viewBox="0 0 64 52"
      sx={{ width: w, height: h, transition: 'transform 0.2s ease', flexShrink: 0 }}>
      {/* 后盖（深一档） */}
      <path
        d="M4 8 C4 5.8 5.8 4 8 4 H24 L30 11 H56 C58.2 11 60 12.8 60 15 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
        fill={dark ? '#B84A1A' : '#F5A623'}
      />
      {/* 前盖（亮一档，圆角） */}
      <path
        d="M4 18 C4 15.8 5.8 14 8 14 H56 C58.2 14 60 15.8 60 18 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
        fill={dark ? '#FF7A3D' : '#FFC46B'}
      />
    </Box>
  ));

  /** 形态标签（卡片 / 列表共用） */
  const FlowChip = ({ flow, sx }) => (FLOW_KEY[flow] ? (
    <Chip
      size="small"
      variant="outlined"
      color={FLOW_COLOR[flow]}
      label={t(FLOW_KEY[flow])}
      sx={{
        height: 20, fontSize: 11, fontWeight: 600, flexShrink: 0,
        maxWidth: '100%',   // 窄卡片 + 长语种（如 fr「Questions-réponses」）→ 不许把卡片撑破
        '& .MuiChip-label': { px: 0.875, overflow: 'hidden', textOverflow: 'ellipsis' },
        ...sx,
      }}
    />
  ) : null);

  /** 描述浮窗：卡片里描述只留两行，完整内容靠它 —— 故样式单独调，与顶栏图标那颗默认小框互不影响 */
  const tipProps = {
    placement: 'top',
    arrow: true,
    enterDelay: 450,          // 「停留」才出：快速划过不弹，避免一片乱闪
    enterNextDelay: 120,      // 已在卡片间移动时缩短等待，不用每张都等满
    leaveDelay: 0,
    slotProps: {
      tooltip: {
        sx: {
          bgcolor: dark ? '#2A313C' : '#FFFFFF',
          color: dark ? '#E7ECF3' : '#39414D',
          borderRadius: '12px',
          boxShadow: dark ? '0 12px 28px rgba(0,0,0,0.5)' : '0 12px 28px rgba(31,41,55,0.16)',
          px: 1.5, py: 1.25,
          maxWidth: 320,
          fontSize: 12.5, lineHeight: 1.75, fontWeight: 400,
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        },
      },
      arrow: { sx: { color: dark ? '#2A313C' : '#FFFFFF' } },
    },
  };

  return (
    <Box>
      {/* 顶部操作行：左=返回（关闭新建面板，可选），右=视图切换（卡片 ↔ 一行一个列表） */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, minHeight: 30 }}>
        {onBack ? (
          <Tooltip title={t('w_back')}>
            <IconButton
              size="small" onClick={onBack} data-jai-new-cancel
              sx={{
                width: 26, height: 26, borderRadius: '8px',
                bgcolor: 'action.hover', color: 'text.secondary',
                '&:hover': { bgcolor: 'action.selected' },
              }}
            >
              <ArrowBackRoundedIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        ) : <span />}
        <Tooltip title={t(view === 'card' ? 'wf_view_list' : 'wf_view_card')}>
          <IconButton size="small" onClick={toggleView} data-jai-wf-view={view}>
            {view === 'card'
              ? <ViewListRoundedIcon fontSize="small" />
              : <GridViewRoundedIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      </Box>

      {/* 分组标签：点击仅显示该组下可见的工作流（单组时不渲染，避免视觉噪音） */}
      {groupTags.length > 1 && (
        <Stack direction="row" spacing={0.75} sx={{ mb: 1.25, flexWrap: 'wrap', rowGap: 0.75 }}>
          {groupTags.map((g) => (
            <Chip
              key={g.id}
              size="small"
              clickable
              label={`${g.id === 'all' ? t('w_tag_all') : (g.id === '__none__' ? t('w_tag_other') : g.name)} · ${g.count}`}
              color={effTag === g.id ? 'primary' : 'default'}
              variant={effTag === g.id ? 'filled' : 'outlined'}
              onClick={() => setTag(g.id)}
            />
          ))}
        </Stack>
      )}

      {/* 卡片网格 / 一行一个列表（公共件：结构与间距统一，内容由本文件提供） */}
      <CardListView
        items={shownTypes}
        view={view}
        gap={2}
        rowGap={0.75}
        columns={{ xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }}
        renderRow={(tp) => (
            <Box
              key={tp.key}
              onClick={() => onPick && onPick(tp)}
              data-jai-new-type={tp.key}
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.5,
                px: 1.5, py: 1.125, borderRadius: '12px', cursor: 'pointer',
                bgcolor: dark ? '#1E242E' : '#FFFFFF',
                border: '1px solid', borderColor: dark ? '#343A45' : '#E8ECF2',
                transition: 'all 0.18s ease',
                '&:hover': {
                  borderColor: 'primary.main',
                  bgcolor: dark ? 'rgba(255,102,51,0.08)' : '#FFF8F5',
                },
              }}
            >
              {renderCover(tp, 44, 36, '10px')}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 14.5, minWidth: 0 }} noWrap>
                    {tp.name}
                  </Typography>
                  <FlowChip flow={tp.flow} />
                </Stack>
                {tp.desc && (
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                    {tp.desc}
                  </Typography>
                )}
              </Box>
              <ChevronRightRoundedIcon fontSize="small" sx={{ color: 'text.disabled', flexShrink: 0 }} />
            </Box>
        )}
        renderCard={(tp) => {
            const card = (
              <Box
                onClick={() => onPick && onPick(tp)}
                data-jai-new-type={tp.key}
                sx={{
                  cursor: 'pointer',
                  bgcolor: dark ? '#1E242E' : '#FFFFFF',
                  border: '1px solid', borderColor: dark ? '#343A45' : '#E8ECF2',
                  borderRadius: '16px',
                  boxShadow: dark ? 'none' : '0 1px 3px rgba(31,41,55,0.05)',
                  px: 2.5, py: 3,
                  display: 'flex', flexDirection: 'column', alignItems: 'center',
                  textAlign: 'center',
                  transition: 'all 0.2s ease',
                  '&:hover': {
                    borderColor: 'primary.main',
                    transform: 'translateY(-2px)',
                    boxShadow: dark ? 'none' : '0 10px 22px rgba(255,102,51,0.1)',
                    '& .folder-big': { transform: 'scale(1.06)' },
                  },
                }}
              >
                {renderCover(tp, 68, 56, '12px')}
                {/* 标题：窄卡片放不下长名字（如「示例: 客户 Onboarding 自动提醒」）→ 最多两行自动换行，
                    并用 minHeight 占住两行高度，卡片网格里每张卡的标题/标签/描述起始线仍对齐 */}
                <Typography
                  sx={{
                    mt: 1.75, fontWeight: 700, fontSize: 15.5, lineHeight: 1.4,
                    minHeight: '2.8em', width: '100%', ...ellipsisSx(2),
                  }}
                >
                  {tp.name}
                </Typography>
                {/* 工作形态标签：项目开发 / 单次任务 / 知识问答（服务端 flow 字段；未知形态不显示，不外露空框） */}
                <FlowChip flow={tp.flow} sx={{ mt: 1 }} />
                {/* 描述固定两行高度：超出省略、不足占位，卡片等高（全文见 hover 浮窗） */}
                <Typography
                  variant="body2"
                  sx={{
                    mt: 0.75, fontSize: 12.5, lineHeight: 1.65, minHeight: 42,
                    color: dark ? '#8A93A0' : '#A5ADB8', ...ellipsisSx(2),
                  }}
                >
                  {tp.desc}
                </Typography>
              </Box>
            );

            // 没配描述就不挂浮窗（空浮窗比没有更糟）；key 挂最外层，避免 React 列表 key 警告
            return (
              <React.Fragment key={tp.key}>
                {tp.desc ? <Tooltip title={tp.desc} {...tipProps}>{card}</Tooltip> : card}
              </React.Fragment>
            );
        }}
      />
    </Box>
  );
}
