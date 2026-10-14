/**
 * 工单 AI 自动处理 · 前端（console：详情头部状态/按钮 + api + i18n 五语）
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = p(rel);
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- 1) api.js 已由 fix-api-js-20261005.cjs 补齐（setWorkflowCover 漏网 + autoProcessTicket），此处跳过 ----------

// ---------- 2) TicketsPage ----------
patch('console/src/pages/TicketsPage.jsx', [
  // import 图标
  [
    "import AutoReplyDialog from '../components/AutoReplyDialog';",
    "import AutoReplyDialog from '../components/AutoReplyDialog';\nimport AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';",
    'import 图标',
  ],
  // state + 处理函数（load 函数之后插入——锚点用 load 结束特征；改为挂在某个已知 state 旁）
  [
    "  useEffect(() => { setAtt([]); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps",
    [
      "  useEffect(() => { setAtt([]); }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps",
      '  const [aiBusy, setAiBusy] = useState(false); // AI 自动处理进行中',
      '  /** 提需求工单 → AI 自动建工作流（把用户第一段话交给兜底模型；生成后仅该用户可见） */',
      '  const doAutoProcess = async (id) => {',
      '    setAiBusy(true);',
      '    setError(null);',
      '    try {',
      '      const r = await api.autoProcessTicket(id);',
      "      setNotice(t('tk_ai_ok', { name: r.name || r.mode || '' }));",
      '      await load(true);',
      '    } catch (e) {',
      '      setError(e.message);',
      '    } finally {',
      '      setAiBusy(false);',
      '    }',
      '  };',
    ].join('\n'),
    'state + doAutoProcess',
  ],
  // 详情头部：TypeTag 之后插入 AI 处理状态/按钮
  [
    "                  <TypeTag label={t(`tk_type_${active.type}`)} />",
    [
      '                  <TypeTag label={t(`tk_type_${active.type}`)} />',
      '                  {/* 提需求工单：AI 自动处理（用户第一段话 → 专属工作流，仅提交者可见） */}',
      "                  {active.type === 'workflow' && (",
      '                    active.ai_result ? (',
      '                      <Tooltip title={t(\'tk_ai_done_hint\')}>',
      '                        <Chip size="small" color="success" variant="outlined" label={t(\'tk_ai_done\')} />',
      '                      </Tooltip>',
      '                    ) : (',
      '                      <Button size="small" variant="outlined" color="primary"',
      '                        startIcon={aiBusy ? <CircularProgress size={12} /> : <AutoAwesomeOutlinedIcon />}',
      '                        disabled={aiBusy}',
      '                        onClick={() => doAutoProcess(active.id)}>',
      "                        {aiBusy ? t('tk_ai_running') : t('tk_ai_btn')}",
      '                      </Button>',
      '                    )',
      '                  )}',
    ].join('\n'),
    '详情头部按钮',
  ],
]);
done('console TicketsPage：状态 Chip + AI 按钮');

console.log('\n前端补丁完成');
