/**
 * 单次任务型外壳（T27.4 / T27.5）：对应工作形态 flow = 'result'
 *
 * 与项目型的区别：不做需求问答、不建项目、不迭代——用户提交输入（说明 / 素材），
 * 确认一眼后直接开工，拿到结果就结束；换一批输入可以再来一遍。
 *
 * 后端配合：POST /api/session 在该形态下**建会话即收敛**（把用户输入并入需求槽位），
 * 因此这里拿到 sessionId 后可直接依次调「生成需求书 → 确认 → 开工」。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Paper, Typography, Button, Stack, Chip, Alert, CircularProgress,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { api } from '../api';
import { useT } from '../i18n';
import { ErrorAlert } from '../components/ui';

const MAX_NAME_CHARS = 12;

export default function TaskPage({ wizard, user, onBack, onDone }) {
  const t = useT();
  const [sessionId, setSessionId] = useState(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [err, setErr] = useState('');
  const initRef = useRef(null);

  // 建会话：单次任务型在后端「建会话即收敛」，不进入多轮问答
  useEffect(() => {
    if (!initRef.current) {
      initRef.current = api.createSession({
        nickname: wizard.nickname,
        project_name: wizard.project_name,
        description: wizard.description || '',
        type: wizard.type,
        template_id: wizard.template_id,
        type_name: wizard.typeName,
        doc_text: wizard.docText,
        doc_name: wizard.docName,
        output: wizard.output,
        // 单次任务型「增加版本」：带原任务 id → 服务端按同名计数自动 +1 版，并豁免重名拦截
        //（首次新建无 iterateOf，字段为 undefined，服务端按全新项目处理）
        iterateOf: wizard.iterateOf,
      });
    }
    let alive = true;
    initRef.current
      .then((res) => {
        if (!alive) return;
        setSessionId(res.sessionId);
        setReady(true);
      })
      .catch((e) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [wizard]);

  const start = async () => {
    if (!sessionId || busy) return;
    setBusy(true);
    setErr('');
    try {
      // 单次任务型不产出需求书（2026-10-07 定盘）：跳过「需求理解 / 需求确认」两步，
      // 直接按「材料 + 工作流挂载的 Skill/知识库」出结果——否则会混进站点式需求结构。
      setStage(t('task_stage_build'));
      const b = await api.startBuild(sessionId);
      if (!b.ok) throw new Error(b.error || t('task_fail_build'));
      onDone(b.taskId);
    } catch (e) {
      setErr(e.message);
      setStage('');
    } finally {
      setBusy(false);
    }
  };

  const docChars = String(wizard.docText || '').length;

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ mb: 1.5 }} disabled={busy}>
        {t('w_back')}
      </Button>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Typography sx={{ fontSize: 20, fontWeight: 700 }}>
          {wizard.project_name || t('task_untitled')}
        </Typography>
        <Chip size="small" variant="outlined" color="info" label={t('flow_result')} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
        {t('task_subtitle', { name: wizard.typeName || wizard.type })}
      </Typography>

      <ErrorAlert error={err} sx={{ mb: 2, borderRadius: '16px' }} />

      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: '16px' }}>
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('task_f_desc')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>
              {/* 任务说明：优先项目描述；描述为空但带了素材时，显示素材内容摘要
                  （result 型「继续迭代」的需求写在弹窗里 → 进的是素材，不是描述） */}
              {wizard.description || (wizard.docText
                ? `${String(wizard.docText).slice(0, 200)}${String(wizard.docText).length > 200 ? '…' : ''}`
                : t('task_no_desc'))}
            </Typography>
          </Box>

          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('task_f_material')}</Typography>
            {wizard.docName ? (
              <Stack direction="row" spacing={1} alignItems="center">
                <UploadFileRoundedIcon fontSize="small" color="primary" />
                <Typography variant="body2">{wizard.docName}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('task_material_chars', { n: docChars })}
                </Typography>
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">{t('task_no_material')}</Typography>
            )}
          </Box>

          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('task_f_output')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('task_output_hint')}
            </Typography>
          </Box>

          <Box sx={{ pt: 0.5 }}>
            {busy ? (
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ py: 0.5 }}>
                <CircularProgress size={18} />
                <Typography variant="body2" color="text.secondary">{stage}</Typography>
              </Stack>
            ) : (
              <Button variant="contained" size="large" fullWidth
                disabled={!ready} startIcon={<PlayArrowRoundedIcon />} onClick={start}>
                {ready ? t('task_start') : t('task_preparing')}
              </Button>
            )}
          </Box>
        </Stack>
      </Paper>

      <Alert severity="info" icon={<AutoAwesomeOutlinedIcon fontSize="inherit" />} sx={{ mt: 2 }}>
        {t('task_tip')}
      </Alert>
    </Box>
  );
}
