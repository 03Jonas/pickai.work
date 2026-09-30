/**
 * JAI-work · 登录后首页 · 项目列表
 * 第一张卡片固定为「创建项目」入口 → 跳向导（今天想做点什么？）；其余为用户项目卡片（名称 + 描述）。
 * 卡片样式沿用 WizardPage 第 1 步的应用类型卡片（白卡 / 圆角 / hover 上浮）。
 */
import React, { useEffect, useState } from 'react';
import { Box, Typography, useTheme } from '@mui/material';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, ellipsisSx } from '../components/ui';

export default function HomePage({ onCreate, onOpenProject, guest = false }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [rows, setRows] = useState(null);   // null=加载中
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api.myTasks()
      .then((d) => { if (alive) setRows(d.tasks || []); })
      // 游客（无 token）请求必然 401：静默按空列表处理，不弹红条；已登录用户才提示，
      // 且必须存 message 字符串（存 Error 对象会崩渲染）
      .catch((e) => { if (alive) { setRows([]); setError(guest ? null : (e?.message || String(e))); } });
    return () => { alive = false; };
  }, []);

  if (!rows) {
    return (
      <Box sx={{ maxWidth: 900, mx: 'auto' }}>
        <ErrorAlert error={error} />
        <PageLoading />
      </Box>
    );
  }

  const cardSx = {
    cursor: 'pointer',
    bgcolor: dark ? '#1E242E' : '#FFFFFF',
    border: '1px solid', borderColor: dark ? '#343A45' : '#E8ECF2',
    borderRadius: '14px',
    boxShadow: dark ? 'none' : '0 1px 3px rgba(31,41,55,0.05)',
    px: 2.5, py: 3.5,
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    textAlign: 'center',
    transition: 'all 0.2s ease',
    '&:hover': {
      borderColor: 'primary.main',
      transform: 'translateY(-2px)',
      boxShadow: dark ? 'none' : '0 10px 22px rgba(255,102,51,0.1)',
      '& .card-icon': { transform: 'scale(1.06)' },
    },
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <ErrorAlert error={error} />

      <Box>
        <Typography variant="h5">{t('home_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t('home_desc')}</Typography>
      </Box>

      <Box sx={{ mt: 3, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 3 }}>
        {/* 第一张卡片固定：创建项目入口（游客也放行，进向导看到功能后再由向导页拦登录） */}
        <Box onClick={onCreate} sx={cardSx}>
          <AddCircleOutlineRoundedIcon
            className="card-icon" color="primary"
            sx={{ fontSize: 60, transition: 'transform 0.2s ease' }}
          />
          <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>
            {t('home_create')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.7 }}>
            {t('home_create_desc')}
          </Typography>
        </Box>

        {/* 项目卡片：名称 + 描述（点击进入项目，可继续迭代）；描述超 2 行截断显示 … */}
        {rows.map((p) => (
          <Box key={p.taskId} onClick={() => onOpenProject && onOpenProject(p)} sx={cardSx}>
            <FolderOutlinedIcon
              className="card-icon" sx={{
                fontSize: 60, transition: 'transform 0.2s ease',
                color: dark ? '#FF7A3D' : '#F5A623',
              }}
            />
            <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16, width: '100%', ...ellipsisSx(1) }}>
              {p.projectName}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.7, width: '100%', ...ellipsisSx(2) }}>
              {p.description || t('home_no_desc')}
            </Typography>
            <Typography variant="caption" sx={{ mt: 'auto', pt: 1.5, color: 'primary.main', fontWeight: 600 }}>
              {t('home_open_hint')}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
