/**
 * pickai.work · S1.2 前端 · 新建项目向导（风格1 流程 UI）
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
  Box, Typography, TextField, Chip, Stack, CircularProgress, Paper,
  IconButton, Tooltip,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert, PageLoading, BackNextBar, PROJECT_DESC_MAX } from '../components/ui';
import WorkflowCards from '../components/WorkflowCards';

export default function WizardPage({ onStart, user, seedType = null, onBack, refreshKey = 0 }) {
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
  // 素材上限：一次最多 8 个文件（用户定盘 2026-10-07）
  const DOC_MAX = 8;
  const [nameTaken, setNameTaken] = useState(false); // 同用户下已存在同名项目 → 不允许开始
  const [error, setError] = useState(null);
  // 上传素材：一次最多 DOC_MAX 份，每份是服务端解析结果 { name, chars, text, truncated }
  const [docs, setDocs] = useState([]);
  const [openDoc, setOpenDoc] = useState(-1); // 展开预览的文件下标（同时只展开一份）
  const [docBusy, setDocBusy] = useState(false);
  const [output, setOutput] = useState(() => (seedType ? (outputsOf(seedType)[0] || null) : null)); // 选定的产出物

  useEffect(() => {
    // 首次进入 + 每次点「新建项目」（refreshKey 递增）都重拉工作流列表，保证卡片是最新的
    api.meta().then(setMeta).catch((e) => setError(e.message));
  }, [refreshKey]);

  // 中台改了工作流 → 自动重拉（无需手动刷新；事件由 App 的 SSE 订阅广播）
  useEffect(() => {
    const onEvt = () => { api.meta().then(setMeta).catch(() => { /* 静默：不打断当前操作 */ }); };
    window.addEventListener('jai:workflows', onEvt);
    // 兜底（不依赖 SSE）：页面重新可见/窗口聚焦时重拉 —— 中台改完名切回用户端即可看到最新
    const onVis = () => { if (!document.hidden) onEvt(); };
    window.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      window.removeEventListener('jai:workflows', onEvt);
      window.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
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
    && (!needsUpload(type) || docs.length > 0);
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
      // 上传素材：多份抽取文本**合并成一段**随会话携带（服务端 doc_text 是单通道，不改）。
      // 用「=== 文件 N：名字 ===」分段，模型侧仍能区分来源；单份时 docName 就是文件名。
      ...(needsUpload(type) && docs.length ? {
        docText: docs.map((d, i) => `=== 文件 ${i + 1}：${d.name} ===\n${d.text}`).join('\n\n'),
        docName: docs.length === 1 ? docs[0].name : t('w_doc_multi_name', { n: docs.length }),
      } : {}),
      // 产出物形态：用户选定的交付格式（只有一种时不传，由服务端按 outputs[0] 兜底）
      ...(output ? { output } : {}),
    });
  };

  // 卡片点击：统一进第 2 步（上传 + 起名 合并步）。
  // 第 1 步是所有工作流的固定起点、第 2 步是唯一的「填信息」步，返回永远是 2 → 1。
  const pickType = (tp) => {
    setType(tp);
    setOutput(outputsOf(tp)[0] || null); // 默认选中第一种产出物
    setDocs([]); setOpenDoc(-1);         // 换类型时清掉上一批素材
    setStep(2);
  };

  // 单个文件 → base64（Promise 包装，便于按下标顺序逐个解析）
  const readBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error(t('w_doc_read_fail')));
    reader.readAsDataURL(file);
  });

  // 选择素材（可多选）：**逐个**调解析接口（串行，避免一次性打爆后端），
  // 超出 DOC_MAX 的部分丢弃并提示；单个失败只跳过该文件，已成功的保留。
  const pickDocFiles = async (fileList) => {
    const picked = Array.from(fileList || []).filter(Boolean);
    if (!picked.length || docBusy) return;
    setError(null);
    const room = DOC_MAX - docs.length;
    if (room <= 0) { setError(t('w_doc_max', { n: DOC_MAX })); return; }
    const take = picked.slice(0, room);
    if (picked.length > room) setError(t('w_doc_max', { n: DOC_MAX }));
    setDocBusy(true);
    const added = [];
    for (const f of take) {
      try {
        const b64 = await readBase64(f);
        const r = await api.parseDoc(f.name, b64);
        if (!r.ok) throw new Error(r.error || t('w_doc_parse_fail'));
        added.push({ name: f.name, chars: r.chars, text: r.text, truncated: r.truncated });
      } catch (e) {
        setError(`${f.name}：${e.message}`);
      }
    }
    if (added.length) setDocs((prev) => [...prev, ...added]);
    setDocBusy(false);
  };

  const removeDoc = (idx) => {
    setDocs((prev) => prev.filter((_, i) => i !== idx));
    setOpenDoc(-1);
  };

  return (
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <ErrorAlert error={error} />

      {/* 第 1 步：选工作流（卡片样式与首页右栏同一份组件）
          ⚠️ 2026-10-07：正常路径**不再经过本步** —— 首页「新建项目」会把卡片出在右栏，
          点卡片带 seedType 直接落第 2 步；向导内的返回按钮改为**回首页**（首页即返回到选工作流）。
          本步保留为「无 seedType 进入」时的兜底（否则 type 为空会让「开始」崩），其返回同样是首页。 */}
      {step === 1 && (
        <>
          <StepTitle title={t('w_s1_title')} desc={t('w_s1_desc')} />
          <Box sx={{ mt: 3 }}>
            <WorkflowCards types={meta.appTypes} onPick={pickType} />
          </Box>
          <BackNextBar onBack={onBack} backLabel={t('w_back_home')} />
        </>
      )}

      {/* 第 2 步：项目名称 + 描述 + 交付类型 + 上传素材（仅素材型工作流有上传）
          ⚠️ 2026-10-07：去掉原「给你的idea起个名字 / 起个好记的名字…」标题+副文案
          —— 顶部步骤条已说明这一步做什么，标题重复且占高度，输入框自带 label 已足够；
          「怎么称呼你？」输入框一并去掉（称呼沿用登录用户名 user.username，服务端链路不变）。 */}
      {step === 2 && (
        <StepCard>
          {/* 字段顺序（用户定盘 2026-10-07）：① 项目名称 → ② 描述 → ③ 交付类型 → ④ 上传文件 */}
          <Stack spacing={2}>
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
          </Stack>
          {/* ③ 交付类型（产出物形态）：只有一个时没有选择意义，不显示（多个才出现） */}
          {outputsOf(type).length > 1 && (
            <Box sx={{ mt: 3 }}>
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
          {/* ④ 上传素材：**按工作流配置出现** —— 仅「素材型且非问答型」才有
              （问答型流程里没有上传这一步）；未上传时「开始」按钮禁用。 */}
          {needsUpload(type) && (
            <Box sx={{ mt: 3 }}>
              <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t('w_doc_title')}</Typography>
                {docs.length > 0 && (
                  <Typography variant="caption" color="text.disabled">
                    {t('w_doc_count', { n: docs.length, max: DOC_MAX })}
                  </Typography>
                )}
              </Stack>
              {/* multiple：一次可多选（逐个解析）；能再选几个由 DOC_MAX 决定 */}
              <input
                type="file"
                multiple
                accept={(inputOf(type).accept || []).join(',')}
                style={{ display: 'none' }}
                id="wizard-doc-input"
                onChange={(e) => { pickDocFiles(e.target.files); e.target.value = ''; }}
              />
              <Box
                data-jai-doc-drop
                onClick={() => !docBusy && docs.length < DOC_MAX && document.getElementById('wizard-doc-input')?.click()}
                sx={{
                  p: 3, textAlign: 'center',
                  cursor: docBusy ? 'wait' : (docs.length >= DOC_MAX ? 'not-allowed' : 'pointer'),
                  opacity: docs.length >= DOC_MAX ? 0.55 : 1,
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
                    <UploadFileRoundedIcon color="primary" sx={{ fontSize: 36, mb: 1 }} />
                    <Typography variant="body1" sx={{ fontWeight: 600 }}>{t('w_doc_choose')}</Typography>
                    <Typography variant="caption" color="text.secondary">{t('w_doc_types', { n: DOC_MAX })}</Typography>
                  </>
                )}
              </Box>
              {/* 已上传素材列表：一行一份，可展开预览 / 移除 */}
              {docs.map((d, i) => (
                <Box
                  key={`${d.name}-${i}`}
                  data-jai-doc-item
                  sx={{ mt: 1.5, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <DescriptionOutlinedIcon fontSize="small" color="primary" />
                    <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                      {d.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                      {t('w_doc_chars', { chars: d.chars })}{d.truncated ? t('w_doc_truncated') : ''}
                    </Typography>
                    <Tooltip title={t('w_doc_preview')}>
                      <IconButton size="small" onClick={() => setOpenDoc(openDoc === i ? -1 : i)}>
                        <ExpandMoreRoundedIcon
                          fontSize="small"
                          sx={{ transform: openDoc === i ? 'rotate(180deg)' : 'none', transition: '0.2s' }}
                        />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={t('w_doc_remove')}>
                      <IconButton size="small" onClick={() => removeDoc(i)}>
                        <CloseRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Box>
                  {openDoc === i && (
                    <Paper variant="outlined" sx={{ mt: 1, p: 1.5, maxHeight: 160, overflow: 'auto', bgcolor: 'background.default' }}>
                      <Typography variant="caption" sx={{ whiteSpace: 'pre-wrap', color: 'text.secondary' }}>
                        {d.text.slice(0, 800)}
                      </Typography>
                    </Paper>
                  )}
                </Box>
              ))}
            </Box>
          )}
          <BackNextBar
            // 上一步 = **返回首页**：工作流是在首页右栏选的（点「新建项目」→ 卡片 → 带 seedType 进本页），
            // 向导内那张「今天想做点什么？」整页列表已是冗余一跳 —— 点返回不该跳到它，
            // 直接回首页即可换工作流（用户 2026-10-07 定盘）。onBack 由 App 传入 = 回首页。
            onBack={onBack}
            backLabel={t('w_back_home')}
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
