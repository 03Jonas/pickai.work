import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Grid, Card, CardContent, Chip, Alert,
  CircularProgress, Stack, LinearProgress, Divider,
} from '@mui/material';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import AppsIcon from '@mui/icons-material/Apps';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { api } from '../api';
import { useT } from '../i18n';

const statusKey = (s) => `st_${String(s || 'unknown').toLowerCase()}`;

function StatCard({ icon, label, value, sub, color = 'primary' }) {
  return (
    <Card variant="outlined">
      <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <Box sx={(t) => ({
          width: 46, height: 46, borderRadius: 2, display: 'flex', alignItems: 'center',
          justifyContent: 'center',
          bgcolor: t.palette.mode === 'dark' ? '#2A261F' : '#F1F3FA',
          color: `${color}.main`,
        })}>
          {icon}
        </Box>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800, lineHeight: 1.2 }}>{value}</Typography>
          <Typography variant="body2" color="text.secondary">{label}{sub ? `（${sub}）` : ''}</Typography>
        </Box>
      </CardContent>
    </Card>
  );
}

export default function StatsPage() {
  const t = useT();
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
  if (error) return <Alert severity="error">{error}</Alert>;
  const totals = s.totals;
  const maxDay = Math.max(1, ...s.daily.map((d) => d.count));
  const failTotal = Object.values(s.statusCount).reduce((a, b) => a + b, 0) || 1;

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {/* 页面标题在 App 顶栏，此处不再重复 */}

      {/* 概览卡片 */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} md={3}>
          <StatCard icon={<PeopleOutlineIcon />} label={t('stats_card_users')} value={totals.users}
            sub={t('stats_active_n', { n: totals.activeUsers })} color="primary" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<AppsIcon />} label={t('stats_card_tasks')} value={totals.tasks}
            sub={t('stats_running_n', { n: totals.running })} color="secondary" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<CheckCircleOutlineIcon />} label={t('stats_card_success')} value={totals.delivered + totals.waiting}
            sub={t('stats_waiting_n', { n: totals.waiting })} color="success" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<ErrorOutlineIcon />} label={t('stats_card_failed')} value={totals.failed}
            sub={t('stats_success_rate', { n: totals.successRate })} color="error" />
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        {/* 近 14 天任务趋势 */}
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>{t('stats_trend')}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.5, height: 120 }}>
              {s.daily.map((d) => (
                <Box key={d.day} sx={{ flex: 1, textAlign: 'center' }}>
                  <Typography variant="caption" sx={{ fontSize: 10, color: d.count ? 'text.primary' : 'text.disabled' }}>
                    {d.count || ''}
                  </Typography>
                  <Box sx={(t) => ({
                    height: Math.max(3, (d.count / maxDay) * 72),
                    bgcolor: d.count ? 'primary.main' : (t.palette.mode === 'dark' ? '#33302A' : '#EEF0F6'),
                    borderRadius: '4px 4px 0 0', mt: 0.5,
                  })} />
                  <Typography variant="caption" sx={{ fontSize: 9, color: 'text.secondary' }}>
                    {d.day.slice(5)}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Paper>
        </Grid>

        {/* 失败原因分布 */}
        <Grid item xs={12} md={5}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>{t('stats_fail_dist')}</Typography>
            {s.failReasons.length === 0 && (
              <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{t('stats_fail_empty')}</Typography>
            )}
            {s.failReasons.map((f) => (
              <Box key={f.reason} sx={{ mb: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.3 }}>
                  <Typography variant="body2" sx={{ fontSize: 13, maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {f.reason}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">{t('stats_times', { n: f.count })}</Typography>
                </Stack>
                <LinearProgress variant="determinate" value={(f.count / totals.failed) * 100}
                  color="error" sx={{ height: 5, borderRadius: 3 }} />
              </Box>
            ))}
          </Paper>
        </Grid>

        {/* 任务状态分布 */}
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>{t('stats_status_dist')}</Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {Object.entries(s.statusCount).map(([st, cnt]) => (
                <Chip key={st} label={`${t(statusKey(st))} ${cnt}`}
                  color={st === 'FAILED' ? 'error' : st === 'DELIVERED' ? 'success' : 'default'}
                  variant={st === 'FAILED' || st === 'DELIVERED' ? 'filled' : 'outlined'} />
              ))}
            </Stack>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>{t('stats_by_type')}</Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {Object.entries(s.typeCount).map(([tp, cnt]) => (
                <Chip key={tp} size="small" label={`${tp} ${cnt}`} variant="outlined" />
              ))}
            </Stack>
          </Paper>
        </Grid>

        {/* 状态占比条 */}
        <Grid item xs={12} md={5}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>{t('stats_health')}</Typography>
            <Box sx={{ display: 'flex', height: 22, borderRadius: 2, overflow: 'hidden', mb: 1.5 }}>
              <Box sx={{ flexGrow: totals.failed, bgcolor: '#DC2626' }} />
              <Box sx={{ flexGrow: totals.running + totals.waiting, bgcolor: '#F59E0B' }} />
              <Box sx={{ flexGrow: totals.delivered, bgcolor: '#15803D' }} />
            </Box>
            <Stack spacing={0.5}>
              <Chip size="small" icon={<CheckCircleOutlineIcon />} label={t('stats_success_n', { n: totals.delivered, p: Math.round((totals.delivered / failTotal) * 100) })} color="success" variant="outlined" />
              <Chip size="small" icon={<ErrorOutlineIcon />} label={t('stats_failed_n', { n: totals.failed, p: Math.round((totals.failed / failTotal) * 100) })} color="error" variant="outlined" />
            </Stack>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
