/**
 * JAI-work · S1.2 前端 · 新建项目向导（风格1 流程 UI）
 * 第 1 步：选工作流「今天想做点什么？」（卡片列表）
 * 第 2 步：上传素材（按工作流配置出现） + 起名 + 一句话描述 + 称呼
 *
 * 入口：首页（项目管理中心）点「新建项目」→ 右栏出工作流卡片 → 点卡片带 seedType 进本页**直接第 2 步**。
 * 出口：第 2 步「准备好了，开聊！」→ onStart(data) → App.startChat 按工作形态分流
 *      （full → 对话页 / result → 任务页 / answer → 问答页），**后续流程 UI 与风格1 完全一致**。
 *
 * ⚠️ 2026-10-06：本页曾随风格2 首页上线而下线（首页改为三栏项目管理中心、新建在右栏内联）；
 *    现按要求恢复为**独立页** —— 点工作流之后的流程一律走风格1 这套 UI（顶部步骤条由 App 渲染）。
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, TextField, Button, Chip, Stack, CircularProgress, Paper,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, BackNextBar, PROJECT_DESC_MAX } from '../components/ui';
import WorkflowCards from '../components/WorkflowCards';

export default function WizardPage({ onStart, user, seedType = null, onBack }) {
  // 输入方式由工作流配置决定（见 13-可配置工作流框架 §2.1）
  //   qa       系统出题      → 直接进对话
  //   card     按问题卡提问  → 服务端注入 chat 节点，用户端与 qa 无感
  //   material 上传素材      → 多一个上传步（accept 由配置决定）
  const inputOf = (tp) => (tp && tp.input) || { kind: 'ai', accept: ['.md', '.docx', '.pdf', '.xlsx', '.csv'] };
  const isMaterial = (tp) => inputOf(tp).kind === 'material';
  // 是否需要「上传素材」这一步：素材型 **且非问答型**。
  // ⚠️ 与步骤路由保持一致：`flow === 'answer'` 的优先级**高于** `isMaterial`（问答型即使配成 material 也跳过上传）。
  const needsUpload = (tp) => isMaterial(tp) && (tp?.flow || 'full') !== 'answer';
  // 产出物形态：用户在起名页选一种交付（只有 1 种时不显示选择；html 是网站，不是"文件格式"）
  const outputsOf = (tp) => (tp?.outputs || []).filter((id) => id && id !== 'html');
  const t = useT();
  const [meta, setMeta] = useState(null);       // { appTypes, artifacts }
  // 带 seedType 进来 = 首页已经选过工作流 → 直接落在第 2 步（流程与风格1 一致，只是少点一次）
  const [step, setStep] = useState(seedType ? 2 : 1);
  const [type, setType] = useState(seedType || null);
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  // 称呼默认带登录用户的昵称/用户名（可改；提交时空值回退默认文案）
  const [nickname, setNickname] = useState(user?.username || '');
  // 登录发生在向导挂载之后（用户名在登录前取不到）→ user 就绪后补填；用户已手填则不覆盖
  useEffect(() => {
    const fallback = user?.username || '';
    if (fallback && !nickname) setNickname(fallback);
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  // 项目名称上限（用户定盘：50 字）
  const NAME_MAX = 50;
  const [nameTaken, setNameTaken] = useState(false); // 同用户下已存在同名项目 → 不允许开始
  const [error, setError] = useState(null);
  const [doc, setDoc] = useState(null);        // 上传文档解析结果 {name, chars, text, truncated}
  const [docBusy, setDocBusy] = useState(false);
  const [output, setOutput] = useState(() => (seedType ? (outputsOf(seedType)[0] || null) : null)); // 选定的产出物

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => setError(e.message));
  }, []);

  // 项目重名实时校验（防抖 400ms）。
  // 为什么必须拦：项目身份在版本号体系里用的是「项目名 + 用户」而非 taskId，
  // 两个不同项目一旦同名就会被当成「同一项目的不同版本」——版本号互相顶掉、列表里像同一个项目。
  // 服务端 /api/session 另有权威拦截兜底。
  useEffect(() => {
    const n = projectName.trim();
    setNameTaken(false);
    if (!n) return undefined;
    const timer = setTimeout(() => {
      api.checkProjectName(n)
        .then((r) => setNameTaken(!!r.taken))
        .catch(() => setNameTaken(false)); // 校验接口异常时不阻断用户（服务端仍会兜底）
    }, 400);
    return () => clearTimeout(timer);
  }, [projectName]);

  if (!meta) {
    return <PageLoading />;
  }

  // 起名与上传合并为同一步：需要上传的工作流必须上传完成后才能开始
  const canStart = step === 2 && projectName.trim().length > 0 && !nameTaken
    && (!needsUpload(type) || !!doc);
  // 产出物 id → 中文名（映射由 GET /api/meta 的 artifacts 字段下发，两端共用一份权威源）
  const labelOf = (id) => (meta.artifacts || []).find((a) => a.id === id)?.label || id;

  const start = () => {
    if (!canStart) return;
    onStart({
      type: type.key,
      typeName: type.type_name,
      template_id: null, // 行业模板体系已废弃（2026-10-02）；server 端 null 落 'none'
      project_name: projectName.trim(),
      // v4 工作形态：用户端据此决定进哪套外壳（项目型向导 / 单次任务页 / 问答页）
      flow: type.flow || 'full',
      description: description.trim(),
      nickname: nickname.trim() || t('w_default_nick'),
      // 上传素材：抽取文本随会话携带（仅「素材型且非问答型」会有 doc）
      ...(needsUpload(type) && doc ? { docText: doc.text, docName: doc.name } : {}),
      // 产出物形态：用户选定的交付格式（只有一种时不传，由服务端按 outputs[0] 兜底）
      ...(output ? { output } : {}),
    });
  };

  // 卡片点击：统一进第 2 步（上传 + 起名 合并步）。
  // 第 1 步是所有工作流的固定起点、第 2 步是唯一的「填信息」步，返回永远是 2 → 1。
  const pickType = (tp) => {
    setType(tp);
    setOutput(outputsOf(tp)[0] || null); // 默认选中第一种产出物
    setDoc(null);                        // 换类型时清掉上一份素材
    setStep(2);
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
      <ErrorAlert error={error} />

      {/* 返回首页（我的项目）：本页是独立二级页，必须有出口（风格1 时它就是首页，无需返回） */}
      {onBack && (
        <Button
          size="small" startIcon={<ArrowBackRoundedIcon />} onClick={onBack}
          data-jai-wizard-back sx={{ mb: 1.5, ml: -0.75 }}
        >
          {t('proj_back')}
        </Button>
      )}

      {/* 第 1 步：选工作流（退回本页可换一个；卡片样式与首页右栏同一份组件） */}
      {step === 1 && (
        <>
          <StepTitle title={t('w_s1_title')} desc={t('w_s1_desc')} />
          <Box sx={{ mt: 3 }}>
            <WorkflowCards types={meta.appTypes} onPick={pickType} />
          </Box>
        </>
      )}

      {/* 第 2 步：上传素材（仅需要素材的工作流）+ 起名 + 一句话描述 + 称呼 */}
      {step === 2 && (
        <StepCard>
          <StepTitle title={t('w_s3_title')} desc={t('w_s3_desc')} />

          {/* 上传素材：与起名同一步。**按工作流配置出现** —— 仅「素材型且非问答型」才有
              （问答型流程里没有上传这一步）；未上传时「开始」按钮禁用。 */}
          {needsUpload(type) && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t('w_doc_title')}</Typography>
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
                  mt: 2, p: 4, textAlign: 'center', cursor: docBusy ? 'wait' : 'pointer',
                  border: '1.5px dashed', borderColor: docBusy ? 'divider' : 'primary.main',
                  borderRadius: '12px', bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(255,102,51,0.05)' : '#FFF8F5'),
                  transition: 'all 0.2s ease',
                  '&:hover': { bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(255,102,51,0.1)' : '#FFF1EB') },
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
            </Box>
          )}
          {/* 产出物形态：只有一个时没有选择意义，不显示（多个才出现） */}
          {outputsOf(type).length > 1 && (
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
              onChange={(e) => setProjectName(e.target.value.slice(0, NAME_MAX))}
              fullWidth
              error={nameTaken}
              inputProps={{ maxLength: NAME_MAX }}
              helperText={nameTaken
                ? t('w_name_taken')
                : `${t('w_f_name_max', { n: NAME_MAX })}  ${projectName.length}/${NAME_MAX}`}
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
            // 固定回第 1 步（「告诉我你想做什么」）：它现在是所有工作流的起点
            onBack={() => setStep(1)}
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
