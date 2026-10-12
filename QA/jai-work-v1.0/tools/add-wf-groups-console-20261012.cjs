/** 工作流分组 · 中台 WorkflowsPage 两栏改造（2026-10-12） */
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

// ---------- 1) imports ----------
rep("import React, { useState } from 'react';", "import React, { useState, useRef, useMemo, useEffect } from 'react';", 'React imports');
rep("  Checkbox, FormControlLabel, Box,\n} from '@mui/material';", "  Checkbox, FormControlLabel, Box, Menu, MenuItem,\n} from '@mui/material';", 'MUI Menu');
rep("import SortOutlinedIcon from '@mui/icons-material/SortOutlined';", "import SortOutlinedIcon from '@mui/icons-material/SortOutlined';\nimport FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';", '分组图标');
rep("import CrudPage from '../components/CrudPage';",
  [
    "import PageToolbar from '@shared/components/PageToolbar';",
    "import PagedList from '../components/PagedList';",
    "import GroupSidebar from '../components/GroupSidebar';",
    "import ErrorAlert from '@shared/components/ErrorAlert';",
  ].join('\n'), 'CrudPage → 两栏组件');
done('imports');

// ---------- 2) crud fetcher 按分组过滤 ----------
rep(
  [
    '  const crud = useCrudList({',
    '    fetcher: async () => (await api.listModes()).modes || [],',
  ].join('\n'),
  [
    '  // ---- 工作流分组（2026-10-12）：左栏管理 + 归属筛选 ----',
    '  // 分组是**组织维度**（中台左栏 + 用户端标签），不参与授权：可见性逐条由工作流 audience 决定。',
    "  // ⚠️ 与「可见范围」里的用户分组（audience.groupIds）是两回事，字段名刻意区分（wfGroupId）。",
    "  const WF_UNGROUPED = 'wg_uncategorized'; // 系统兜底组（与 server UNGROUPED_WF_GROUP_ID 对应）",
    "  const [curGroup, setCurGroup] = useState('all'); // 'all' | 分组 id",
    "  const curGroupRef = useRef('all');",
    '  const [groupList, setGroupList] = useState([]);',
    '  const [allTotal, setAllTotal] = useState(0);',
    '  const [groupDialog, setGroupDialog] = useState(null); // { id?, name }',
    "  const [groupError, setGroupError] = useState('');",
    '  const [groupSaving, setGroupSaving] = useState(false);',
    '  const [moveTarget, setMoveTarget] = useState(null);     // { anchorEl, row } 移动分组菜单',
    '  const [delGroupTarget, setDelGroupTarget] = useState(null);',
    '',
    '  const crud = useCrudList({',
    '    fetcher: async () => {',
    '      const all = (await api.listModes()).modes || [];',
    '      const g = curGroupRef.current;',
    "      if (g === 'all') return all;",
    '      if (g === WF_UNGROUPED) return all.filter((m) => !m.wfGroupId);',
    '      return all.filter((m) => m.wfGroupId === g);',
    '    },',
  ].join('\n'),
  'fetcher 分组过滤');
done('crud fetcher');

// ---------- 3) 分组操作函数（插在 crud 定义之后） ----------
rep(
  "    searchFn: (kw) => (row) => [row.mode, row.meta?.name, row.meta?.desc]\n      .some((s) => String(s || '').toLowerCase().includes(kw)),\n  });",
  [
    "    searchFn: (kw) => (row) => [row.mode, row.meta?.name, row.meta?.desc]",
    "      .some((s) => String(s || '').toLowerCase().includes(kw)),",
    '  });',
    '',
    '  const loadGroups = async () => {',
    '    try {',
    '      const r = await api.listWorkflowGroups();',
    '      setGroupList(r.groups || []);',
    '      setAllTotal(r.total || 0);',
    '    } catch { /* 分组加载失败不影响主列表 */ }',
    '  };',
    '  useEffect(() => { loadGroups(); }, []); // eslint-disable-line react-hooks/exhaustive-deps',
    '',
    '  /** 左栏项：虚拟「全部」+ 各分组（含系统兜底组） */',
    '  const groupSidebarItems = useMemo(() => ([',
    "    { id: 'all', name: t('wf_group_all'), count: allTotal, virtual: true },",
    '    ...groupList.map((g) => ({ id: g.id, name: g.name, count: g.count, system: !!g.system })),',
    '  ]), [groupList, allTotal, t]);',
    '',
    '  const changeGroup = (gid) => {',
    '    curGroupRef.current = gid;',
    '    setCurGroup(gid);',
    '    crud.setPage(0);',
    '    crud.load();',
    '  };',
    '',
    "  const openGroupAdd = () => { setGroupDialog({ id: null, name: '' }); setGroupError(''); };",
    '  const openGroupRename = (g) => { setGroupDialog({ id: g.id, name: g.name }); setGroupError(\'\'); };',
    '  const saveGroup = async () => {',
    "    const nm = String(groupDialog?.name || '').trim();",
    "    if (!nm) { setGroupError(t('wf_group_name_required')); return; }",
    '    setGroupSaving(true);',
    '    try {',
    '      await api.saveWorkflowGroup({ id: groupDialog.id || undefined, name: nm });',
    '      setGroupDialog(null);',
    '      await loadGroups();',
    '    } catch (e) { setGroupError(e.message); } finally { setGroupSaving(false); }',
    '  };',
    '',
    '  const doDelGroup = async () => {',
    '    const g = delGroupTarget;',
    '    setDelGroupTarget(null);',
    '    if (!g) return;',
    '    try {',
    '      await api.deleteWorkflowGroup(g.id);',
    "      if (curGroupRef.current === g.id) changeGroup('all'); else crud.load();",
    '      loadGroups();',
    '    } catch (e) { crud.setError(e.message); }',
    '  };',
    '',
    '  /** 工作流移动到分组（groupId 空 = 未分组） */',
    '  const doMoveToGroup = async (groupId) => {',
    '    const row = moveTarget?.row;',
    '    setMoveTarget(null);',
    '    if (!row) return;',
    '    try {',
    '      await api.moveWorkflowToGroup(row.mode, groupId);',
    '      crud.load();',
    '      loadGroups();',
    '    } catch (e) { crud.setError(e.message); }',
    '  };',
  ].join('\n'),
  '分组操作函数');
done('分组操作函数');

// ---------- 4) CrudPage → 两栏结构（展开） ----------
rep("    <CrudPage\n      list={crud}\n", "    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>\n      <PageToolbar\n", 'CrudPage 开头');
rep(
  "      banners={createMsg ? (\n        <Alert severity={createMsg.type} sx={{ mb: 2, flexShrink: 0 }} onClose={() => setCreateMsg(null)}>\n          {createMsg.text}\n        </Alert>\n      ) : null}\n",
  '',
  'banners prop 摘除');
rep(
  "      searchPlaceholder={t('wf_search_ph')}\n",
  [
    "        search={{ placeholder: t('wf_search_ph'), value: crud.q, onChange: (e) => crud.setQ(e.target.value) }}",
    '      />',
    '      {createMsg && (',
    "        <Alert severity={createMsg.type} sx={{ mb: 2, flexShrink: 0 }} onClose={() => setCreateMsg(null)}>",
    '          {createMsg.text}',
    '        </Alert>',
    '      )}',
    "      {crud.error && <ErrorAlert error={crud.error} sx={{ flexShrink: 0 }} onClose={() => crud.setError('')} />}",
    '',
  ].join('\n'),
  'search → toolbar prop + banners JSX');
rep("      dialogs={(", '      {(', 'dialogs → JSX 表达式');
rep(
  '      {/* minWidth：列较多时给表格一个下限宽度，窄屏由外层 TableContainer 横向滚动（左右滑动查看） */}\n      <Table size="small" stickyHeader sx={{ minWidth: 1280 }}>',
  [
    '      {/* 左右两栏：左分组 / 右工作流表 */}',
    '      <Box sx={{ flex: 1, minHeight: 0, display: \'flex\', gap: 2 }}>',
    '        <GroupSidebar',
    '          items={groupSidebarItems}',
    '          selected={curGroup}',
    '          onSelect={changeGroup}',
    '          onAdd={openGroupAdd}',
    "          addLabel={t('wf_group_add')}",
    '          onEdit={openGroupRename}',
    "          editLabel={t('wf_group_rename')}",
    '          onDelete={(g) => setDelGroupTarget(g)}',
    "          delLabel={t('wf_group_del')}",
    '          renderName={(g) => (g.virtual ? g.name : (g.system ? (',
    '            <Stack direction="row" spacing={0.75} alignItems="center">',
    '              <span>{g.name}</span>',
    '              <Typography component="span" sx={{ fontSize: 10, color: \'text.disabled\', border: \'1px solid\', borderColor: \'divider\', borderRadius: \'4px\', px: 0.5 }}>',
    "                {t('wf_group_sys')}",
    '              </Typography>',
    '            </Stack>',
    '          ) : g.name))}',
    '        />',
    '        <Box sx={{ flex: 1, minWidth: 0, display: \'flex\', flexDirection: \'column\' }}>',
    '          <PagedList',
    '            page={crud.page}',
    '            rowsPerPage={crud.rowsPerPage}',
    '            count={crud.total}',
    '            loading={crud.loading}',
    '            onPageChange={crud.setPage}',
    '            onRowsPerPageChange={crud.changeRowsPerPage}',
    '          >',
    '      {/* minWidth：列较多时给表格一个下限宽度，窄屏由外层 TableContainer 横向滚动（左右滑动查看） */}',
    '      <Table size="small" stickyHeader sx={{ minWidth: 1280 }}>',
  ].join('\n'),
  '两栏开始');
rep(
  '      </Table>\n    </CrudPage>',
  [
    '      </Table>',
    '          </PagedList>',
    '        </Box>',
    '      </Box>',
    '    </Box>',
  ].join('\n'),
  '两栏收尾');
done('CrudPage → 两栏结构');

// ---------- 5) 表格：分组列 + 移动分组 ----------
rep(
  '            <TableCell>{t(\'wf_audience\')}</TableCell>\n            <TableCell>{t(\'wf_meta_name\')}</TableCell>',
  [
    "            <TableCell>{t('wf_audience')}</TableCell>",
    "            <TableCell>{t('wf_group_col')}</TableCell>",
    "            <TableCell>{t('wf_meta_name')}</TableCell>",
  ].join('\n'),
  '列头加分组');
rep('<TableCell colSpan={9} align="center" sx={{ py: 4, color: \'text.secondary\' }}>', '<TableCell colSpan={10} align="center" sx={{ py: 4, color: \'text.secondary\' }}>', 'colSpan 10');
rep(
  '                <TableCell sx={{ fontWeight: 600, whiteSpace: \'nowrap\' }}>\n                  {row.meta.name}',
  [
    '                <TableCell sx={{ whiteSpace: \'nowrap\' }}>',
    '                  {row.wfGroupName',
    '                    ? <Chip size="small" variant="outlined" label={row.wfGroupName} />',
    "                    : <Typography variant=\"caption\" color=\"text.disabled\">{t('wf_group_none')}</Typography>}",
    '                </TableCell>',
    "                <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>",
    '                  {row.meta.name}',
  ].join('\n'),
  '行加分组单元格');
// 行操作：移动到分组（插在删除按钮前）
rep(
  "                  <Tooltip title={row.builtin ? t('wf_builtin_locked') : (row.locked ? t('wf_locked_delete') : t('wf_delete'))}>",
  [
    "                  <Tooltip title={t('wf_group_move')}>",
    '                    <IconButton size="small" onClick={(e) => setMoveTarget({ anchorEl: e.currentTarget, row })}>',
    '                      <FolderOutlinedIcon fontSize="small" />',
    '                    </IconButton>',
    '                  </Tooltip>',
    "                  <Tooltip title={row.builtin ? t('wf_builtin_locked') : (row.locked ? t('wf_locked_delete') : t('wf_delete'))}>",
  ].join('\n'),
  '移动分组按钮');
done('表格分组列 + 移动按钮');

fs.writeFileSync(f, s);
console.log('\n结构改造完成');
