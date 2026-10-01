import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Stack, Card, CardContent, Chip, Alert, CircularProgress,
} from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../api';
import { useT } from '../i18n';

const TYPE_META = {
  site: { nameKey: 'tpl_site', descKey: 'tpl_site_desc', color: 'primary' },
  content: { nameKey: 'tpl_content', descKey: 'tpl_content_desc', color: 'secondary' },
  form: { nameKey: 'tpl_form', descKey: 'tpl_form_desc', color: 'warning' },
};

export default function TemplatesPage() {
  const t = useT();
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
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 2026-10-02：原「行业模板」体系已废弃 —— 具体场景改由「工作流」承载（见 06 任务表） */}
      <Alert severity="info" icon={<InfoOutlinedIcon />} sx={{ mb: 2 }}>
        {t('ind_deprecated')}
      </Alert>

      {loading && <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
      <Stack spacing={2}>
        {templates.map((tpl) => {
          const meta = TYPE_META[tpl.key] || { nameKey: null, descKey: null, color: 'default' };
          const name = meta.nameKey ? t(meta.nameKey) : tpl.key;
          const desc = meta.descKey ? t(meta.descKey) : t('tpl_fallback');
          return (
            <Card key={tpl.key} variant="outlined">
              <CardContent>
                <Stack direction="row" alignItems="center" spacing={1.5}>
                  <Chip label={name} color={meta.color} />
                  <Typography variant="body2" color="text.secondary">{desc}</Typography>
                </Stack>
                <Typography variant="body2" sx={{ mt: 1.5 }}>
                  {t('tpl_pages_n', { n: tpl.pages.length })}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 0.5 }}>
                  {tpl.pages.map((p) => (
                    <Chip key={p} size="small" variant="outlined" label={p} />
                  ))}
                </Stack>
              </CardContent>
            </Card>
          );
        })}
        {!loading && templates.length === 0 && (
          <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            {t('tpl_empty')}
          </Paper>
        )}
      </Stack>

    </Box>
  );
}
