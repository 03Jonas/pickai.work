import React, { useState, useEffect, useCallback } from 'react';
import {
  Drawer, Box, Typography, List, ListItem, ListItemText, Chip,
  Button, CircularProgress, Alert, IconButton, Stack,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { api } from '../api';

const STATUS_LABEL = {
  BUILDING: '开发中', TESTING: '测试中', PACKAGING: '打包中',
  READY_FOR_REVIEW: '待验收', DELIVERED: '已交付', FAILED: '失败', STOPPED: '已停止',
};

export default function MyAppsDrawer({ open, onClose }) {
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

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: 460 } }}>
      <Box sx={{ p: 2.5 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>我的应用</Typography>
          <IconButton onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          登录后做的项目都会出现在这里
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!rows && !error && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={22} /></Box>}
        {rows && rows.length === 0 && (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            还没有项目——去做第一个吧
          </Typography>
        )}
        <List>
          {rows && rows.map((t) => (
            <ListItem key={t.taskId} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, mb: 1, alignItems: 'flex-start' }}>
              <ListItemText
                primary={<Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontWeight: 600 }}>{t.projectName}</Typography>
                  <Chip size="small" label={STATUS_LABEL[t.status] || t.status} variant="outlined" color={t.status === 'FAILED' ? 'error' : 'default'} />
                </Box>}
                secondary={
                  <Box sx={{ mt: 0.5 }}>
                    <Typography variant="caption" display="block" color="text.secondary">
                      {t.createdAt ? new Date(t.createdAt).toLocaleString('zh-CN') : ''}
                    </Typography>
                    {t.error && <Typography variant="caption" color="error">{t.error}</Typography>}
                    <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                      {t.previewUrl && (
                        <Button size="small" variant="outlined" href={t.previewUrl} target="_blank">在线预览</Button>
                      )}
                      {t.packagePath && (
                        <Button size="small" variant="outlined" href="#"
                          onClick={(e) => { e.preventDefault(); alert(`交付包位置：\n${t.packagePath}`); }}>
                          查看交付包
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
