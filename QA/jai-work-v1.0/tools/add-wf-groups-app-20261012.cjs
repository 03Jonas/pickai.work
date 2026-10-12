/** 工作流分组 · 用户端标签筛选（2026-10-12）：WorkflowCards 加分组标签行 + app i18n */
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

// ---------- 1) WorkflowCards：标签聚合 + 筛选 ----------
patch('app/src/components/WorkflowCards.jsx', [
  [
    "  /** 封面：中台配图优先，否则双色文件夹 SVG（卡片/列表共用一份画法） */",
    [
      '  // ---- 分组标签（2026-10-12）----',
      '  // 分组由中台维护、随卡片下发（wfGroupId / wfGroupName）；用户端只做**展示与筛选**，不改可见性：',
      '  // 能看到的卡片 = 服务端已按可见范围（公开 / 分组 / 个人）过滤过的集合，标签只在这个集合内再切分。',
      '  // 规则：只列出「该用户可见工作流」实际涉及的分组（空组不出现）；未分组的工作流归入「其他」；',
      '  //       标签行仅在多于一个标签时渲染（只有「全部」时隐藏，不给界面添噪音）。',
      '  const groupTags = React.useMemo(() => {',
      '    const map = new Map(); // groupId → { id, name, count }',
      '    let noneCount = 0;',
      '    for (const tp of types) {',
      '      if (tp.wfGroupId && tp.wfGroupName) {',
      '        const it = map.get(tp.wfGroupId) || { id: tp.wfGroupId, name: tp.wfGroupName, count: 0 };',
      '        it.count += 1;',
      '        map.set(tp.wfGroupId, it);',
      '      } else noneCount += 1;',
      '    }',
      "    const tags = [{ id: 'all', name: null, count: types.length }];",
      '    for (const g of map.values()) tags.push(g);',
      "    if (noneCount) tags.push({ id: '__none__', name: null, count: noneCount });",
      '    return tags;',
      '  }, [types, t]);',
      '',
      "  const [tag, setTag] = React.useState('all');",
      "  const effTag = groupTags.some((g) => g.id === tag) ? tag : 'all'; // 卡片集合变化后标签失效 → 自动回「全部」",
      "  const shownTypes = effTag === 'all'",
      '    ? types',
      "    : types.filter((tp) => (effTag === '__none__'",
      '      ? !(tp.wfGroupId && tp.wfGroupName)',
      '      : tp.wfGroupId === effTag));',
      '',
      '  /** 封面：中台配图优先，否则双色文件夹 SVG（卡片/列表共用一份画法） */',
    ].join('\n'),
    '标签聚合',
  ],
  // 标签行 JSX（顶部操作行之后）
  [
    '      </Box>\n\n      {/* 列表视图：一行一个（紧凑，工作流多时快速找） */}',
    [
      '      </Box>',
      '',
      '      {/* 分组标签：点击仅显示该组下可见的工作流（单组时不渲染，避免视觉噪音） */}',
      '      {groupTags.length > 1 && (',
      '        <Stack direction="row" spacing={0.75} sx={{ mb: 1.25, flexWrap: \'wrap\', rowGap: 0.75 }}>',
      '          {groupTags.map((g) => (',
      '            <Chip',
      '              key={g.id}',
      '              size="small"',
      '              clickable',
      "              label={`${g.id === 'all' ? t('w_tag_all') : (g.id === '__none__' ? t('w_tag_other') : g.name)} · ${g.count}`}",
      "              color={effTag === g.id ? 'primary' : 'default'}",
      "              variant={effTag === g.id ? 'filled' : 'outlined'}",
      '              onClick={() => setTag(g.id)}',
      '            />',
      '          ))}',
      '        </Stack>',
      '      )}',
      '',
      '      {/* 列表视图：一行一个（紧凑，工作流多时快速找） */}',
    ].join('\n'),
    '标签行 JSX',
  ],
  // 两处 types.map → shownTypes.map
  ['          {types.map((tp) => (', '          {shownTypes.map((tp) => ('],
]);
// 第二处（card 视图）单独替换
{
  const f = root + 'app/src/components/WorkflowCards.jsx';
  let s = fs.readFileSync(f, 'utf8');
  const n = (s.match(/\{types\.map\(\(tp\) => \(/g) || []).length;
  s = s.replace(/\{types\.map\(\(tp\) => \(/g, '{shownTypes.map((tp) => (');
  fs.writeFileSync(f, s);
  done('列表/卡片两视图均改用过滤后集合（替换 ' + n + ' 处；原文中 types.map 用法剩余 ' + (s.match(/\{types\.map/g) || []).length + '）');
}

// ---------- 2) app i18n 五语 ----------
{
  const dir = root + 'app/src/i18n/';
  const MAP = {
    'zh.js': { w_tag_all: '全部', w_tag_other: '其他' },
    'en.js': { w_tag_all: 'All', w_tag_other: 'Others' },
    'th.js': { w_tag_all: 'ทั้งหมด', w_tag_other: 'อื่น ๆ' },
    'ms.js': { w_tag_all: 'Semua', w_tag_other: 'Lain-lain' },
    'fr.js': { w_tag_all: 'Tous', w_tag_other: 'Autres' },
  };
  for (const [fname, kv] of Object.entries(MAP)) {
    let s = fs.readFileSync(dir + fname, 'utf8');
    if (s.includes('w_tag_all')) { console.log('· ' + fname + ' 已存在'); continue; }
    const anchor = s.indexOf("  w_back:");
    if (anchor < 0) { console.log('✗ app i18n 锚点缺失 ' + fname); process.exit(1); }
    const block = Object.entries(kv).map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',').join('\n');
    s = s.slice(0, anchor) + block + '\n' + s.slice(anchor);
    fs.writeFileSync(dir + fname, s);
    console.log('✓ ' + fname);
  }
  done('app i18n 五语：标签文案');
}

console.log('\n完成');
