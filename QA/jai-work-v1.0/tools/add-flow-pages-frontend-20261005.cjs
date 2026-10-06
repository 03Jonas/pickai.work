/**
 * T27 第二波前端接线：
 * 1) api.js：新增 askQa（问答型）
 * 2) WizardPage：提交时带上该工作流的 flow
 * 3) App.jsx：startChat 按 flow 分流（full→chat / result→task / answer→qa）+ 渲染两个新页面
 * 4) app i18n 五语：TaskPage / QaPage 文案
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

/* 1) api.js */
{
  const p = R('app/src/api.js');
  let s = fs.readFileSync(p, 'utf8');
  const a = "  submitTicket(payload) { return post('/tickets', payload); },";
  must(s.includes(a), 'api.js submitTicket 锚点缺失');
  s = s.replace(a, [
    '  // 问答型（flow=answer）：直接提问 → 依据该工作流挂载的知识库作答（不走构建链路）',
    '  askQa(payload) { return post(\'/qa\', payload); },',
    a,
  ].join('\n'));
  fs.writeFileSync(p, s);
  console.log('✓ api.js：askQa 已加');
}

/* 2) WizardPage：带上 flow */
{
  const p = R('app/src/pages/WizardPage.jsx');
  let s = fs.readFileSync(p, 'utf8');
  const a = '      project_name: projectName.trim(),';
  must(s.includes(a), 'WizardPage project_name 锚点缺失');
  s = s.replace(a, a + "\n      // v4 工作形态：用户端据此决定进哪套外壳（项目型向导 / 单次任务页 / 问答页）\n      flow: type.flow || 'full',");
  fs.writeFileSync(p, s);
  console.log('✓ WizardPage.jsx：start() 已带 flow');
}

/* 3) App.jsx */
{
  const p = R('app/src/App.jsx');
  let s = fs.readFileSync(p, 'utf8');

  // 3.1 import
  const i1 = "import ProjectPage from './pages/ProjectPage';";
  must(s.includes(i1), 'App.jsx import 锚点缺失');
  s = s.replace(i1, i1 + "\nimport TaskPage from './pages/TaskPage';\nimport QaPage from './pages/QaPage';");

  // 3.2 startChat 分流
  const c1 = [
    '  const startChat = (w) => {',
    '    clearFlowArtifacts();',
    "    if (w?.type !== 'iterate') setProjectRow(null);",
    '    setWizard(w);',
    "    setPhase('chat');",
    '  };',
  ].join('\n');
  must(s.includes(c1), 'App.jsx startChat 锚点缺失');
  s = s.replace(c1, [
    '  const startChat = (w) => {',
    '    clearFlowArtifacts();',
    "    if (w?.type !== 'iterate') setProjectRow(null);",
    '    setWizard(w);',
    '    // v4 工作形态分流：项目型走原有向导流程；单次任务型进任务页；问答型进问答页',
    "    const flow = w?.flow || 'full';",
    "    if (flow === 'answer') { setPhase('qa'); return; }",
    "    if (flow === 'result') { setPhase('task'); return; }",
    "    setPhase('chat');",
    '  };',
  ].join('\n'));

  // 3.3 渲染两个新页面（插在 chat 分支之前）
  const r1 = "        {phase === 'chat' && (\n          <ChatPage";
  must(s.includes(r1), 'App.jsx chat 渲染锚点缺失');
  s = s.replace(r1, [
    '        {phase === \'task\' && (',
    '          <TaskPage',
    '            wizard={wizard}',
    '            user={user}',
    "            onBack={() => setPhase('wizard')}",
    '            onDone={(taskId) => { setBuildTaskId(taskId); setPhase(\'build\'); }}',
    '          />',
    '        )}',
    "        {phase === 'qa' && (",
    '          <QaPage',
    '            wizard={wizard}',
    '            user={user}',
    "            onBack={() => setPhase('wizard')}",
    '            onFeedback={() => setFbOpen(true)}',
    '          />',
    '        )}',
    r1,
  ].join('\n'));

  fs.writeFileSync(p, s);
  console.log('✓ App.jsx：分流 + 两个新页面已接');
}

/* 4) app i18n 五语 */
{
  const MAP = {
    zh: [
      "  flow_result: '单次任务',",
      "  flow_answer: '知识问答',",
      "  task_untitled: '未命名任务',",
      "  task_subtitle: '将按「{name}」工作流的既定规范处理你提交的内容',",
      "  task_f_desc: '任务说明',",
      "  task_no_desc: '（未填写说明，将按素材内容处理）',",
      "  task_f_material: '素材',",
      "  task_material_chars: '已读取 {n} 字',",
      "  task_no_material: '（未上传素材）',",
      "  task_f_output: '交付方式',",
      "  task_output_hint: '处理完直接给出结果，可下载带走；不会建项目，也不进项目列表。',",
      "  task_start: '开始处理',",
      "  task_preparing: '准备中…',",
      "  task_stage_prd: '正在理解你提交的内容…',",
      "  task_stage_confirm: '正在确认需求…',",
      "  task_stage_build: '正在处理并生成结果…',",
      "  task_fail_prd: '内容理解失败，请重试',",
      "  task_fail_confirm: '需求确认失败，请重试',",
      "  task_fail_build: '启动处理失败，请重试',",
      "  task_tip: '这类工作流是「给一批输入、拿一份结果」——想再跑一遍，回「新工作」重新提交即可。',",
      "  qa_subtitle: '直接提问，我会依据这个工作流挂载的知识库作答',",
      "  qa_to_human: '转人工',",
      "  qa_empty_title: '有什么想问的？',",
      "  qa_empty_sub: '例如：退换货怎么走流程？发票怎么开？',",
      "  qa_thinking: '正在查资料…',",
      "  qa_no_answer_hint: '没解决你的问题？可以转人工客服继续。',",
      "  qa_placeholder: '输入你的问题…（Enter 发送）',",
      "  qa_scope_hint: '回答基于该工作流的知识库，可能不覆盖所有情况。',",
      "  qa_fail: '回答失败，请重试',",
      "  qa_empty: '（没有拿到回答）',",
    ],
    en: [
      "  flow_result: 'One-shot task',",
      "  flow_answer: 'Q&A',",
      "  task_untitled: 'Untitled task',",
      "  task_subtitle: 'Your input will be processed following the \"{name}\" workflow',",
      "  task_f_desc: 'Description',",
      "  task_no_desc: '(No description — will process the material as-is)',",
      "  task_f_material: 'Material',",
      "  task_material_chars: '{n} characters read',",
      "  task_no_material: '(No material uploaded)',",
      "  task_f_output: 'Delivery',",
      "  task_output_hint: 'The result is returned directly and can be downloaded; no project is created.',",
      "  task_start: 'Start',",
      "  task_preparing: 'Preparing…',",
      "  task_stage_prd: 'Understanding your input…',",
      "  task_stage_confirm: 'Confirming requirements…',",
      "  task_stage_build: 'Processing and generating the result…',",
      "  task_fail_prd: 'Failed to understand the input, please retry',",
      "  task_fail_confirm: 'Failed to confirm requirements, please retry',",
      "  task_fail_build: 'Failed to start processing, please retry',",
      "  task_tip: 'This workflow takes a batch of input and returns one result. To run it again, submit new input from New work.',",
      "  qa_subtitle: 'Ask directly — answers come from the knowledge base attached to this workflow',",
      "  qa_to_human: 'Human agent',",
      "  qa_empty_title: 'What would you like to ask?',",
      "  qa_empty_sub: 'e.g. How do returns work? How do I get an invoice?',",
      "  qa_thinking: 'Looking it up…',",
      "  qa_no_answer_hint: 'Not solved? Continue with a human agent.',",
      "  qa_placeholder: 'Type your question… (Enter to send)',",
      "  qa_scope_hint: 'Answers are based on this workflow\\'s knowledge base and may not cover every case.',",
      "  qa_fail: 'Failed to answer, please retry',",
      "  qa_empty: '(no answer received)',",
    ],
    th: [
      "  flow_result: 'งานครั้งเดียว',",
      "  flow_answer: 'ถามตอบความรู้',",
      "  task_untitled: 'งานไม่มีชื่อ',",
      "  task_subtitle: 'จะประมวลผลข้อมูลของคุณตามรูปแบบของเวิร์กโฟลว์ «{name}»',",
      "  task_f_desc: 'คำอธิบายงาน',",
      "  task_no_desc: '(ไม่ได้กรอกคำอธิบาย จะประมวลผลตามเนื้อหาที่ส่งมา)',",
      "  task_f_material: 'ข้อมูล',",
      "  task_material_chars: 'อ่านแล้ว {n} ตัวอักษร',",
      "  task_no_material: '(ไม่ได้อัปโหลดข้อมูล)',",
      "  task_f_output: 'การส่งมอบ',",
      "  task_output_hint: 'ผลลัพธ์จะแสดงทันทีและดาวน์โหลดได้ ไม่สร้างโปรเจกต์',",
      "  task_start: 'เริ่มประมวลผล',",
      "  task_preparing: 'กำลังเตรียม…',",
      "  task_stage_prd: 'กำลังทำความเข้าใจเนื้อหาของคุณ…',",
      "  task_stage_confirm: 'กำลังยืนยันความต้องการ…',",
      "  task_stage_build: 'กำลังประมวลผลและสร้างผลลัพธ์…',",
      "  task_fail_prd: 'ทำความเข้าใจเนื้อหาไม่สำเร็จ กรุณาลองใหม่',",
      "  task_fail_confirm: 'ยืนยันความต้องการไม่สำเร็จ กรุณาลองใหม่',",
      "  task_fail_build: 'เริ่มประมวลผลไม่สำเร็จ กรุณาลองใหม่',",
      "  task_tip: 'เวิร์กโฟลว์แบบนี้คือ «ส่งข้อมูลชุดหนึ่ง รับผลลัพธ์หนึ่งชุด» ต้องการรันอีกครั้งให้กลับไปที่ งานใหม่',",
      "  qa_subtitle: 'ถามได้เลย คำตอบจะอ้างอิงจากฐานความรู้ที่ผูกกับเวิร์กโฟลว์นี้',",
      "  qa_to_human: 'คุยกับเจ้าหน้าที่',",
      "  qa_empty_title: 'อยากถามอะไรดี?',",
      "  qa_empty_sub: 'เช่น คืนสินค้าต้องทำอย่างไร? ขอใบกำกับภาษีได้ไหม?',",
      "  qa_thinking: 'กำลังค้นข้อมูล…',",
      "  qa_no_answer_hint: 'ยังไม่ตอบโจทย์? คุยกับเจ้าหน้าที่ต่อได้',",
      "  qa_placeholder: 'พิมพ์คำถาม… (Enter เพื่อส่ง)',",
      "  qa_scope_hint: 'คำตอบอ้างอิงจากฐานความรู้ของเวิร์กโฟลว์นี้อาจไม่ครอบคลุมทุกกรณี',",
      "  qa_fail: 'ตอบไม่สำเร็จ กรุณาลองใหม่',",
      "  qa_empty: '(ไม่ได้รับคำตอบ)',",
    ],
    ms: [
      "  flow_result: 'Tugasan sekali',",
      "  flow_answer: 'Soal jawab',",
      "  task_untitled: 'Tugasan tanpa nama',",
      "  task_subtitle: 'Input anda akan diproses mengikut aliran kerja «{name}»',",
      "  task_f_desc: 'Keterangan',",
      "  task_no_desc: '(Tiada keterangan — akan memproses bahan seperti adanya)',",
      "  task_f_material: 'Bahan',",
      "  task_material_chars: '{n} aksara dibaca',",
      "  task_no_material: '(Tiada bahan dimuat naik)',",
      "  task_f_output: 'Penyerahan',",
      "  task_output_hint: 'Hasil dipulangkan terus dan boleh dimuat turun; tiada projek dicipta.',",
      "  task_start: 'Mula proses',",
      "  task_preparing: 'Menyediakan…',",
      "  task_stage_prd: 'Memahami input anda…',",
      "  task_stage_confirm: 'Mengesahkan keperluan…',",
      "  task_stage_build: 'Memproses dan menjana hasil…',",
      "  task_fail_prd: 'Gagal memahami input, sila cuba lagi',",
      "  task_fail_confirm: 'Gagal mengesahkan keperluan, sila cuba lagi',",
      "  task_fail_build: 'Gagal memulakan proses, sila cuba lagi',",
      "  task_tip: 'Aliran kerja jenis ini menerima satu kelompok input dan memulangkan satu hasil. Untuk ulang, hantar input baharu dari Kerja baharu.',",
      "  qa_subtitle: 'Tanya terus — jawapan berdasarkan pangkalan pengetahuan aliran kerja ini',",
      "  qa_to_human: 'Ejen manusia',",
      "  qa_empty_title: 'Apa yang anda ingin tanya?',",
      "  qa_empty_sub: 'Contoh: Bagaimana proses pemulangan? Bagaimana dapatkan invois?',",
      "  qa_thinking: 'Sedang mencari…',",
      "  qa_no_answer_hint: 'Belum selesai? Sambung dengan ejen manusia.',",
      "  qa_placeholder: 'Taip soalan… (Enter untuk hantar)',",
      "  qa_scope_hint: 'Jawapan berdasarkan pangkalan pengetahuan aliran kerja ini dan mungkin tidak merangkumi semua kes.',",
      "  qa_fail: 'Gagal menjawab, sila cuba lagi',",
      "  qa_empty: '(tiada jawapan diterima)',",
    ],
    fr: [
      "  flow_result: 'Tâche unique',",
      "  flow_answer: 'Questions-réponses',",
      "  task_untitled: 'Tâche sans nom',",
      "  task_subtitle: 'Votre saisie sera traitée selon le flux « {name} »',",
      "  task_f_desc: 'Description',",
      "  task_no_desc: '(Aucune description — le contenu sera traité tel quel)',",
      "  task_f_material: 'Contenu',",
      "  task_material_chars: '{n} caractères lus',",
      "  task_no_material: '(Aucun contenu téléversé)',",
      "  task_f_output: 'Livraison',",
      "  task_output_hint: 'Le résultat est renvoyé directement et téléchargeable ; aucun projet n\\'est créé.',",
      "  task_start: 'Démarrer',",
      "  task_preparing: 'Préparation…',",
      "  task_stage_prd: 'Analyse de votre saisie…',",
      "  task_stage_confirm: 'Confirmation des besoins…',",
      "  task_stage_build: 'Traitement et génération du résultat…',",
      "  task_fail_prd: 'Échec de l\\'analyse, veuillez réessayer',",
      "  task_fail_confirm: 'Échec de la confirmation, veuillez réessayer',",
      "  task_fail_build: 'Échec du démarrage, veuillez réessayer',",
      "  task_tip: 'Ce flux prend un lot de saisies et renvoie un résultat unique. Pour recommencer, soumettez une nouvelle saisie depuis Nouveau travail.',",
      "  qa_subtitle: 'Posez votre question — les réponses proviennent de la base de connaissances de ce flux',",
      "  qa_to_human: 'Conseiller',",
      "  qa_empty_title: 'Que souhaitez-vous demander ?',",
      "  qa_empty_sub: 'Ex. : Comment se passe un retour ? Comment obtenir une facture ?',",
      "  qa_thinking: 'Recherche en cours…',",
      "  qa_no_answer_hint: 'Pas résolu ? Poursuivez avec un conseiller.',",
      "  qa_placeholder: 'Saisissez votre question… (Entrée pour envoyer)',",
      "  qa_scope_hint: 'Les réponses s\\'appuient sur la base de connaissances de ce flux et peuvent ne pas couvrir tous les cas.',",
      "  qa_fail: 'Échec de la réponse, veuillez réessayer',",
      "  qa_empty: '(aucune réponse reçue)',",
    ],
  };
  for (const [lang, add] of Object.entries(MAP)) {
    const rel = 'app/src/i18n/' + lang + '.js';
    const p = R(rel);
    let s = fs.readFileSync(p, 'utf8');
    const arr = s.split('\n');
    const i = arr.findIndex((l) => l.trim().startsWith('w_back:'));
    must(i > 0, rel + ' 未找到 w_back 锚点');
    arr.splice(i + 1, 0, ...add);
    fs.writeFileSync(p, arr.join('\n'));
    console.log('✓ i18n ' + lang + '：' + add.length + ' 个 key 已加');
  }
}

console.log('\n第二波前端接线完成');
