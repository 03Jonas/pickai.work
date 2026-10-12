/** 首页三栏：无缝相接 + 可拖拽调宽（相邻联动、总宽不变）（2026-10-12）
 *  实现要点：
 *  - 容器 gap 0；三栏相邻侧圆角打通 + 边框去掉 → 拼成一个整体（统一浮起阴影移到容器）
 *  - 两条 1px 分隔线即拖拽手柄（命中区 9px，hover 变主色）；拖「左|中」改左栏宽、拖「中|右」改中栏宽，
 *    右栏 flex:1 自动补偿 → 总宽恒定
 *  - 宽度持久化 localStorage；移动端（xs 纵向堆叠）隐藏手柄、恢复各自卡片圆角与阴影
 */
const fs = require('fs');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
const f = root + 'app/src/pages/ProjectPage.jsx';
let s = fs.readFileSync(f, 'utf8');
function rep(oldStr, newStr, label) {
  if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失：' + (label || oldStr.slice(0, 70))); process.exit(1); }
  s = s.replace(oldStr, newStr);
}

// 1) imports
rep("import React, { useEffect, useMemo, useState } from 'react';",
  "import React, { useEffect, useMemo, useRef, useState } from 'react';", 'useRef');
rep("  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress, Alert,\n} from '@mui/material';",
  "  Dialog, DialogTitle, DialogContent, DialogActions, Divider, CircularProgress, Alert, useMediaQuery,\n} from '@mui/material';", 'useMediaQuery');
done('imports');

// 2) 拖拽逻辑（插在 panelH 之前）
rep('  const panelH = { xs: \'auto\', md: \'calc(100vh - 150px)\' };',
  [
    "  // ---- 三栏可拖拽调宽（2026-10-12）----",
    "  // 左栏 w1 / 中栏 w2 受控；右栏 flex:1 自动补偿 → 拖任一手柄时相邻栏联动、总宽不变。宽度持久化。",
    "  const isMd = useMediaQuery((th) => th.breakpoints.up('md'));",
    "  const COLS_KEY = 'jai_proj_cols';",
    "  const [w1, setW1] = useState(() => { try { const v = JSON.parse(localStorage.getItem(COLS_KEY) || '{}'); return Number(v.w1) || 236; } catch { return 236; } });",
    "  const [w2, setW2] = useState(() => { try { const v = JSON.parse(localStorage.getItem(COLS_KEY) || '{}'); return Number(v.w2) || 196; } catch { return 196; } });",
    '  useEffect(() => {',
    "    try { localStorage.setItem(COLS_KEY, JSON.stringify({ w1, w2 })); } catch { /* 隐私模式：静默 */ }",
    '  }, [w1, w2]);',
    "  const W1_MIN = 180, W1_MAX = 460, W2_MIN = 160, W2_MAX = 380;",
    '  const dragRef = useRef(null);',
    "  /** which: 1 = 左|中 手柄（改左栏宽），2 = 中|右 手柄（改中栏宽） */",
    '  const startDrag = (which) => (e) => {',
    '    if (!isMd) return;',
    "    e.preventDefault();",
    "    dragRef.current = { which, startX: e.clientX, startW: which === 1 ? w1 : w2 };",
    "    document.body.style.cursor = 'col-resize';",
    "    document.body.style.userSelect = 'none';",
    '    const move = (ev) => {',
    '      const d = dragRef.current;',
    '      if (!d) return;',
    '      const dx = ev.clientX - d.startX;',
    '      if (d.which === 1) setW1(Math.max(W1_MIN, Math.min(W1_MAX, d.startW + dx)));',
    '      else setW2(Math.max(W2_MIN, Math.min(W2_MAX, d.startW + dx)));',
    '    };',
    '    const up = () => {',
    '      dragRef.current = null;',
    "      document.body.style.cursor = '';",
    "      document.body.style.userSelect = '';",
    "      document.removeEventListener('mousemove', move);",
    "      document.removeEventListener('mouseup', up);",
    '    };',
    "    document.addEventListener('mousemove', move);",
    "    document.addEventListener('mouseup', up);",
    '  };',
    "  /** 1px 分隔线 + 9px 命中区；只在桌面端显示（移动端三栏纵向堆叠，无需拖拽） */",
    '  const ColResizer = ({ onStart }) => (',
    '    <Box',
    '      onMouseDown={onStart}',
    '      sx={{',
    "        display: { xs: 'none', md: 'block' },",
    "        position: 'relative', width: '1px', flexShrink: 0, cursor: 'col-resize',",
    "        bgcolor: 'divider', transition: 'background-color 0.15s ease',",
    "        '&::after': { content: '\"\"', position: 'absolute', top: 0, bottom: 0, left: -4, right: -4 },",
    "        '&:hover, &:active': { bgcolor: 'primary.main' },",
    '      }}',
    '    />',
    '  );',
    '',
    "  const panelH = { xs: 'auto', md: 'calc(100vh - 150px)' };",
  ].join('\n'),
  '拖拽逻辑 + ColResizer');
done('拖拽逻辑');

// 3) 容器：gap 0 + 统一外框浮起
rep("      <Box sx={{ display: 'flex', gap: 2, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' } }}>",
  [
    "      {/* 三栏无缝整体：桌面端 gap 0 + 相邻边圆角打通，浮起阴影统一挂在本容器；移动端恢复各自卡片（gap 2） */}",
    "      <Box sx={{",
    "        display: 'flex', gap: { xs: 2, md: 0 }, alignItems: 'stretch', flexDirection: { xs: 'column', md: 'row' },",
    "        borderRadius: '16px', boxShadow: { xs: 'none', md: CARD_SHADOW },",
    '      }}>',
  ].join('\n'),
  '容器 gap 0');
done('容器');

// 4) 左栏：宽度受控 + 右侧圆角/边框打通 + 阴影交给容器
rep("            ...CARD_SX, ...RAISED_SX, bgcolor: barBg(barP), width: { xs: '100%', md: 236 }, flexShrink: 0,",
  [
    "            ...CARD_SX, bgcolor: barBg(barP), flexShrink: 0,",
    "            boxShadow: { xs: CARD_SHADOW, md: 'none' }, // 桌面端浮起由容器统一承担",
    "            width: { xs: '100%', md: w1 }, // 可拖拽：见 startDrag(1)",
    "            borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),",
    "            borderTopRightRadius: { xs: '16px', md: 0 }, borderBottomRightRadius: { xs: '16px', md: 0 },",
    "            borderRight: { md: 'none' }, // 与中栏无缝相接（分隔线由手柄承担）",
  ].join('\n'),
  '左栏');
done('左栏');

// 5) 手柄 1（左栏 Paper 之后）
rep("        {/* ================= 中栏 · 版本（新建态收起）================= */}",
  [
    "        <ColResizer onStart={startDrag(1)} />",
    '',
    "        {/* ================= 中栏 · 版本（新建态收起）================= */}",
  ].join('\n'),
  '手柄 1');
done('手柄 1');

// 6) 中栏：宽度受控 + 两侧打通
rep("              ...CARD_SX, ...RAISED_SX, bgcolor: barBg(versP), width: { xs: '100%', md: 196 }, flexShrink: 0,",
  [
    "              ...CARD_SX, bgcolor: barBg(versP), flexShrink: 0,",
    "              boxShadow: { xs: CARD_SHADOW, md: 'none' },",
    "              width: { xs: '100%', md: w2 }, // 可拖拽：见 startDrag(2)",
    "              borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),",
    "              borderRadius: { xs: '16px', md: 0 },",
    "              borderLeft: { md: 'none' }, borderRight: { md: 'none' },",
  ].join('\n'),
  '中栏');
done('中栏');

// 7) 手柄 2（中栏之后、右栏之前）
rep("        {/* ================= 右栏 · 版本详情 / 新建表单 ================= */}",
  [
    "        {!creating && <ColResizer onStart={startDrag(2)} />}",
    '',
    "        {/* ================= 右栏 · 版本详情 / 新建表单 ================= */}",
  ].join('\n'),
  '手柄 2');
done('手柄 2');

// 8) 右栏：左侧打通
rep("            ...CARD_SX, ...RAISED_SX, flex: 1, minWidth: 0,",
  [
    "            ...CARD_SX, flex: 1, minWidth: 0,",
    "            boxShadow: { xs: CARD_SHADOW, md: 'none' },",
    "            borderColor: (th) => (th.palette.mode === 'dark' ? th.palette.divider : 'transparent'),",
    "            borderTopLeftRadius: { xs: '16px', md: 0 }, borderBottomLeftRadius: { xs: '16px', md: 0 },",
    "            borderLeft: { md: 'none' },",
  ].join('\n'),
  '右栏');
done('右栏');

fs.writeFileSync(f, s);
console.log('\n三栏改造完成');
