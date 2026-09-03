import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Stack, Card, CardContent, Chip, Alert, CircularProgress,
} from '@mui/material';
import { api } from '../api';

const TYPE_META = {
  site: { name: '官网 / 落地页', desc: '给人看的门面：介绍产品、服务、联系方式', color: 'primary' },
  content: { name: '信息展示站', desc: '内容多的站点：分类、列表、详情', color: 'secondary' },
  form: { name: '表单收集站', desc: '填表收集：联系 / 报名 / 订阅', color: 'warning' },
};

export default function TemplatesPage() {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listTemplates()
      .then((d) => setTemplates(d.templates || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>模板库</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        用户端可生成的站点模板（当前只读展示，增删改后置）
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
      <Stack spacing={2}>
        {templates.map((t) => {
          const meta = TYPE_META[t.key] || { name: t.key, desc: '模板', color: 'default' };
          return (
            <Card key={t.key} variant="outlined">
              <CardContent>
                <Stack direction="row" alignItems="center" spacing={1.5}>
                  <Chip label={meta.name} color={meta.color} />
                  <Typography variant="body2" color="text.secondary">{meta.desc}</Typography>
                </Stack>
                <Typography variant="body2" sx={{ mt: 1.5 }}>
                  页面结构（{t.pages.length} 页）：
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 0.5 }}>
                  {t.pages.map((p) => (
                    <Chip key={p} size="small" variant="outlined" label={p} />
                  ))}
                </Stack>
              </CardContent>
            </Card>
          );
        })}
        {!loading && templates.length === 0 && (
          <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            暂无模板
          </Paper>
        )}
      </Stack>
    </Box>
  );
}
