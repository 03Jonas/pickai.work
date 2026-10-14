/**
 * 问答型外壳（T27.6 / T27.7 / T27.8）：对应工作形态 flow = 'answer'
 *
 * 本页只负责「页面级工具行 + 左栏当前项目」，
 * 对话本体（头部 / 对话流 / 输入区）已抽到 `components/QaPanel`，与首页右栏共用一份实现。
 *
 * 与「需求对话」的区别：那是**立项阶段**的澄清（AI 问、用户答，一次性，产出需求）；
 * 这里是**使用阶段**的问答（用户问、AI 答，可一直用下去）—— 每次提问就是一次调用，
 * 由服务端取该工作流 generate 节点的提示词 + 挂载的知识库作为作答依据，不走构建链路。
 *
 * 转人工：答不上来直接调既有工单系统（含按类型指派客服）。
 */
import React from 'react';
import { Box, Button, Stack } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import { useT } from '../i18n';
import CurrentProjectPanel from '../components/CurrentProjectPanel';
import QaPanel from '../components/QaPanel';

export default function QaPage({ wizard, brand, user, onBack, onFeedback }) {
  const t = useT();

  return (
    // 页面布局同「我的工单」：页面级工具行 + 两卡（左=当前项目，右=对话详情卡）
    <Box>
      {/* 页面级工具行（卡外，全宽） */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={onBack}>{t('w_back')}</Button>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="contained" color="secondary"
          startIcon={<SupportAgentOutlinedIcon />} onClick={onFeedback}>
          {t('qa_to_human')}
        </Button>
      </Stack>

      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>
        <CurrentProjectPanel
          title={t('chat_cur_project')}
          name={wizard?.project_name || wizard?.projectName || t('new_project')}
          description={wizard?.description || t('home_no_desc')}
          badge={t('chat_now')}
        />
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <QaPanel
            taskId={wizard?.taskId}
            mode={wizard?.type}
            typeName={wizard?.typeName || wizard?.type}
            description={wizard?.description || ''}
            brand={brand}
            user={user}
            onFeedback={onFeedback}
            height={{ xs: 'auto', md: 'calc(100vh - 200px)' }}
          />
        </Box>
      </Box>
    </Box>
  );
}
