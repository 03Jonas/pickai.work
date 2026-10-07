/**
 * JAI-work · 工作流卡片网格（新建项目时「选一个工作流」）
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
 */
import React from 'react';
import { Box, Typography, Chip, Tooltip, useTheme } from '@mui/material';
import { useT } from '../i18n';
import { ellipsisSx } from './ui';

/**
 * 工作形态 → i18n 键（静态映射表，勿写 `t('flow_' + k)` 这类拼接）。
 * 三档：full 项目开发 / result 单次任务 / answer 知识问答，见 13-可配置工作流框架 §2.1。
 * 形态由服务端 `appTypes[].flow` 下发（build.flowOf(mode)），用户端不自行推断。
 */
const FLOW_KEY = { full: 'flow_full', result: 'flow_result', answer: 'flow_answer' };
/** 标签配色与各形态外壳的主色一致：项目型=品牌橙 / 单次任务=信息蓝 / 问答=青绿 */
const FLOW_COLOR = { full: 'primary', result: 'info', answer: 'secondary' };

export default function WorkflowCards({ types = [], onPick }) {
  const dark = useTheme().palette.mode === 'dark';
  const t = useT();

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
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)' } }}>
      {types.map((tp) => {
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
            {tp.cover ? (
              <Box
                className="folder-big" component="img" src={tp.cover} alt={tp.name}
                sx={{ width: 68, height: 56, objectFit: 'cover', borderRadius: '12px', transition: 'transform 0.2s ease' }}
              />
            ) : (
              <Box className="folder-big" component="svg" viewBox="0 0 64 52"
                sx={{ width: 68, height: 56, transition: 'transform 0.2s ease' }}>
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
            )}
            <Typography sx={{ mt: 1.75, fontWeight: 700, fontSize: 15.5, lineHeight: 1.4 }} noWrap>
              {tp.name}
            </Typography>
            {/* 工作形态标签：项目开发 / 单次任务 / 知识问答（服务端 flow 字段；未知形态不显示，不外露空框） */}
            {FLOW_KEY[tp.flow] && (
              <Chip
                size="small"
                variant="outlined"
                color={FLOW_COLOR[tp.flow]}
                label={t(FLOW_KEY[tp.flow])}
                sx={{
                  mt: 1, height: 20, fontSize: 11, fontWeight: 600, flexShrink: 0,
                  maxWidth: '100%',   // 窄卡片 + 长语种（如 fr「Questions-réponses」）→ 不许把卡片撑破
                  '& .MuiChip-label': { px: 0.875, overflow: 'hidden', textOverflow: 'ellipsis' },
                }}
              />
            )}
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
      })}
    </Box>
  );
}
