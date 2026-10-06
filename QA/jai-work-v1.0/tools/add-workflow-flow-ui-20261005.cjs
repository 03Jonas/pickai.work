/**
 * T27.2 中台配置工作形态
 * 1) WorkflowEditor：「工作流设置」弹窗顶部加「工作形态」选择（3 张卡片，带说明）
 * 2) WorkflowsPage：列表在「状态」后加「形态」列
 * 3) constants.js：形态 → Chip 颜色
 * 4) i18n 五语：10 个 key
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

/* ---------------- 1) WorkflowEditor.jsx ---------------- */
{
  const p = R('console/src/pages/WorkflowEditor.jsx');
  let s = fs.readFileSync(p, 'utf8');

  const anchor = [
    "          <Stack spacing={2.5} sx={{ mt: 1 }}>",
    "            <Box>",
    "              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_status')}</Typography>",
  ].join('\n');
  must(s.includes(anchor), 'WorkflowEditor 设置弹窗锚点缺失');

  const FLOW_BOX = [
    "            {/* 工作形态（v4）：流程截断位 —— 决定用户端走哪套外壳（项目型 / 单次任务型 / 问答型） */}",
    "            <Box>",
    "              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_flow')}</Typography>",
    "              <Typography variant=\"caption\" color=\"text.secondary\" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>",
    "                {t('wf_flow_hint')}",
    "              </Typography>",
    "              <Stack spacing={1}>",
    "                {['full', 'result', 'answer'].map((k) => {",
    "                  const on = (config.flow || 'full') === k;",
    "                  return (",
    "                    <Box key={k} onClick={() => commit({ ...config, flow: k })}",
    "                      sx={{",
    "                        p: 1.25, borderRadius: 2, cursor: 'pointer', border: '1px solid',",
    "                        borderColor: on ? 'primary.main' : 'divider',",
    "                        bgcolor: on ? 'action.selected' : 'transparent',",
    "                        '&:hover': { borderColor: on ? 'primary.main' : 'text.disabled' },",
    "                      }}>",
    "                      <Stack direction=\"row\" spacing={1} alignItems=\"center\">",
    "                        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{t(`wf_flow_${k}`)}</Typography>",
    "                        {on && <Chip size=\"small\" color=\"primary\" label={t('wf_flow_current')} />}",
    "                      </Stack>",
    "                      <Typography variant=\"caption\" color=\"text.secondary\" sx={{ display: 'block', mt: 0.5, lineHeight: 1.5 }}>",
    "                        {t(`wf_flow_${k}_desc`)}",
    "                      </Typography>",
    "                    </Box>",
    "                  );",
    "                })}",
    "              </Stack>",
    "            </Box>",
    "            <Box>",
    "              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t('wf_status')}</Typography>",
  ].join('\n');

  s = s.replace(anchor, FLOW_BOX);
  fs.writeFileSync(p, s);
  console.log('✓ WorkflowEditor.jsx：工作形态选择器已插入「工作流设置」弹窗顶部');
}

/* ---------------- 2) constants.js ---------------- */
{
  const p = R('console/src/constants.js');
  let s = fs.readFileSync(p, 'utf8');
  if (!s.includes('WORKFLOW_FLOW_COLOR')) {
    const anchor = "export const workflowStatusColor = (s) => WORKFLOW_STATUS_COLOR[s] || 'default';";
    must(s.includes(anchor), 'constants.js 锚点缺失');
    s = s.replace(anchor, anchor + [
      '',
      '// 工作形态（v4）：项目型 / 单次任务型 / 问答型 → MUI Chip color',
      "export const WORKFLOW_FLOW_COLOR = { full: 'default', result: 'info', answer: 'secondary' };",
      "export const workflowFlowColor = (f) => WORKFLOW_FLOW_COLOR[f] || 'default';",
    ].join('\n'));
    fs.writeFileSync(p, s);
    console.log('✓ constants.js：workflowFlowColor 已加');
  } else { console.log('· constants.js 已含 workflowFlowColor，跳过'); }
}

/* ---------------- 3) WorkflowsPage.jsx ---------------- */
{
  const p = R('console/src/pages/WorkflowsPage.jsx');
  let s = fs.readFileSync(p, 'utf8');

  // 3.1 import
  const imp = "import { workflowStatusColor } from '../constants';";
  must(s.includes(imp), 'WorkflowsPage import 锚点缺失');
  s = s.replace(imp, "import { workflowStatusColor, workflowFlowColor } from '../constants';");

  // 3.2 表头
  const th = "            <TableCell>{t('col_status')}</TableCell>\n            <TableCell>{t('wf_audience')}</TableCell>";
  must(s.includes(th), 'WorkflowsPage 表头锚点缺失');
  s = s.replace(th, "            <TableCell>{t('col_status')}</TableCell>\n            <TableCell>{t('wf_flow_col')}</TableCell>\n            <TableCell>{t('wf_audience')}</TableCell>");

  // 3.3 行内单元格（状态 Chip 之后）
  const cell = [
    '                <TableCell>',
    '                  <Chip size="small" variant="outlined" color={workflowStatusColor(row.config?.status)}',
    '                    label={t(`wf_status_${row.config?.status || \'active\'}`)} />',
    '                </TableCell>',
  ].join('\n');
  must(s.includes(cell), 'WorkflowsPage 状态单元格锚点缺失');
  s = s.replace(cell, cell + [
    '',
    '                <TableCell>',
    '                  <Chip size="small" variant="outlined" color={workflowFlowColor(row.config?.flow)}',
    '                    label={t(`wf_flow_${row.config?.flow || \'full\'}`)} />',
    '                </TableCell>',
  ].join('\n'));

  // 3.4 空态 colSpan 7 → 8
  const empty = '<TableCell colSpan={7} align="center" sx={{ py: 4, color: \'text.secondary\' }}>';
  must(s.includes(empty), 'WorkflowsPage 空态锚点缺失');
  s = s.replace(empty, '<TableCell colSpan={8} align="center" sx={{ py: 4, color: \'text.secondary\' }}>');

  fs.writeFileSync(p, s);
  console.log('✓ WorkflowsPage.jsx：形态列已加（表头 + 行 + 空态 colSpan）');
}

/* ---------------- 4) i18n 五语 ---------------- */
{
  const MAP = {
    zh: [
      "  wf_flow: '工作形态',",
      "  wf_flow_col: '形态',",
      "  wf_flow_hint: '决定这条工作流走到哪一步为止，用户端按它决定走哪套界面。默认「项目型」即现有全流程。',",
      "  wf_flow_current: '当前',",
      "  wf_flow_full: '项目型 · 全流程',",
      "  wf_flow_full_desc: '对话 → 澄清需求 → 生成产物 → 质量校验 → 验收 → 沉淀成项目，可继续迭代。适合「做一个东西并交付」。',",
      "  wf_flow_result: '单次任务型 · 到出结果',",
      "  wf_flow_result_desc: '提交或上传输入 → 加工 → 出结果（不验收、不成项目），可换输入反复跑。适合「按规范加工一批数据出一份结果」。',",
      "  wf_flow_answer: '问答型 · 到回答',",
      "  wf_flow_answer_desc: '直接提问 → 依据知识库作答（不澄清、不校验、不归档），可持续问答。适合「基于知识库的客服问答」。',",
    ],
    en: [
      "  wf_flow: 'Workflow type',",
      "  wf_flow_col: 'Type',",
      "  wf_flow_hint: 'How far this workflow runs; the client picks its UI accordingly. Default \"Project\" is the existing full flow.',",
      "  wf_flow_current: 'Current',",
      "  wf_flow_full: 'Project · full flow',",
      "  wf_flow_full_desc: 'Dialogue → clarify → generate → verify → review → saved as a project (iterable). For \"build something and deliver it\".',",
      "  wf_flow_result: 'One-shot task · to result',",
      "  wf_flow_result_desc: 'Submit or upload input → process → get the result (no review, no project); re-runnable with new input. For \"turn a batch of data into one result\".',",
      "  wf_flow_answer: 'Q&A · to answer',",
      "  wf_flow_answer_desc: 'Ask directly → answer from the knowledge base (no clarification, verification or archiving); continuous. For \"knowledge-base customer support\".',",
    ],
    th: [
      "  wf_flow: 'รูปแบบเวิร์กโฟลว์',",
      "  wf_flow_col: 'รูปแบบ',",
      "  wf_flow_hint: 'กำหนดว่าเวิร์กโฟลว์นี้ทำงานถึงขั้นไหน ไคลเอนต์เลือกหน้าจอตามค่านี้ ค่าเริ่มต้นคือแบบโปรเจกต์',",
      "  wf_flow_current: 'ปัจจุบัน',",
      "  wf_flow_full: 'แบบโปรเจกต์ · ทั้งกระบวนการ',",
      "  wf_flow_full_desc: 'สนทนา → ยืนยันความต้องการ → สร้าง → ตรวจสอบ → รับงาน → บันทึกเป็นโปรเจกต์ (แก้ไขต่อได้) เหมาะกับงานที่ต้องส่งมอบ',",
      "  wf_flow_result: 'งานครั้งเดียว · ถึงผลลัพธ์',",
      "  wf_flow_result_desc: 'ส่งหรืออัปโหลดข้อมูล → ประมวลผล → ได้ผลลัพธ์ (ไม่รับงาน ไม่เป็นโปรเจกต์) เรียกซ้ำได้',",
      "  wf_flow_answer: 'แบบถามตอบ · ถึงคำตอบ',",
      "  wf_flow_answer_desc: 'ถามตรง ๆ → ตอบจากฐานความรู้ (ไม่ยืนยัน ไม่ตรวจสอบ ไม่เก็บถาวร) ถามต่อเนื่องได้',",
    ],
    ms: [
      "  wf_flow: 'Jenis aliran kerja',",
      "  wf_flow_col: 'Jenis',",
      "  wf_flow_hint: 'Menentukan sejauh mana aliran kerja ini berjalan; klien memilih antara muka mengikut nilai ini. Lalai ialah projek.',",
      "  wf_flow_current: 'Semasa',",
      "  wf_flow_full: 'Projek · aliran penuh',",
      "  wf_flow_full_desc: 'Dialog → jelaskan keperluan → jana → semak → terima → disimpan sebagai projek (boleh diulang). Untuk kerja yang perlu diserahkan.',",
      "  wf_flow_result: 'Tugasan sekali · hingga hasil',",
      "  wf_flow_result_desc: 'Hantar atau muat naik input → proses → dapatkan hasil (tiada penerimaan, tiada projek); boleh dijalankan semula.',",
      "  wf_flow_answer: 'Soal jawab · hingga jawapan',",
      "  wf_flow_answer_desc: 'Tanya terus → jawapan daripada pangkalan pengetahuan (tiada penjelasan, semakan atau arkib); berterusan.',",
    ],
    fr: [
      "  wf_flow: 'Type de flux',",
      "  wf_flow_col: 'Type',",
      "  wf_flow_hint: \"Jusqu'où ce flux s'exécute ; le client choisit son interface selon cette valeur. Par défaut : projet.\",",
      "  wf_flow_current: 'Actuel',",
      "  wf_flow_full: 'Projet · flux complet',",
      "  wf_flow_full_desc: 'Dialogue → clarification → génération → vérification → validation → enregistré comme projet (itérable). Pour livrer un livrable.',",
      "  wf_flow_result: 'Tâche unique · jusqu\\'au résultat',",
      "  wf_flow_result_desc: 'Soumettre ou téléverser une entrée → traitement → résultat (sans validation ni projet) ; réexécutable.',",
      "  wf_flow_answer: 'Questions-réponses · jusqu\\'à la réponse',",
      "  wf_flow_answer_desc: 'Poser directement une question → réponse issue de la base de connaissances ; en continu.',",
    ],
  };
  for (const [lang, add] of Object.entries(MAP)) {
    const rel = 'console/src/i18n/' + lang + '.js';
    const p = R(rel);
    let s = fs.readFileSync(p, 'utf8');
    const arr = s.split('\n');
    const i = arr.findIndex((l) => l.trim().startsWith('wf_status_hint:'));
    must(i > 0, rel + ' 未找到 wf_status_hint 锚点');
    arr.splice(i + 1, 0, ...add);
    fs.writeFileSync(p, arr.join('\n'));
    console.log('✓ i18n ' + lang + '：10 个 wf_flow* key 已加');
  }
}

console.log('\nT27.2 补丁应用完成');
