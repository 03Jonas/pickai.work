/** 「新建工作流」改下拉菜单（单个/批量），减少顶部按钮（2026-10-12） */
const fs = require('fs');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
const f = root + 'console/src/pages/WorkflowsPage.jsx';
let s = fs.readFileSync(f, 'utf8');
function rep(oldStr, newStr, label) {
  if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失：' + (label || oldStr.slice(0, 70))); process.exit(1); }
  s = s.replace(oldStr, newStr);
}

// 1) import 下箭头图标
rep("import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';",
  "import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';\nimport ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';",
  'ArrowDropDown 图标');

// 2) state
rep('  const [moveMode, setMoveMode] = useState(false);',
  "  const [newMenuEl, setNewMenuEl] = useState(null); // 「新建工作流」下拉菜单锚点\n  const [moveMode, setMoveMode] = useState(false);",
  'newMenuEl state');

// 3) 两个按钮 → 一个下拉按钮
rep(
  [
    "          <Button variant=\"contained\" startIcon={<AddIcon />} onClick={() => { setDraft(EMPTY_DRAFT); setDraftFlow('full'); setFlowEdited(false); setPendingDraft(null); setScene(''); setDraftMsg(null); setCreateMsg(null); setCreateOpen(true); }}>",
    "            {t('wf_new')}",
    '          </Button>',
    "          <Button variant=\"contained\" startIcon={<AutoAwesomeOutlinedIcon />} onClick={() => { setCreateMsg(null); setBatchOpen(true); }}>",
    "            {t('wf_batch')}",
    '          </Button>',
  ].join('\n'),
  [
    '          {/* 新建：下拉菜单（单个 / 批量），避免顶部堆积过多按钮 */}',
    '          <Button variant="contained" startIcon={<AddIcon />} endIcon={<ArrowDropDownIcon />}',
    '            onClick={(e) => { setCreateMsg(null); setNewMenuEl(e.currentTarget); }}>',
    "            {t('wf_new')}",
    '          </Button>',
  ].join('\n'),
  '按钮合并');

// 4) 下拉菜单（放 dialogs 块内，分组弹窗之前）
rep(
  '          {/* 分组：新建 / 重命名（组名唯一，系统分组不可改） */}',
  [
    '          {/* 「新建工作流」下拉：单个 / 批量 */}',
    '          <Menu anchorEl={newMenuEl} open={!!newMenuEl} onClose={() => setNewMenuEl(null)}>',
    '            <MenuItem sx={{ gap: 1.25 }} onClick={() => {',
    '              setNewMenuEl(null);',
    '              setDraft(EMPTY_DRAFT); setDraftFlow(\'full\'); setFlowEdited(false);',
    "              setPendingDraft(null); setScene(''); setDraftMsg(null); setCreateMsg(null);",
    '              setCreateOpen(true);',
    '            }}>',
    '              <AddIcon fontSize="small" />',
    "              {t('wf_new_single')}",
    '            </MenuItem>',
    '            <MenuItem sx={{ gap: 1.25 }} onClick={() => {',
    '              setNewMenuEl(null);',
    '              setCreateMsg(null); setBatchOpen(true);',
    '            }}>',
    '              <AutoAwesomeOutlinedIcon fontSize="small" />',
    "              {t('wf_new_batch')}",
    '            </MenuItem>',
    '          </Menu>',
    '',
    '          {/* 分组：新建 / 重命名（组名唯一，系统分组不可改） */}',
  ].join('\n'),
  '下拉菜单 JSX');

fs.writeFileSync(f, s);
done('WorkflowsPage：新建按钮改下拉菜单');

// 5) i18n 五语
{
  const dir = root + 'console/src/i18n/';
  const MAP = {
    'zh.js': { wf_new_single: '单个创建工作流', wf_new_batch: '批量创建工作流' },
    'en.js': { wf_new_single: 'Create one workflow', wf_new_batch: 'Batch create workflows' },
    'th.js': { wf_new_single: 'สร้างเวิร์กโฟลว์เดียว', wf_new_batch: 'สร้างเวิร์กโฟลว์หลายรายการ' },
    'ms.js': { wf_new_single: 'Cipta satu aliran kerja', wf_new_batch: 'Cipta aliran kerja secara pukal' },
    'fr.js': { wf_new_single: 'Créer un workflow', wf_new_batch: 'Créer des workflows en lot' },
  };
  for (const [fname, kv] of Object.entries(MAP)) {
    let t = fs.readFileSync(dir + fname, 'utf8');
    if (t.includes('wf_new_single')) { console.log('· ' + fname + ' 已存在'); continue; }
    const anchor = t.indexOf('  wf_new:');
    if (anchor < 0) { console.log('✗ i18n 锚点缺失 ' + fname); process.exit(1); }
    const lineEnd = t.indexOf('\n', anchor) + 1;
    const block = Object.entries(kv).map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',').join('\n') + '\n';
    t = t.slice(0, lineEnd) + block + t.slice(lineEnd);
    fs.writeFileSync(dir + fname, t);
    console.log('✓ ' + fname);
  }
  done('i18n 五语：下拉菜单文案');
}
console.log('\n完成');
