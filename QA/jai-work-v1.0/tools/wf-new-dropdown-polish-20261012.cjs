/** 「新建工作流」下拉菜单 · 方案 A 美化（2026-10-12）
 * 圆角 14 / 项高 52 / 32px 图标底衬 / 主标题 + 副说明 / 悬停浅橙底 + 橙图标橙标题 */
const fs = require('fs');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
const f = root + 'console/src/pages/WorkflowsPage.jsx';
let s = fs.readFileSync(f, 'utf8');

const OLD = [
  "          {/* 「新建工作流」下拉：单个 / 批量 */}",
  '          <Menu anchorEl={newMenuEl} open={!!newMenuEl} onClose={() => setNewMenuEl(null)}>',
  '            <MenuItem sx={{ gap: 1.25 }} onClick={() => {',
  '              setNewMenuEl(null);',
  "              setDraft(EMPTY_DRAFT); setDraftFlow('full'); setFlowEdited(false);",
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
].join('\n');

if (!s.includes(OLD)) { console.log('✗ 下拉菜单锚点缺失'); process.exit(1); }

// 项样式（图标底衬 + 标题悬停变橙）
const ITEM_SX = [
  '                alignItems: \'flex-start\', gap: 1.25, py: 1, px: 1.25, borderRadius: \'10px\',',
  '                \'&:hover\': { bgcolor: \'rgba(255,102,51,0.07)\' },',
  '                \'&:hover .wf-new-ico\': { bgcolor: \'#FFE3D6\', color: \'#FF6633\' },',
  '                \'&:hover .wf-new-title\': { color: \'#FF6633\' },',
].join('\n');
const icoSx = [
  "  width: 32, height: 32, borderRadius: '9px', flexShrink: 0,",
  "  bgcolor: 'action.hover', color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'center',",
  "  transition: 'all 0.15s ease',",
].join('\n');

const NEW = [
  '          {/* 「新建工作流」下拉：单个 / 批量（方案 A：图标底衬 + 说明行，悬停高亮） */}',
  '          <Menu',
  '            anchorEl={newMenuEl} open={!!newMenuEl} onClose={() => setNewMenuEl(null)}',
  '            slotProps={{',
  '              paper: {',
  '                sx: {',
  '                  mt: 0.75, minWidth: 264, p: 0.75, borderRadius: \'14px\',',
  '                  border: \'1px solid\', borderColor: \'divider\',',
  '                  boxShadow: \'0 12px 32px rgba(31,41,55,0.12)\',',
  '                  \'& .MuiList-root\': { p: 0 },',
  '                },',
  '              },',
  '            }}',
  '          >',
  '            <MenuItem sx={{',
  ITEM_SX,
  '            }} onClick={() => {',
  '              setNewMenuEl(null);',
  "              setDraft(EMPTY_DRAFT); setDraftFlow('full'); setFlowEdited(false);",
  "              setPendingDraft(null); setScene(''); setDraftMsg(null); setCreateMsg(null);",
  '              setCreateOpen(true);',
  '            }}>',
  '              <Box className="wf-new-ico" sx={{',
  icoSx,
  '              }}>',
  '                <AddIcon sx={{ fontSize: 17 }} />',
  '              </Box>',
  '              <Box sx={{ minWidth: 0 }}>',
  '                <Typography className="wf-new-title" sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}>',
  "                  {t('wf_new_single')}",
  '                </Typography>',
  '                <Typography sx={{ fontSize: 12, color: \'text.secondary\', lineHeight: 1.5 }}>',
  "                  {t('wf_new_single_desc')}",
  '                </Typography>',
  '              </Box>',
  '            </MenuItem>',
  '            <MenuItem sx={{',
  ITEM_SX,
  '            }} onClick={() => {',
  '              setNewMenuEl(null);',
  '              setCreateMsg(null); setBatchOpen(true);',
  '            }}>',
  '              <Box className="wf-new-ico" sx={{',
  icoSx,
  '              }}>',
  '                <AutoAwesomeOutlinedIcon sx={{ fontSize: 17 }} />',
  '              </Box>',
  '              <Box sx={{ minWidth: 0 }}>',
  '                <Typography className="wf-new-title" sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}>',
  "                  {t('wf_new_batch')}",
  '                </Typography>',
  '                <Typography sx={{ fontSize: 12, color: \'text.secondary\', lineHeight: 1.5 }}>',
  "                  {t('wf_new_batch_desc')}",
  '                </Typography>',
  '              </Box>',
  '            </MenuItem>',
  '          </Menu>',
].join('\n');

s = s.replace(OLD, NEW);
fs.writeFileSync(f, s);
done('WorkflowsPage：方案 A 菜单样式');

// i18n 副说明（五语）
{
  const dir = root + 'console/src/i18n/';
  const MAP = {
    'zh.js': { wf_new_single_desc: '用 AI 生成一个工作流', wf_new_batch_desc: '一次生成多个工作流' },
    'en.js': { wf_new_single_desc: 'Create one workflow with AI', wf_new_batch_desc: 'Generate several workflows at once' },
    'th.js': { wf_new_single_desc: 'สร้างเวิร์กโฟลว์ด้วย AI', wf_new_batch_desc: 'สร้างหลายเวิร์กโฟลว์พร้อมกัน' },
    'ms.js': { wf_new_single_desc: 'Jana satu aliran kerja dengan AI', wf_new_batch_desc: 'Jana beberapa aliran kerja sekali gus' },
    'fr.js': { wf_new_single_desc: "Créer un workflow avec l'IA", wf_new_batch_desc: "Générer plusieurs workflows d'un coup" },
  };
  for (const [fname, kv] of Object.entries(MAP)) {
    let t = fs.readFileSync(dir + fname, 'utf8');
    if (t.includes('wf_new_single_desc')) { console.log('· ' + fname + ' 已存在'); continue; }
    const anchor = t.indexOf('  wf_new_single:');
    if (anchor < 0) { console.log('✗ i18n 锚点缺失 ' + fname); process.exit(1); }
    const lineEnd = t.indexOf('\n', anchor) + 1;
    const block = Object.entries(kv).map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',').join('\n') + '\n';
    t = t.slice(0, lineEnd) + block + t.slice(lineEnd);
    fs.writeFileSync(dir + fname, t);
    console.log('✓ ' + fname);
  }
  done('i18n 五语：副说明文案');
}
console.log('\n完成');
