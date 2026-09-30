/**
 * JAI-work · S1.1 前端 · A1 新项目向导
 * 三步：① 应用类型（3 类卡片）② 行业模板（可跳过）③ 起名 + 一句话描述
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, TextField,
  Chip, Stack, CircularProgress, useTheme, alpha, Paper,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, BackNextBar, PROJECT_DESC_MAX } from '../components/ui';

export default function WizardPage({ onStart, gate }) {
  // gate：游客模式拦截器（返回 true=已拦截弹登录，本次交互中止）；登录用户不传
  const blocked = () => !!(gate && gate());
  // v3：输入方式由工作流配置决定（替代原来的 isDocLike 硬判断，见 13-可配置工作流框架 §2.1）
  //   qa       系统出题      → 直接进对话
  //   card     按问题卡提问  → 服务端注入 chat 节点，用户端与 qa 无感
  //   material 上传素材      → 多一个上传步（accept 由配置决定）
  const inputOf = (tp) => (tp && tp.input) || { kind: 'qa', accept: ['.md', '.docx', '.pdf', '.xlsx', '.csv'] };
  const isMaterial = (tp) => inputOf(tp).kind === 'material';
  // 产出物形态：用户在起名页选一种交付（只有 1 种时不显示选择；html 是网站，不是"文件格式"）
  const outputsOf = (tp) => (tp?.outputs || []).filter((id) => id && id !== 'html');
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
  const [output, setOutput] = useState(null);  // v3：选定的产出物（交付格式，见 outputsOf）

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => setError(e.message));
  }, []);

  if (!meta) {
    return <PageLoading />;
  }

  const templates = meta.templates[type?.key] || [];
  const canStart = step === 3 && projectName.trim().length > 0;
  // 产出物 id → 中文名（映射由 GET /api/meta 的 artifacts 字段下发，两端共用一份权威源）
  const labelOf = (id) => (meta.artifacts || []).find((a) => a.id === id)?.label || id;

  const start = () => {
    if (blocked() || !canStart) return;
    onStart({
      type: type.key,
      typeName: type.type_name,
      template_id: template ? template.id : null,
      project_name: projectName.trim(),
      description: description.trim(),
      nickname: nickname.trim() || t('w_default_nick'),
      // 上传素材：抽取文本随会话携带（input.kind = 'material'）
      ...(isMaterial(type) && doc ? { docText: doc.text, docName: doc.name } : {}),
      // 产出物形态：用户选定的交付格式（只有一种时不传，由服务端按 outputs[0] 兜底）
      ...(output ? { output } : {}),
    });
  };

  // 卡片点击路由：doc → 上传步；有模板 → 模板步；无模板（chat）直接起名
  const pickType = (tp) => {
    if (blocked()) return;
    setType(tp);
    setOutput(outputsOf(tp)[0] || null); // 默认选中第一种产出物
    if ((meta.templates[tp.key] || []).length > 0) setStep(2);
    else setStep(isMaterial(tp) ? 2 : 3);
  };

  // 文件选择 → base64 → 服务端解析
  const pickDocFile = (file) => {
    if (blocked() || !file || docBusy) return;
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
      <ErrorAlert error={error} />

      {/* 第 1 步：应用类型 */}
      {step === 1 && (
        <>
          <StepTitle title={t('w_s1_title')} desc={t('w_s1_desc')} />
          <Box sx={{ mt: 3, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 3 }}>
            {meta.appTypes.map((tp) => (
              <Box
                key={tp.key}
                onClick={() => pickType(tp)}
                sx={{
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
                    '& .folder-big': { transform: 'scale(1.06)' },
                  },
                }}
              >
                {/* 大文件夹图标（双色拟物） */}
                <Box
                  className="folder-big"
                  component="svg"
                  viewBox="0 0 64 52"
                  sx={{ width: 68, height: 56, transition: 'transform 0.2s ease' }}
                >
                  {/* 后盖（深一档） */}
                  <path
                    d="M4 8 C4 5.8 5.8 4 8 4 H24 L30 11 H56 C58.2 11 60 12.8 60 15 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                    fill={dark ? '#B84A1A' : '#F5A623'}
                  />
                  {/* 前盖（亮一档，圆角） */}
                  <path
                    d="M4 18 C4 15.8 5.8 14 8 14 H56 C58.2 14 60 15.8 60 18 V44 C60 46.2 58.2 48 56 48 H8 C5.8 48 4 46.2 4 44 Z"
                    fill={dark ? '#FF7A3D' : '#FFC46B'}
                  />
                </Box>
                <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>
                  {tp.name}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.7 }}>
                  {tp.desc}
                </Typography>
              </Box>
            ))}
          </Box>
        </>
      )}

      {/* 第 2 步 A：上传文档（doc 入口专用） */}
      {step === 2 && isMaterial(type) && (
        <StepCard>
          <StepTitle title={t('w_doc_title')} desc={t('w_doc_desc')} />
          <input
            type="file"
            accept={(inputOf(type).accept || []).join(',')}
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
          <BackNextBar
            onBack={() => { setStep(1); setDoc(null); }}
            backLabel={t('w_back')}
            onNext={() => setStep(3)}
            nextLabel={t('w_doc_continue')}
            nextDisabled={!doc}
          />
        </StepCard>
      )}

      {/* 第 2 步 B：行业模板（可跳过） */}
      {step === 2 && !isMaterial(type) && (
        <StepCard>
          <StepTitle title={t('w_s2_title', { name: type.name })} desc={t('w_s2_desc')} />
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 2.5 }}>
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
              onClick={() => { setTemplate(null); setStep(3); }}
              sx={{ py: 2.5, px: 1, fontSize: 15 }}
            />
          </Box>
          <BackNextBar
            onBack={() => setStep(1)}
            backLabel={t('w_back')}
            onNext={() => setStep(3)}
            nextLabel={t('w_next')}
          />
        </StepCard>
      )}

      {/* 第 3 步：起名 + 一句话描述 */}
      {step === 3 && (
        <StepCard>
          <StepTitle title={t('w_s3_title')} desc={t('w_s3_desc')} />
          {outputsOf(type).length > 0 && (
            <Box sx={{ mt: 2.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                {t('w_s3_outputs')}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {outputsOf(type).map((id) => (
                  <Chip
                    key={id}
                    label={labelOf(id)}
                    clickable
                    color={output === id ? 'primary' : 'default'}
                    variant={output === id ? 'filled' : 'outlined'}
                    onClick={() => setOutput(id)}
                  />
                ))}
              </Box>
            </Box>
          )}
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
              onChange={(e) => setDescription(e.target.value.slice(0, PROJECT_DESC_MAX))}
              fullWidth
              multiline
              minRows={2}
              inputProps={{ maxLength: PROJECT_DESC_MAX }}
              helperText={`${t('proj_desc_max', { n: PROJECT_DESC_MAX })}  ${description.length}/${PROJECT_DESC_MAX}`}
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
          <BackNextBar
            onBack={() => setStep(2)}
            backLabel={t('w_back')}
            onNext={start}
            nextLabel={t('w_start')}
            nextDisabled={!canStart}
            nextSize="large"
          />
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
