import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Typography, Stack, Card, CardContent, Chip, Alert, CircularProgress, Button,
} from '@mui/material';
import TuneIcon from '@mui/icons-material/Tune';
import { api } from '../api';
import MenuConfigDialog from '../components/MenuConfigDialog';
import { useT } from '../i18n';

const TYPE_META = {
  site: { nameKey: 'tpl_site', descKey: 'tpl_site_desc', color: 'primary' },
  content: { nameKey: 'tpl_content', descKey: 'tpl_content_desc', color: 'secondary' },
  form: { nameKey: 'tpl_form', descKey: 'tpl_form_desc', color: 'warning' },
};

export default function TemplatesPage({ menuSettings, onMenuSaved }) {
  const t = useT();
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    api.listTemplates()
      .then((d) => setTemplates(d.templates || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Box sx={{ height: '100%', overflowY: 'auto' }}>
      {/* 页面说明在 App 顶栏副标题，此处不再重复 */}
      {/* 工具行规范：左=主操作（菜单配置入口），右=辅助 */}
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setMenuOpen(true)}>
          {t('templates_btn_menu')}
        </Button>
      </Stack>
      <MenuConfigDialog
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        settings={menuSettings}
        onSaved={onMenuSaved}
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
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
