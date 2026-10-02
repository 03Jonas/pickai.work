import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Grid, CircularProgress,
  LinearProgress, Stack, Tooltip, useTheme,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import { api } from '../api';
import { useT } from '../i18n';

// 状态 → i18n key（READY_FOR_REVIEW 对应 st_review，与默认推导不一致）
const STATUS_I18N = { READY_FOR_REVIEW: 'st_review' };
const statusKey = (s) => STATUS_I18N[s] || `st_${String(s || 'unknown').toLowerCase()}`;

// 状态构成条的展示顺序（未出现的状态不占位，未列出的状态追加在后）
const STATUS_ORDER = ['DELIVERED', 'READY_FOR_REVIEW', 'STOPPED', 'FAILED'];

/** 成功率圆环 */
function RateRing({ value, label, track }) {
  const theme = useTheme();
  const R = 31;
  const C = 2 * Math.PI * R;
  const v = Math.max(0, Math.min(100, value || 0));
  const arc = (v / 100) * C;
  return (
    <Box sx={{ position: 'relative', width: 78, height: 78, flex: 'none' }}>
      <Box component="svg" viewBox="0 0 78 78" sx={{ width: 78, height: 78, display: 'block' }}>
        <circle cx="39" cy="39" r={R} fill="none" stroke={track} strokeWidth="9" />
        {v > 0 && (
          <circle cx="39" cy="39" r={R} fill="none" stroke={theme.palette.primary.main}
            strokeWidth="9" strokeLinecap="round"
            strokeDasharray={`${arc} ${C - arc}`} transform="rotate(-90 39 39)" />
        )}
      </Box>
      <Box sx={{
        position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
      }}>
        <Typography sx={{ fontSize: 16, fontWeight: 700, lineHeight: 1.15 }}>{v}%</Typography>
        <Typography sx={{ fontSize: 10, color: 'text.secondary', lineHeight: 1.2 }}>{label}</Typography>
      </Box>
    </Box>
  );
}

/**
 * 失败原因归并（仅展示层，不改后端统计口径）：
 * 后端按原始文案分组，同一类原因会因「（已修复 3 轮）：」前缀、以及 40 字截断点不同
 * 而裂成多条。此处剥离前缀取正文，再按「、」首段归并，合并后取组内最长的正文展示。
 */
function mergeReasons(list) {
  const groups = new Map();
  for (const f of list || []) {
    const raw = String(f.reason || '');
    const body = raw.replace(/^（[^）]*）：\s*/, '').trim() || raw;
    const key = body.split('、')[0].trim() || body;
    const hit = groups.get(key);
    if (hit) {
      hit.count += f.count;
      if (body.length > hit.reason.length) hit.reason = body;
    } else {
      groups.set(key, { reason: body, count: f.count });
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 6);
}

/** 右侧小指标 */
function MiniStat({ value, label }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 17, fontWeight: 700, lineHeight: 1.2 }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Box>
  );
}

export default function StatsPage() {
  const t = useT();
  const theme = useTheme();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.stats()
      .then((d) => setS(d.stats))
      .catch((err) => setError(err.message));
  }, []);

  if (!s && !error) {
    return <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress size={26} /></Box>;
  }
  if (error) return <ErrorAlert error={error} sx={{ mb: 0 }} />;

  const totals = s.totals;
  // 非活动态中性色（沿用本页既有取值）
  const track = theme.palette.mode === 'dark' ? '#33302A' : '#EEF0F6';
  const idle = 'action.disabledBackground';
  // 失败/成功取色均为工作台专用局部常量（不共用全局 success/error/rose）：
  // 失败 #FF6633（源自 theme.rose 浅色值，rose 仅本页消费）；成功 #33CCCC（全局 success 是别的页面的成功态，不动）。
  const rose = theme.palette.mode === 'dark' ? theme.palette.rose.main : '#FF6633';
  const okGreen = '#33CCCC';
  const days = s.daily.slice(-14);
  // 14 根柱时每格仅约 26px，柱间距收窄给柱子让位（7 天时维持原间距）
  const barGap = days.length > 10 ? 0.5 : 1;
  const maxDay = Math.max(1, ...days.map((d) => d.count));
  const reasons = mergeReasons(s.failReasons);
  const maxReason = reasons[0]?.count || 1;

  // 状态构成：按固定顺序排列，未出现的状态不占位
  const mix = [
    ...STATUS_ORDER.filter((k) => s.statusCount[k]),
    ...Object.keys(s.statusCount).filter((k) => !STATUS_ORDER.includes(k)),
  ].map((k) => ({ key: k, n: s.statusCount[k] }));
  const tone = (k) => {
    if (k === 'DELIVERED') return okGreen;
    if (k === 'FAILED') return rose;
    return idle;
  };

  const typeText = Object.entries(s.typeCount).map(([k, v]) => `${k} ${v}`).join(' · ');

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {/* 健康度总览：成功率 + 状态构成 + 关键指标 */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
        <RateRing value={totals.successRate} label={t('stats_ring_label')} track={track} />

        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
            <Typography variant="caption" color="text.secondary">{t('stats_mix_title')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('stats_mix_total', { n: totals.tasks })}</Typography>
          </Stack>
          <Box sx={{ display: 'flex', height: 11, borderRadius: '6px', overflow: 'hidden', bgcolor: track }}>
            {mix.map((m) => (
              <Box key={m.key} sx={{ flexGrow: m.n, bgcolor: tone(m.key) }} />
            ))}
          </Box>
          <Stack direction="row" sx={{ mt: 1, flexWrap: 'wrap', columnGap: 2, rowGap: 0.5 }}>
            {mix.map((m) => (
              <Stack key={m.key} direction="row" spacing={0.75} alignItems="center">
                <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: tone(m.key) }} />
                <Typography variant="caption" color="text.secondary">
                  {t(statusKey(m.key))}
                  <Box component="span" sx={{ color: 'text.primary', fontWeight: 600, ml: 0.5 }}>{m.n}</Box>
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Box>

        <Box sx={{
          display: 'grid', gridTemplateColumns: 'auto auto', gap: '14px 24px',
          pl: { xs: 0, md: 3 }, borderLeft: { xs: 0, md: '1px solid' }, borderColor: 'divider',
        }}>
          <MiniStat value={totals.tasks} label={t('stats_card_tasks')} />
          <MiniStat value={totals.running} label={t('stats_mini_running')} />
          <MiniStat value={totals.waiting} label={t('stats_mini_waiting')} />
          <MiniStat value={totals.users} label={t('stats_card_users')} />
        </Box>
      </Paper>

      <Grid container spacing={2}>
        {/* 近 7 天任务趋势 */}
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2 }}>{t('stats_trend')}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: barGap, height: 128 }}>
              {days.map((d) => (
                <Box key={d.day} sx={{
                  flex: 1, display: 'flex', flexDirection: 'column',
                  justifyContent: 'flex-end', alignItems: 'center', height: '100%',
                }}>
                  {d.count > 0 ? (
                    <>
                      <Typography sx={{ fontSize: 11, color: 'text.secondary', mb: 0.5 }}>{d.count}</Typography>
                      <Box sx={{
                        width: '100%', maxWidth: 40,
                        height: Math.max(6, Math.round((d.count / maxDay) * 108)),
                        bgcolor: 'primary.main', borderRadius: '4px 4px 0 0',
                      }} />
                    </>
                  ) : (
                    <Box sx={{ width: '100%', maxWidth: 40, height: 3, bgcolor: idle, borderRadius: '2px' }} />
                  )}
                </Box>
              ))}
            </Box>
            <Box sx={{ display: 'flex', gap: barGap, mt: 1 }}>
              {days.map((d, i) => (
                <Typography key={d.day} sx={{
                  flex: 1, textAlign: 'center', fontSize: 11, color: 'text.secondary', whiteSpace: 'nowrap',
                }}>
                  {/* 柱子多于 10 根时标签会重叠，从末尾起每隔一根显示（保证最新一天有标签） */}
                  {(days.length - 1 - i) % (days.length > 10 ? 2 : 1) === 0 ? d.day.slice(5) : ''}
                </Typography>
              ))}
            </Box>
          </Paper>
        </Grid>

        {/* 失败原因分布 */}
        <Grid item xs={12} md={5}>
          <Paper variant="outlined" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2 }}>{t('stats_fail_dist')}</Typography>
            {reasons.length === 0 && (
              <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{t('stats_fail_empty')}</Typography>
            )}
            {reasons.map((f) => (
              <Box key={f.reason} sx={{ mb: 2 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.5, gap: 1 }}>
                  <Tooltip title={f.reason} placement="top-start">
                    <Typography variant="body2" sx={{
                      fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {f.reason}
                    </Typography>
                  </Tooltip>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    {t('stats_times', { n: f.count })} · {Math.round((f.count / (totals.failed || 1)) * 100)}%
                  </Typography>
                </Stack>
                <LinearProgress variant="determinate" value={Math.round((f.count / maxReason) * 100)}
                  sx={{
                    height: 10, borderRadius: 5, bgcolor: track,
                    '& .MuiLinearProgress-bar': { bgcolor: rose },
                  }} />
              </Box>
            ))}
            <Box sx={{ flex: 1 }} />
            <Typography variant="caption" sx={{ display: 'block', mt: 2, color: 'text.disabled' }}>
              {t('stats_fail_total', { n: totals.failed })}
              {typeText ? ` · ${t('stats_by_type')} ${typeText}` : ''}
            </Typography>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
