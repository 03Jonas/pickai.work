/**
 * JAI-work · S1.1 前端 · A1 新项目向导
 * 三步：① 应用类型（3 类卡片）② 行业模板（可跳过）③ 起名 + 一句话描述
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Card, CardActionArea, CardContent, Typography, Button, TextField,
  Chip, Stack, Alert, CircularProgress,
} from '@mui/material';
import { api } from '../api';
import { useT } from '../i18n';

export default function WizardPage({ onStart }) {
  const t = useT();
  const [meta, setMeta] = useState(null);       // { appTypes, templates }
  const [step, setStep] = useState(1);
  const [type, setType] = useState(null);
  const [template, setTemplate] = useState(null);
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => setError(e.message));
  }, []);

  if (!meta) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
        <CircularProgress />
      </Box>
    );
  }

  const templates = meta.templates[type?.key] || [];
  const canStart = step === 3 && projectName.trim().length > 0;

  const start = () => {
    if (!canStart) return;
    onStart({
      type: type.key,
      typeName: type.type_name,
      template_id: template ? template.id : null,
      project_name: projectName.trim(),
      description: description.trim(),
      nickname: nickname.trim() || t('w_default_nick'),
    });
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 第 1 步：应用类型 */}
      {step === 1 && (
        <>
          <StepTitle title={t('w_s1_title')} desc={t('w_s1_desc')} />
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mt: 2 }}>
            {meta.appTypes.map((tp) => (
              <Card key={tp.key} sx={{ flex: 1 }}>
                <CardActionArea
                  onClick={() => { setType(tp); setStep(2); }}
                  sx={{ p: 2, height: '100%' }}
                >
                  <CardContent>
                    <Typography variant="h5" sx={{ mb: 1 }}>{tp.emoji}</Typography>
                    <Typography variant="h6">{tp.name}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                      {tp.desc}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                      {t('w_example', { examples: tp.examples })}
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            ))}
          </Stack>
        </>
      )}

      {/* 第 2 步：行业模板（可跳过） */}
      {step === 2 && (
        <>
          <StepTitle title={t('w_s2_title', { emoji: type.emoji, name: type.name })} desc={t('w_s2_desc')} />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2 }}>
            {templates.map((tp) => (
              <Chip
                key={tp.id}
                label={tp.name}
                clickable
                color={template?.id === tp.id ? 'primary' : 'default'}
                variant={template?.id === tp.id ? 'filled' : 'outlined'}
                onClick={() => setTemplate(tp)}
                sx={{ py: 2.5, px: 1, fontSize: 15 }}
              />
            ))}
            <Chip
              label={t('w_no_tpl')}
              clickable
              variant="outlined"
              onClick={() => setTemplate(null)}
              sx={{ py: 2.5, px: 1, fontSize: 15 }}
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
            <Button variant="text" onClick={() => setStep(1)}>{t('w_back')}</Button>
            <Button variant="contained" onClick={() => setStep(3)}>{t('w_next')}</Button>
          </Box>
        </>
      )}

      {/* 第 3 步：起名 + 一句话描述 */}
      {step === 3 && (
        <>
          <StepTitle title={t('w_s3_title')} desc={t('w_s3_desc')} />
          <Stack spacing={2} sx={{ mt: 2 }}>
            <TextField
              label={t('w_f_name')}
              placeholder={t('w_f_name_ph')}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              fullWidth
            />
            <TextField
              label={t('w_f_desc')}
              placeholder={t('w_f_desc_ph')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              fullWidth
              multiline
              minRows={2}
            />
            <TextField
              label={t('w_f_nickname')}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              fullWidth
              size="small"
              sx={{ maxWidth: 300 }}
            />
          </Stack>
          <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
            <Button variant="text" onClick={() => setStep(2)}>{t('w_back')}</Button>
            <Button variant="contained" size="large" disabled={!canStart} onClick={start}>
              {t('w_start')}
            </Button>
          </Box>
        </>
      )}
    </Box>
  );
}

function StepTitle({ title, desc }) {
  return (
    <Box>
      <Typography variant="h5">{title}</Typography>
      {desc && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{desc}</Typography>}
    </Box>
  );
}
