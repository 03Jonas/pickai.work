/** QaPanel 无框模式（2026-10-12）：首页右栏内嵌时去掉外框 + 头部/底部两条分隔线
 *  独立问答页（QaPage）仍保留边框与分隔线（不传 bare）。 */
const fs = require('fs');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = root + rel;
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 70))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// 1) props 加 bare
patch('app/src/components/QaPanel.jsx', [
  [
    "  // desc 模式下传了才给编辑按钮（保存由父组件落库，返回 Promise<boolean> 决定是否退出编辑态）\n  onSaveDescription,\n}) {",
    [
      '  // desc 模式下传了才给编辑按钮（保存由父组件落库，返回 Promise<boolean> 决定是否退出编辑态）',
      '  onSaveDescription,',
      '  // bare = 无框模式（2026-10-12）：嵌在已有卡片里（首页右栏）时不再自带边框与分隔线，避免「框中框」',
      '  bare = false,',
      '}) {',
    ].join('\n'),
    'props bare',
  ],
]);

// 2) 外层边框条件化
patch('app/src/components/QaPanel.jsx', [
  [
    "        border: '1px solid',\n        borderColor: th.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',\n        borderRadius: '16px', overflow: 'hidden',",
    [
      "        border: bare ? 'none' : '1px solid',",
      "        borderColor: th.palette.mode === 'dark' ? '#343A45' : '#EDF0F5',",
      "        borderRadius: bare ? 0 : '16px', overflow: 'hidden',",
    ].join('\n'),
    '外层边框',
  ],
]);

// 3) 两处头部下边线条件化（114 desc / 171 full，文本相同 → 全部替换）
{
  const f = root + 'app/src/components/QaPanel.jsx';
  let s = fs.readFileSync(f, 'utf8');
  const OLD = "<Box sx={{ px: 2, pt: 1.5, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>";
  const NEW = "<Box sx={{ px: 2, pt: 1.5, pb: 1.5, borderBottom: bare ? 'none' : '1px solid', borderColor: 'divider', flexShrink: 0 }}>";
  const n = (s.match(new RegExp(OLD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  if (!n) { console.log('  ✗ 头部锚点缺失'); process.exit(1); }
  s = s.split(OLD).join(NEW);
  fs.writeFileSync(f, s);
  done('头部下边线条件化（' + n + ' 处）');
}

// 4) 底部输入区上边线条件化
patch('app/src/components/QaPanel.jsx', [
  [
    "<Box sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', flexShrink: 0 }}>",
    "<Box sx={{ p: 1.5, borderTop: bare ? 'none' : '1px solid', borderColor: 'divider', bgcolor: 'background.paper', flexShrink: 0 }}>",
    '底部上边线',
  ],
]);
done('底部上边线条件化');

// 5) ProjectPage 内嵌调用传 bare
patch('app/src/pages/ProjectPage.jsx', [
  [
    '              headerMode="desc"\n              onSaveDescription={saveDesc}\n            />',
    [
      '              headerMode="desc"',
      '              onSaveDescription={saveDesc}',
      '              bare // 首页右栏已是卡片：不再自带外框与分隔线（去掉上下两处线框）',
      '            />',
    ].join('\n'),
    'ProjectPage 传 bare',
  ],
]);
done('ProjectPage：内嵌调用传 bare');

console.log('\n完成');
