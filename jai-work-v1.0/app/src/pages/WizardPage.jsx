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

export default function WizardPage({ onStart }) {
  const [meta, setMeta] = useState(null);       // { appTypes, templates }
  const [step, setStep] = useState(1);
  const [type, setType] = useState(null);
  const [template, setTemplate] = useState(null);
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [nickname, setNickname] = useState('朋友');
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
      nickname: nickname.trim() || '朋友',
    });
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 第 1 步：应用类型 */}
      {step === 1 && (
        <>
          <StepTitle title="你要做一个什么样的东西？" desc="选一个最像的就行，选完随时可以改" />
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mt: 2 }}>
            {meta.appTypes.map((t) => (
              <Card key={t.key} sx={{ flex: 1 }}>
                <CardActionArea
                  onClick={() => { setType(t); setStep(2); }}
                  sx={{ p: 2, height: '100%' }}
                >
                  <CardContent>
                    <Typography variant="h5" sx={{ mb: 1 }}>{t.emoji}</Typography>
                    <Typography variant="h6">{t.name}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                      {t.desc}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                      例子：{t.examples}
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
          <StepTitle title={`${type.emoji} ${type.name} · 有没有对口的模板？`} desc="选了能省事；不选我们就从零聊（可跳过）" />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2 }}>
            {templates.map((t) => (
              <Chip
                key={t.id}
                label={t.name}
                clickable
                color={template?.id === t.id ? 'primary' : 'default'}
                variant={template?.id === t.id ? 'filled' : 'outlined'}
                onClick={() => setTemplate(t)}
                sx={{ py: 2.5, px: 1, fontSize: 15 }}
              />
            ))}
            <Chip
              label="不需要模板，直接聊"
              clickable
              variant="outlined"
              onClick={() => setTemplate(null)}
              sx={{ py: 2.5, px: 1, fontSize: 15 }}
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
            <Button variant="text" onClick={() => setStep(1)}>← 上一步</Button>
            <Button variant="contained" onClick={() => setStep(3)}>下一步</Button>
          </Box>
        </>
      )}

      {/* 第 3 步：起名 + 一句话描述 */}
      {step === 3 && (
        <>
          <StepTitle title="给这个东西起个名字" desc="就是以后你看到它的名字，比如「瑜伽馆预约」" />
          <Stack spacing={2} sx={{ mt: 2 }}>
            <TextField
              label="名字"
              placeholder="例如：瑜伽馆预约"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              fullWidth
            />
            <TextField
              label="一句话描述（可选）"
              placeholder="用一句话说说你想做什么，比如：帮我的瑜伽馆做个在线预约，顾客能选课选时间"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              fullWidth
              multiline
              minRows={2}
            />
            <TextField
              label="怎么称呼你？"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              fullWidth
              size="small"
              sx={{ maxWidth: 300 }}
            />
          </Stack>
          <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
            <Button variant="text" onClick={() => setStep(2)}>← 上一步</Button>
            <Button variant="contained" size="large" disabled={!canStart} onClick={start}>
              开始和 AI 聊需求 →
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
