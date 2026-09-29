/**
 * JAI-work · S1.1 前端 · A1 新项目向导
 * 三步：① 应用类型（3 类卡片）② 行业模板（可跳过）③ 起名 + 一句话描述
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Card, CardActionArea, CardContent, Typography, Button, TextField,
  Chip, Stack, Alert, CircularProgress, useTheme, alpha, Paper,
} from '@mui/material';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '../api';
import { useT } from '../i18n';

export default function WizardPage({ onStart }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [meta, setMeta] = useState(null);       // { appTypes, templates }
  const [step, setStep] = useState(1);
  const [type, setType] = useState(null);
  const [template, setTemplate] = useState(null);
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState(null);
  const [doc, setDoc] = useState(null);        // 上传文档解析结果 {name, chars, text, truncated}
  const [docBusy, setDocBusy] = useState(false);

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
      // 上传文档：抽取文本随会话携带（doc 类型）
      ...(type.key === 'doc' && doc ? { docText: doc.text, docName: doc.name } : {}),
    });
  };

  // 卡片点击路由：doc → 上传步；有模板 → 模板步；无模板（chat）直接起名
  const pickType = (tp) => {
    setType(tp);
    if ((meta.templates[tp.key] || []).length > 0) setStep(2);
    else setStep(tp.key === 'doc' ? 2 : 3);
  };

  // 文件选择 → base64 → 服务端解析
  const pickDocFile = (file) => {
    if (!file || docBusy) return;
    setDocBusy(true);
    setError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const b64 = String(reader.result || '').split(',')[1] || '';
        const r = await api.parseDoc(file.name, b64);
        if (!r.ok) throw new Error(r.error || '解析失败');
        setDoc({ name: file.name, chars: r.chars, text: r.text, truncated: r.truncated });
      } catch (e) {
        setError(e.message);
        setDoc(null);
      } finally {
        setDocBusy(false);
      }
    };
    reader.onerror = () => { setDocBusy(false); setError('文件读取失败'); };
    reader.readAsDataURL(file);
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* 第 1 步：应用类型 */}
      {step === 1 && (
        <>
          <StepTitle title={t('w_s1_title')} desc={t('w_s1_desc')} />
          <Box sx={{ mt: 3, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 3 }}>
            {meta.appTypes.map((tp) => (
              <Card
                key={tp.key}
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  borderRadius: '12px',
                  border: '1px solid',
                  borderColor: dark ? '#343A45' : '#E8ECF2',
                  boxShadow: 'none',
                  transition: 'all 0.2s ease',
                  overflow: 'hidden',
                  '&:hover': {
                    borderColor: 'primary.main',
                    transform: 'translateY(-2px)',
                    boxShadow: dark ? 'none' : '0 8px 20px rgba(31,41,55,0.07)',
                  },
                }}
              >
                <CardActionArea onClick={() => pickType(tp)} sx={{ flexGrow: 1, p: 2.5 }}>
                  <CardContent sx={{ p: 0 }}>
                    <Box
                      sx={{
                        width: 40, height: 40, borderRadius: '10px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        bgcolor: dark ? 'rgba(255,102,51,0.16)' : '#FFF1EB',
                      }}
                    >
                      <Box component="span" sx={{ fontSize: 22, lineHeight: 1 }}>{tp.emoji}</Box>
                    </Box>
                    <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>
                      {tp.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.7 }}>
                      {tp.desc}
                    </Typography>
                    <Box
                      sx={{
                        mt: 1.5, display: 'inline-flex', px: 1.25, py: 0.5,
                        borderRadius: '999px',
                        bgcolor: dark ? 'rgba(255,102,51,0.12)' : '#FFF1EB',
                      }}
                    >
                      <Typography
                        variant="caption"
                        sx={{ fontSize: 12, color: dark ? '#FFB598' : '#B23A12' }}
                      >
                        {t('w_example', { examples: tp.examples })}
                      </Typography>
                    </Box>
                  </CardContent>
                </CardActionArea>
                <Box
                  sx={{
                    display: 'flex', alignItems: 'center', gap: 0.75,
                    px: 2.5, py: 1.25,
                    borderTop: '1px solid', borderColor: 'divider',
                  }}
                >
                  <ArrowForwardRoundedIcon sx={{ fontSize: 14, color: 'primary.main' }} />
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 12 }}>
                    {t('w_next')}
                  </Typography>
                </Box>
              </Card>
            ))}
          </Box>
        </>
      )}

      {/* 第 2 步 A：上传文档（doc 入口专用） */}
      {step === 2 && type?.key === 'doc' && (
        <StepCard>
          <StepTitle title={t('w_doc_title')} desc={t('w_doc_desc')} />
          <input
            type="file"
            accept=".md,.markdown,.txt,.docx,.pdf,.xlsx,.xls"
            style={{ display: 'none' }}
            id="wizard-doc-input"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) pickDocFile(f); e.target.value = ''; }}
          />
          <Box
            onClick={() => !docBusy && document.getElementById('wizard-doc-input')?.click()}
            sx={{
              mt: 3, p: 5, textAlign: 'center', cursor: docBusy ? 'wait' : 'pointer',
              border: '1.5px dashed', borderColor: docBusy ? 'divider' : 'primary.main',
              borderRadius: '12px', bgcolor: dark ? 'rgba(255,102,51,0.05)' : '#FFF8F5',
              transition: 'all 0.2s ease',
              '&:hover': { bgcolor: dark ? 'rgba(255,102,51,0.1)' : '#FFF1EB' },
            }}
          >
            {docBusy ? (
              <>
                <CircularProgress size={28} sx={{ mb: 1 }} />
                <Typography variant="body1">{t('w_doc_reading')}</Typography>
              </>
            ) : (
              <>
                <UploadFileRoundedIcon color="primary" sx={{ fontSize: 40, mb: 1 }} />
                <Typography variant="body1" sx={{ fontWeight: 600 }}>{t('w_doc_choose')}</Typography>
                <Typography variant="caption" color="text.secondary">{t('w_doc_types')}</Typography>
              </>
            )}
          </Box>
          {doc && (
            <Box sx={{ mt: 2, p: 2, border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <DescriptionOutlinedIcon fontSize="small" color="primary" />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{doc.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('w_doc_read_ok', { chars: doc.chars })}{doc.truncated ? t('w_doc_truncated') : ''}
                </Typography>
              </Box>
              <Paper variant="outlined" sx={{ p: 1.5, maxHeight: 160, overflow: 'auto', bgcolor: 'background.default' }}>
                <Typography variant="caption" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary' }}>
                  {doc.text.slice(0, 800)}
                </Typography>
              </Paper>
            </Box>
          )}
          <Box sx={{ display: 'flex', gap: 2, mt: 4 }}>
            <Button variant="text" color="inherit" onClick={() => { setStep(1); setDoc(null); }}>{t('w_back')}</Button>
            <Button variant="contained" disabled={!doc} onClick={() => setStep(3)}>{t('w_doc_continue')}</Button>
          </Box>
        </StepCard>
      )}

      {/* 第 2 步 B：行业模板（可跳过） */}
      {step === 2 && type?.key !== 'doc' && (
        <StepCard>
          <StepTitle title={t('w_s2_title', { emoji: type.emoji, name: type.name })} desc={t('w_s2_desc')} />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2.5 }}>
            {templates.map((tp) => (
              <Chip
                key={tp.id}
                label={tp.name}
                clickable
                color={template?.id === tp.id ? 'primary' : 'default'}
                variant="outlined"
                onClick={() => setTemplate(tp)}
                sx={(t) => ({
                  py: 2.5, px: 1, fontSize: 15,
                  ...(template?.id === tp.id && t.palette.mode === 'light'
                    ? { bgcolor: '#FFF1EB', borderColor: '#FF6633', color: '#C2410C' }
                    : template?.id === tp.id
                      ? { borderColor: 'primary.main' } : {}),
                })}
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
            <Button variant="text" color="inherit" onClick={() => setStep(1)}>{t('w_back')}</Button>
            <Button variant="contained" onClick={() => setStep(3)}>{t('w_next')}</Button>
          </Box>
        </StepCard>
      )}

      {/* 第 3 步：起名 + 一句话描述 */}
      {step === 3 && (
        <StepCard>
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
            <Button variant="text" color="inherit" onClick={() => setStep(2)}>{t('w_back')}</Button>
            <Button variant="contained" size="large" disabled={!canStart} onClick={start}>
              {t('w_start')}
            </Button>
          </Box>
        </StepCard>
      )}
    </Box>
  );
}

// 步骤内容白卡：与顶部步骤条同风格的白色圆角容器（暗色模式自适应）
function StepCard({ children }) {
  return (
    <Paper
      elevation={0}
      sx={(t) => ({
        mt: 3, p: { xs: 2.5, md: 4 },
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: t.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',
        borderRadius: '16px',
      })}
    >
      {children}
    </Paper>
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
