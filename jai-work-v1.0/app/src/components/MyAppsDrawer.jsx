import React, { useState, useEffect, useCallback } from 'react';
import {
  Drawer, Box, Typography, List, ListItem, ListItemText, Chip,
  Button, CircularProgress, Alert, IconButton, Stack,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import { api } from '../api';
import { useT } from '../i18n';

const STATUS_KEY = {
  BUILDING: 'st_building', TESTING: 'st_testing', PACKAGING: 'st_packaging',
  READY_FOR_REVIEW: 'st_review', DELIVERED: 'st_delivered', FAILED: 'st_failed', STOPPED: 'st_stopped',
};

export default function MyAppsDrawer({ open, onClose }) {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setRows(null);
    setError('');
    try {
      const d = await api.myTasks();
      setRows(d.tasks || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { if (open) load(); }, [open, load]);

  // 下载项目文件（压缩包）：带 token 取 blob 后浏览器保存
  const downloadPkg = async (row) => {
    setError('');
    try {
      await api.downloadBuild(row.taskId, row.packageName || undefined);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: 460 } }}>
      <Box sx={{ p: 2.5 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('my_apps')}</Typography>
          <IconButton onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('apps_hint')}
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!rows && !error && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={22} /></Box>}
        {rows && rows.length === 0 && (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            {t('apps_empty')}
          </Typography>
        )}
        <List>
          {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（同 TasksPage 白屏根因） */}
          {rows && rows.map((row) => (
            <ListItem key={row.taskId} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, mb: 1, alignItems: 'flex-start' }}>
              <ListItemText
                primary={<Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontWeight: 600 }}>{row.projectName}</Typography>
                  <Chip size="small" label={STATUS_KEY[row.status] ? t(STATUS_KEY[row.status]) : row.status} variant="outlined" color={row.status === 'FAILED' ? 'error' : 'default'} />
                </Box>}
                secondary={
                  <Box sx={{ mt: 0.5 }}>
                    <Typography variant="caption" display="block" color="text.secondary">
                      {row.createdAt ? new Date(row.createdAt).toLocaleString('zh-CN') : ''}
                    </Typography>
                    {row.error && <Typography variant="caption" color="error">{row.error}</Typography>}
                    <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                      {row.previewUrl && (
                        <Button size="small" variant="outlined" href={row.previewUrl} target="_blank">{t('apps_preview')}</Button>
                      )}
                      {row.packageName && (
                        <Button size="small" variant="outlined" startIcon={<DownloadRounded />}
                          onClick={() => downloadPkg(row)}>
                          {t('apps_pkg')}
                        </Button>
                      )}
                    </Stack>
                  </Box>
                }
              />
            </ListItem>
          ))}
        </List>
      </Box>
    </Drawer>
  );
}
