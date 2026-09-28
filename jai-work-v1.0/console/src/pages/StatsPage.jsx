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

const STATUS_LABEL = {
  DELIVERED: '已交付', READY_FOR_REVIEW: '待验收', BUILDING: '开发中',
  TESTING: '测试中', PACKAGING: '打包中', FAILED: '失败', STOPPED: '已停止',
  DRAFTING: '需求中', PRD_READY: '已出方案', UNKNOWN: '未知',
};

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
  const t = s.totals;
  const maxDay = Math.max(1, ...s.daily.map((d) => d.count));
  const failTotal = Object.values(s.statusCount).reduce((a, b) => a + b, 0) || 1;

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {/* 页面标题在 App 顶栏，此处不再重复 */}

      {/* 概览卡片 */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={6} md={3}>
          <StatCard icon={<PeopleOutlineIcon />} label="注册用户" value={t.users}
            sub={`活跃 ${t.activeUsers}`} color="primary" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<AppsIcon />} label="总任务数" value={t.tasks}
            sub={`运行中 ${t.running}`} color="secondary" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<CheckCircleOutlineIcon />} label="成功交付" value={t.delivered + t.waiting}
            sub={`待验收 ${t.waiting}`} color="success" />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={<ErrorOutlineIcon />} label="失败任务" value={t.failed}
            sub={`成功率 ${t.successRate}%`} color="error" />
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        {/* 近 14 天任务趋势 */}
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>近 14 天任务趋势</Typography>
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
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>失败原因分布</Typography>
            {s.failReasons.length === 0 && (
              <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>暂无失败任务 🎉</Typography>
            )}
            {s.failReasons.map((f) => (
              <Box key={f.reason} sx={{ mb: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.3 }}>
                  <Typography variant="body2" sx={{ fontSize: 13, maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {f.reason}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">{f.count} 次</Typography>
                </Stack>
                <LinearProgress variant="determinate" value={(f.count / t.failed) * 100}
                  color="error" sx={{ height: 5, borderRadius: 3 }} />
              </Box>
            ))}
          </Paper>
        </Grid>

        {/* 任务状态分布 */}
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>任务状态分布</Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {Object.entries(s.statusCount).map(([st, cnt]) => (
                <Chip key={st} label={`${STATUS_LABEL[st] || st} ${cnt}`}
                  color={st === 'FAILED' ? 'error' : st === 'DELIVERED' ? 'success' : 'default'}
                  variant={st === 'FAILED' || st === 'DELIVERED' ? 'filled' : 'outlined'} />
              ))}
            </Stack>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>按应用类型</Typography>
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
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>健康度概览</Typography>
            <Box sx={{ display: 'flex', height: 22, borderRadius: 2, overflow: 'hidden', mb: 1.5 }}>
              <Box sx={{ flexGrow: t.failed, bgcolor: '#DC2626' }} />
              <Box sx={{ flexGrow: t.running + t.waiting, bgcolor: '#F59E0B' }} />
              <Box sx={{ flexGrow: t.delivered, bgcolor: '#15803D' }} />
            </Box>
            <Stack spacing={0.5}>
              <Chip size="small" icon={<CheckCircleOutlineIcon />} label={`成功 ${t.delivered}（${Math.round((t.delivered / failTotal) * 100)}%）`} color="success" variant="outlined" />
              <Chip size="small" icon={<ErrorOutlineIcon />} label={`失败 ${t.failed}（${Math.round((t.failed / failTotal) * 100)}%）`} color="error" variant="outlined" />
            </Stack>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
