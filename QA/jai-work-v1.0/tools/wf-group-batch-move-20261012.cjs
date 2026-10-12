/** 工作流分组 · 改批量移动（对齐用户管理交互，2026-10-12）
 * 后端批量接口 + api + WorkflowsPage（多选模式 + 勾选列 + 弹窗选目标组）+ 移除行级菜单 + i18n */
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

// ---------- 1) 后端：批量移动函数 + 导出 + 路由 ----------
patch('server/admin-api.cjs', [
  [
    "/** 把某个工作流移动到分组（groupId 空/系统兜底组 → 归未分组） */",
    [
      '/** 批量移动工作流到分组（对齐用户管理「批量调整分组」；上限 200）：返回 { moved } 实际移动数 */',
      'function batchMoveWorkflowsToGroup(modes, wfGroupId) {',
      '  const list = (Array.isArray(modes) ? modes : []).map((x) => String(x || \'\').trim()).filter(Boolean);',
      "  if (!list.length) return { ok: false, status: 400, error: '请先选择工作流' };",
      "  if (list.length > 200) return { ok: false, status: 400, error: '单次最多移动 200 个' };",
      "  const gid = String(wfGroupId || '').trim();",
      '  if (gid && gid !== db.UNGROUPED_WF_GROUP_ID && !db.findWorkflowGroupById(gid)) {',
      "    return { ok: false, status: 400, error: '目标分组不存在' };",
      '  }',
      '  let moved = 0;',
      '  for (const mode of [...new Set(list)]) {',
      '    if (!build.allModes().some((x) => x.mode === mode)) continue;',
      '    const cfg = build.getWorkflowConfig(mode);',
      "    if (!gid || gid === db.UNGROUPED_WF_GROUP_ID) delete cfg.wfGroupId;",
      '    else cfg.wfGroupId = gid;',
      '    db.saveWorkflow(mode, cfg);',
      '    moved += 1;',
      '  }',
      '  return { ok: true, moved };',
      '}',
      '',
      '/** 把某个工作流移动到分组（groupId 空/系统兜底组 → 归未分组） */',
    ].join('\n'),
    '批量移动函数',
  ],
]);
{
  const f = root + 'server/admin-api.cjs';
  let s = fs.readFileSync(f, 'utf8');
  const a = '  listWorkflowGroups, saveWorkflowGroup, deleteWorkflowGroupApi, moveWorkflowToGroup,';
  if (s.includes(a)) s = s.replace(a, '  listWorkflowGroups, saveWorkflowGroup, deleteWorkflowGroupApi, moveWorkflowToGroup, batchMoveWorkflowsToGroup,');
  else { console.log('✗ 导出锚点'); process.exit(1); }
  fs.writeFileSync(f, s);
}
done('admin-api：batchMoveWorkflowsToGroup + 导出');
patch('server/index.cjs', [
  [
    "    // POST /api/admin/modes/:mode/group 把工作流移动到分组 {wfGroupId}（空 = 未分组）",
    [
      '    // POST /api/admin/modes/batch-group 批量移动工作流到分组 {modes:[], wfGroupId}（空 = 未分组；上限 200）',
      "    if (p === '/admin/modes/batch-group') {",
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      '      const r = admin.batchMoveWorkflowsToGroup(body && body.modes, body && body.wfGroupId);',
      '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
      '    }',
      '',
      "    // POST /api/admin/modes/:mode/group 把工作流移动到分组 {wfGroupId}（空 = 未分组）",
    ].join('\n'),
    '批量路由',
  ],
]);
done('index.cjs：POST /admin/modes/batch-group');
patch('console/src/api.js', [
  [
    "  moveWorkflowToGroup(mode, groupId) { return post(`/admin/modes/${encodeURIComponent(mode)}/group`, { wfGroupId: groupId }); },",
    [
      "  moveWorkflowToGroup(mode, groupId) { return post(`/admin/modes/${encodeURIComponent(mode)}/group`, { wfGroupId: groupId }); },",
      "  batchMoveWorkflowsToGroup(modes, groupId) { return post('/admin/modes/batch-group', { modes, wfGroupId: groupId }); }, // 批量移动（上限 200）",
    ].join('\n'),
    'api.batchMoveWorkflowsToGroup',
  ],
]);
done('api.js：batchMoveWorkflowsToGroup');

// ---------- 2) WorkflowsPage：多选模式 ----------
patch('console/src/pages/WorkflowsPage.jsx', [
  // 2a) state：moveTarget/doMoveToGroup → 多选模式
  [
    '  const [moveTarget, setMoveTarget] = useState(null);     // { anchorEl, row } 移动分组菜单',
    [
      '  // 批量移动到分组（对齐用户管理「批量调整分组」：工具栏进按钮 → 列表勾选 → 弹窗选目标组）',
      '  const [moveMode, setMoveMode] = useState(false);',
      '  const [sel, setSel] = useState(() => new Map()); // mode → row',
      '  const [moveOpen, setMoveOpen] = useState(false);',
      '  const [moveToId, setMoveToId] = useState(WF_UNGROUPED);',
      "  const [moveError, setMoveError] = useState('');",
      '  const [moving, setMoving] = useState(false);',
    ].join('\n'),
    'state 替换',
  ],
  [
    [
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
    [
      '  // ---- 批量移动到分组 ----',
      '  const toggleRow = (row) => setSel((m) => {',
      '    const n = new Map(m);',
      '    if (n.has(row.mode)) n.delete(row.mode); else n.set(row.mode, row);',
      '    return n;',
      '  });',
      '  const allChecked = crud.pagedRows.length > 0 && crud.pagedRows.every((r) => sel.has(r.mode));',
      '  const toggleAll = () => setSel(allChecked ? new Map() : new Map(crud.pagedRows.map((r) => [r.mode, r])));',
      '  const exitMoveMode = () => { setMoveMode(false); setSel(new Map()); };',
      '', 
      '  const doBatchMove = async () => {',
      "    setMoveError('');",
      '    setMoving(true);',
      '    try {',
      '      const r = await api.batchMoveWorkflowsToGroup([...sel.keys()], moveToId === WF_UNGROUPED ? \'\' : moveToId);',
      "      if (!r || !r.ok) throw new Error((r && r.error) || t('wf_group_move_fail'));",
      '      setMoveOpen(false);',
      '      exitMoveMode();',
      '      crud.load();',
      '      loadGroups(); // 分组计数变化',
      '    } catch (e) { setMoveError(e.message); } finally { setMoving(false); }',
      '  };',
    ].join('\n'),
    'doMoveToGroup → doBatchMove',
  ],
  // 2b) 工具栏按钮
  [
    "            {t('wf_sort')}\n          </Button>\n        </Stack>",
    [
      "            {t('wf_sort')}",
      '          </Button>',
      '          {moveMode ? (',
      '            <>',
      '              <Button variant="contained" color="primary" disabled={sel.size === 0 || moving}',
      '                startIcon={<FolderOutlinedIcon />}',
      '                onClick={() => { setMoveError(\'\'); setMoveToId(WF_UNGROUPED); setMoveOpen(true); }}>',
      "                {t('wf_group_move')}（{sel.size}）",
      '              </Button>',
      "              <Button variant=\"text\" onClick={exitMoveMode}>{t('btn_cancel')}</Button>",
      '            </>',
      '          ) : (',
      '            <Button variant="outlined" startIcon={<FolderOutlinedIcon />}',
      '              onClick={() => { setSel(new Map()); setMoveMode(true); }}>',
      "              {t('wf_group_move')}",
      '            </Button>',
      '          )}',
      '        </Stack>',
    ].join('\n'),
    '工具栏按钮',
  ],
  // 2c) 表头勾选列
  [
    "          <TableRow>\n            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>",
    [
      '          <TableRow>',
      '            {moveMode && (',
      '              <TableCell sx={{ width: 44, pr: 0 }}>',
      '                <Checkbox size="small" checked={allChecked}',
      '                  indeterminate={!allChecked && crud.pagedRows.some((r) => sel.has(r.mode))}',
      '                  onChange={toggleAll} />',
      '              </TableCell>',
      '            )}',
      "            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>",
    ].join('\n'),
    '表头勾选列',
  ],
  [
    '<TableCell colSpan={10} align="center"',
    '<TableCell colSpan={moveMode ? 11 : 10} align="center"',
    'colSpan 自适应',
  ],
  // 2d) 行勾选（含 selected 高亮）
  [
    '              <TableRow key={row.mode} hover>',
    [
      '              <TableRow key={row.mode} hover selected={moveMode && sel.has(row.mode)}>',
      '                {moveMode && (',
      '                  <TableCell sx={{ width: 44, pr: 0 }}>',
      '                    <Checkbox size="small" checked={sel.has(row.mode)} onChange={() => toggleRow(row)} />',
      '                  </TableCell>',
      '                )}',
    ].join('\n'),
    '行勾选',
  ],
  // 2e) 移除行级「移动到分组」图标
  [
    [
      "                  <Tooltip title={t('wf_group_move')}>",
      '                    <IconButton size="small" onClick={(e) => setMoveTarget({ anchorEl: e.currentTarget, row })}>',
      '                      <FolderOutlinedIcon fontSize="small" />',
      '                    </IconButton>',
      '                  </Tooltip>',
    ].join('\n'),
    '',
    '移除行级图标',
  ],
  // 2f) 移除行级 Menu，改批量弹窗
  [
    [
      '          {/* 行操作：把工作流移动到分组（空 = 未分组） */}',
      '          <Menu anchorEl={moveTarget?.anchorEl || null} open={!!moveTarget} onClose={() => setMoveTarget(null)}>',
      '            {groupList.filter((g) => !g.system).map((g) => (',
      '              <MenuItem key={g.id} selected={moveTarget?.row?.wfGroupId === g.id} onClick={() => doMoveToGroup(g.id)}>{g.name}</MenuItem>',
      '            ))}',
      "            <MenuItem selected={!moveTarget?.row?.wfGroupId} onClick={() => doMoveToGroup('')}>{t('wf_group_none')}</MenuItem>",
      '          </Menu>',
    ].join('\n'),
    [
      '          {/* 批量移动到分组：确认目标分组（对齐用户管理交互） */}',
      '          <Dialog open={moveOpen} onClose={() => setMoveOpen(false)} maxWidth="xs" fullWidth>',
      "            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_group_move')}</DialogTitle>",
      '            <DialogContent>',
      "              <Typography variant=\"body2\" sx={{ mb: 2 }}>{t('wf_group_move_for', { n: sel.size })}</Typography>",
      '              <TextField select size="small" fullWidth autoFocus label={t(\'wf_group_col\')}',
      '                value={moveToId} onChange={(e) => { setMoveToId(e.target.value); setMoveError(\'\'); }}>',
      '                {groupList.filter((g) => !g.system).map((g) => (',
      '                  <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>',
      '                ))}',
      "                <MenuItem value={WF_UNGROUPED}>{t('wf_group_none')}</MenuItem>",
      '              </TextField>',
      '              {moveError && <Alert severity="error" sx={{ mt: 1.5 }}>{moveError}</Alert>}',
      '            </DialogContent>',
      '            <DialogActions>',
      "              <Button onClick={() => setMoveOpen(false)}>{t('btn_cancel')}</Button>",
      "              <Button variant=\"contained\" disabled={moving} onClick={doBatchMove}>{t('btn_confirm')}</Button>",
      '            </DialogActions>',
      '          </Dialog>',
    ].join('\n'),
    'Menu → 批量弹窗',
  ],
]);
done('WorkflowsPage：多选模式 + 勾选列 + 批量弹窗（移除行级菜单）');

// ---------- 3) i18n ----------
{
  const dir = root + 'console/src/i18n/';
  const MAP = {
    'zh.js': { wf_group_move_for: '将选中的 {n} 个工作流移动到：', wf_group_move_fail: '移动失败' },
    'en.js': { wf_group_move_for: 'Move the selected {n} workflow(s) to:', wf_group_move_fail: 'Move failed' },
    'th.js': { wf_group_move_for: 'ย้ายเวิร์กโฟลว์ {n} รายการที่เลือกไปยัง:', wf_group_move_fail: 'ย้ายไม่สำเร็จ' },
    'ms.js': { wf_group_move_for: 'Pindahkan {n} aliran kerja terpilih ke:', wf_group_move_fail: 'Pemindahan gagal' },
    'fr.js': { wf_group_move_for: 'Déplacer les {n} workflow(s) sélectionné(s) vers :', wf_group_move_fail: 'Échec du déplacement' },
  };
  for (const [fname, kv] of Object.entries(MAP)) {
    let s = fs.readFileSync(dir + fname, 'utf8');
    if (s.includes('wf_group_move_for')) { console.log('· ' + fname + ' 已存在'); continue; }
    const anchor = s.indexOf('  wf_group_move:');
    if (anchor < 0) { console.log('✗ i18n 锚点缺失 ' + fname); process.exit(1); }
    const lineEnd = s.indexOf('\n', anchor) + 1;
    const block = Object.entries(kv).map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',').join('\n') + '\n';
    s = s.slice(0, lineEnd) + block + s.slice(lineEnd);
    fs.writeFileSync(dir + fname, s);
    console.log('✓ ' + fname);
  }
  done('i18n：批量移动文案（五语）');
}

console.log('\n完成');
