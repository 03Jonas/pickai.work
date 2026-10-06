/**
 * JAI-work · S1.1 前端 · A1 新项目向导
 * 三步：① 应用类型（3 类卡片）② 行业模板（可跳过）③ 起名 + 一句话描述
 */
import React, { useEffect, useState } from 'react';
import {
  Box, Typography, TextField, Button,
  Chip, Stack, CircularProgress, useTheme, alpha, Paper,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, BackNextBar, PROJECT_DESC_MAX, ellipsisSx } from '../components/ui';

export default function WizardPage({ onStart, user, listMode = false, listNode = null, tab = 'new', onTabChange }) {
  // listMode/listNode：工作台「我的项目」标签——标题区不变，仅下方列表区切换为历史项目网格
  // tab/onTabChange：胶囊标签（仅第 1 步显示；进入第 2 步起消失）
  // v3：输入方式由工作流配置决定（替代原来的 isDocLike 硬判断，见 13-可配置工作流框架 §2.1）
  //   qa       系统出题      → 直接进对话
  //   card     按问题卡提问  → 服务端注入 chat 节点，用户端与 qa 无感
  //   material 上传素材      → 多一个上传步（accept 由配置决定）
  const inputOf = (tp) => (tp && tp.input) || { kind: 'ai', accept: ['.md', '.docx', '.pdf', '.xlsx', '.csv'] };
  const isMaterial = (tp) => inputOf(tp).kind === 'material';
  // 是否需要「上传素材」这一步：素材型 **且非问答型**。
  // ⚠️ 与原来的步骤路由保持一致：`pickType` 里 `flow === 'answer'` 的优先级**高于** `isMaterial`
  // （问答型即使配成 material 也跳过上传）—— 判断上传区显隐必须用这个，别直接用 isMaterial。
  const needsUpload = (tp) => isMaterial(tp) && (tp?.flow || 'full') !== 'answer';
  // 产出物形态：用户在起名页选一种交付（只有 1 种时不显示选择；html 是网站，不是"文件格式"）
  const outputsOf = (tp) => (tp?.outputs || []).filter((id) => id && id !== 'html');
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [meta, setMeta] = useState(null);       // { appTypes, artifacts }
  const [step, setStep] = useState(1);
  const [type, setType] = useState(null);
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
  const [output, setOutput] = useState(null);  // v3：选定的产出物（交付格式，见 outputsOf）

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => setError(e.message));
  }, []);

  // 项目重名实时校验（防抖 400ms）。
  // 为什么必须拦：项目身份在版本号体系里用的是「项目名 + 用户」而非 taskId，
  // 两个不同项目一旦同名就会被当成「同一项目的不同版本」——版本号互相顶掉、列表里像同一个项目，
  // 用户视角就是「数据混在一起」。服务端 /api/session 另有权威拦截兜底。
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

  // 起名与上传已合并为同一步（2026-10-06）：需要上传的工作流必须上传完成后才能开始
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

  // 卡片点击：**统一进第 2 步**（上传 + 起名 合并步）。
  // 需要素材的在该步上传，不需要的直接填名字 —— 步骤流转不再有分叉。
  //
  // 为什么改：原先「问答型」跳过上传步直接到起名步，而起名步的返回写的是
  // `setStep(isMaterial(type) ? 2 : 1)` → 问答型点返回会落进**从未经历过的上传页**。
  // 现在第 1 步是所有工作流的固定起点、第 2 步是唯一的「填信息」步，返回永远是 2 → 1。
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

      {/* 第 1 步：应用类型（胶囊标签仅本步显示，进入第 2 步起消失；listMode 时标题换文案、列表区为「我的项目」） */}
      {step === 1 && (
        <>
          {onTabChange && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2.5 }}>
              <Box sx={{
                display: 'flex', gap: 0.5, p: 0.5, borderRadius: '999px',
                bgcolor: dark ? '#2A2F38' : '#ECEEF2',
                border: '1px solid', borderColor: 'divider',
              }}>
                {[
                  { key: 'new', label: t('wt_new'), onColor: 'primary.main' },
                  { key: 'projects', label: t('home_title'), onColor: '#33CCCC' },
                ].map((tb) => {
                  const on = tab === tb.key;
                  return (
                    <Button key={tb.key} size="small" disableElevation
                      onClick={() => onTabChange(tb.key)}
                      sx={{
                        borderRadius: '999px', px: 2, py: 0.4, minWidth: 72,
                        fontSize: 13, fontWeight: on ? 700 : 500, whiteSpace: 'nowrap',
                        bgcolor: on ? tb.onColor : 'transparent',
                        color: on ? '#fff' : 'text.secondary',
                        '&:hover': { bgcolor: on ? tb.onColor : 'action.hover' },
                      }}>
                      {tb.label}
                    </Button>
                  );
                })}
              </Box>
            </Box>
          )}
          <StepTitle
            title={listMode ? t('w_list_title') : t('w_s1_title')}
            desc={listMode ? t('w_list_desc') : t('w_s1_desc')}
          />
          {listMode ? listNode : (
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
                {/* 封面：工作流配了封面图 → 用图（objectFit:cover 等比裁剪，同位同尺寸保持卡片节奏）；否则默认双色文件夹 */}
                {tp.cover ? (
                  <Box
                    className="folder-big"
                    component="img"
                    src={tp.cover}
                    alt={tp.name}
                    sx={{ width: 68, height: 56, objectFit: 'cover', borderRadius: '10px', transition: 'transform 0.2s ease' }}
                  />
                ) : (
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
                )}
                <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>
                  {tp.name}
                </Typography>
                {/* 描述统一两行：超出省略，不足占位——与「我的项目」卡等高；颜色再浅一档（弱化层级） */}
                <Typography variant="body2"
                  sx={{ mt: 0.75, lineHeight: 1.7, minHeight: 48, color: dark ? '#8A93A0' : '#A5ADB8', ...ellipsisSx(2) }}>
                  {tp.desc}
                </Typography>
              </Box>
            ))}
          </Box>
          )}
        </>
      )}

      {/* 第 2 步：上传素材（仅需要素材的工作流）+ 起名 + 一句话描述 —— 2026-10-06 由「上传」「起名」两步合并。
          这样第 1 步是所有工作流的固定起点、第 2 步是唯一的「填信息」步，返回永远是 2 → 1，
          不会再出现「问答型点返回跳进从未经历过的上传页」。 */}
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
            // 固定回第 1 步（「告诉我你想做什么」）：它现在是所有工作流的起点，
            // 不再按类型猜去向 —— 原先的 `isMaterial(type) ? 2 : 1` 会让问答型落进没经历过的上传页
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
