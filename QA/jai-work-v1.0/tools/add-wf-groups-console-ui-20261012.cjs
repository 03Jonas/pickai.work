/** 工作流分组 · 中台 交互 UI + api + i18n 五语（2026-10-12） */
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

// ---------- 1) 交互 UI（插在 dialogs 块首注释之前） ----------
patch('console/src/pages/WorkflowsPage.jsx', [
  [
    '          {/* 新建工作流（派生自定义模式：主流程不变，差异靠提示词 + Skill） */}',
    [
      '          {/* 分组：新建 / 重命名（组名唯一，系统分组不可改） */}',
      '          <Dialog open={!!groupDialog} onClose={() => setGroupDialog(null)} maxWidth="xs" fullWidth>',
      "            <DialogTitle sx={{ fontWeight: 700 }}>{groupDialog?.id ? t('wf_group_rename') : t('wf_group_add')}</DialogTitle>",
      '            <DialogContent>',
      "              <TextField label={t('wf_group_name')} size=\"small\" fullWidth sx={{ mt: 1 }} autoFocus",
      "                value={groupDialog?.name || ''}",
      "                onChange={(e) => { setGroupDialog((s) => ({ ...s, name: e.target.value })); setGroupError(''); }}",
      "                error={!!groupError} helperText={groupError || ' '} />",
      '            </DialogContent>',
      '            <DialogActions>',
      "              <Button onClick={() => setGroupDialog(null)}>{t('btn_cancel')}</Button>",
      "              <Button variant=\"contained\" disabled={groupSaving} onClick={saveGroup}>{t('save')}</Button>",
      '            </DialogActions>',
      '          </Dialog>',
      '',
      '          {/* 分组：删除确认（组内工作流自动回到「未分组」） */}',
      '          <Dialog open={!!delGroupTarget} onClose={() => setDelGroupTarget(null)} maxWidth="xs" fullWidth>',
      "            <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_group_del')}</DialogTitle>",
      '            <DialogContent>',
      "              <Typography variant=\"body2\">{t('wf_group_del_confirm', { name: delGroupTarget?.name || '', n: delGroupTarget?.count || 0 })}</Typography>",
      '            </DialogContent>',
      '            <DialogActions>',
      "              <Button onClick={() => setDelGroupTarget(null)}>{t('btn_cancel')}</Button>",
      "              <Button color=\"error\" variant=\"contained\" onClick={doDelGroup}>{t('delete')}</Button>",
      '            </DialogActions>',
      '          </Dialog>',
      '',
      '          {/* 行操作：把工作流移动到分组（空 = 未分组） */}',
      '          <Menu anchorEl={moveTarget?.anchorEl || null} open={!!moveTarget} onClose={() => setMoveTarget(null)}>',
      '            {groupList.filter((g) => !g.system).map((g) => (',
      '              <MenuItem key={g.id} selected={moveTarget?.row?.wfGroupId === g.id} onClick={() => doMoveToGroup(g.id)}>{g.name}</MenuItem>',
      '            ))}',
      "            <MenuItem selected={!moveTarget?.row?.wfGroupId} onClick={() => doMoveToGroup('')}>{t('wf_group_none')}</MenuItem>",
      '          </Menu>',
      '',
      '          {/* 新建工作流（派生自定义模式：主流程不变，差异靠提示词 + Skill） */}',
    ].join('\n'),
    '三处交互 UI',
  ],
]);
done('WorkflowsPage：分组弹窗 + 删除确认 + 移动菜单');

// ---------- 2) api.js ----------
{
  const f = root + 'console/src/api.js';
  let s = fs.readFileSync(f, 'utf8');
  if (!s.includes('listWorkflowGroups')) {
    const anchor = "  autoProcessTicket(id) { return post(`/admin/tickets/${encodeURIComponent(id)}/auto-process`); },";
    if (!s.includes(anchor)) { console.log('✗ api.js 锚点缺失'); process.exit(1); }
    s = s.replace(anchor, [
      anchor,
      '',
      '  // 工作流分组（2026-10-12）：组织维度，不参与授权',
      "  listWorkflowGroups() { return get('/admin/workflow-groups'); },",
      "  saveWorkflowGroup(payload) { return post('/admin/workflow-groups', payload); }, // {id?} 有 id 改名，无 id 新建",
      "  deleteWorkflowGroup(id) { return post(`/admin/workflow-groups/${encodeURIComponent(id)}/delete`); },",
      "  moveWorkflowToGroup(mode, groupId) { return post(`/admin/modes/${encodeURIComponent(mode)}/group`, { wfGroupId: groupId }); },",
    ].join('\n'));
    fs.writeFileSync(f, s);
    done('console/src/api.js：4 个分组接口');
  } else done('api.js 已存在，跳过');
}

// ---------- 3) i18n 五语 ----------
{
  const dir = root + 'console/src/i18n/';
  const MAP = {
    'zh.js': {
      wf_group_all: '全部',
      wf_group_add: '新建分组',
      wf_group_rename: '重命名分组',
      wf_group_del: '删除分组',
      wf_group_sys: '系统',
      wf_group_name: '分组名称',
      wf_group_name_required: '请填写分组名称',
      wf_group_del_confirm: '确定删除分组「{name}」吗？组内 {n} 个工作流将回到「未分组」。',
      wf_group_col: '分组',
      wf_group_none: '未分组',
      wf_group_move: '移动到分组',
      wf_group_filter_hint: '按分组筛选当前工作流列表',
    },
    'en.js': {
      wf_group_all: 'All',
      wf_group_add: 'New group',
      wf_group_rename: 'Rename group',
      wf_group_del: 'Delete group',
      wf_group_sys: 'System',
      wf_group_name: 'Group name',
      wf_group_name_required: 'Please enter a group name',
      wf_group_del_confirm: 'Delete group "{name}"? Its {n} workflow(s) will move to "Ungrouped".',
      wf_group_col: 'Group',
      wf_group_none: 'Ungrouped',
      wf_group_move: 'Move to group',
      wf_group_filter_hint: 'Filter the workflow list by group',
    },
    'th.js': {
      wf_group_all: 'ทั้งหมด',
      wf_group_add: 'สร้างกลุ่ม',
      wf_group_rename: 'เปลี่ยนชื่อกลุ่ม',
      wf_group_del: 'ลบกลุ่ม',
      wf_group_sys: 'ระบบ',
      wf_group_name: 'ชื่อกลุ่ม',
      wf_group_name_required: 'กรุณากรอกชื่อกลุ่ม',
      wf_group_del_confirm: 'ลบกลุ่ม "{name}" หรือไม่? เวิร์กโฟลว์ {n} รายการจะย้ายไป "ไม่ได้จัดกลุ่ม"',
      wf_group_col: 'กลุ่ม',
      wf_group_none: 'ไม่ได้จัดกลุ่ม',
      wf_group_move: 'ย้ายไปกลุ่ม',
      wf_group_filter_hint: 'กรองรายการเวิร์กโฟลว์ตามกลุ่ม',
    },
    'ms.js': {
      wf_group_all: 'Semua',
      wf_group_add: 'Kumpulan baharu',
      wf_group_rename: 'Namakan semula kumpulan',
      wf_group_del: 'Padam kumpulan',
      wf_group_sys: 'Sistem',
      wf_group_name: 'Nama kumpulan',
      wf_group_name_required: 'Sila masukkan nama kumpulan',
      wf_group_del_confirm: 'Padam kumpulan "{name}"? {n} aliran kerja akan berpindah ke "Tanpa kumpulan".',
      wf_group_col: 'Kumpulan',
      wf_group_none: 'Tanpa kumpulan',
      wf_group_move: 'Pindah ke kumpulan',
      wf_group_filter_hint: 'Tapis senarai aliran kerja mengikut kumpulan',
    },
    'fr.js': {
      wf_group_all: 'Tous',
      wf_group_add: 'Nouveau groupe',
      wf_group_rename: 'Renommer le groupe',
      wf_group_del: 'Supprimer le groupe',
      wf_group_sys: 'Système',
      wf_group_name: 'Nom du groupe',
      wf_group_name_required: 'Veuillez saisir un nom de groupe',
      wf_group_del_confirm: 'Supprimer le groupe « {name} » ? Ses {n} workflow(s) passeront à « Non classé ».',
      wf_group_col: 'Groupe',
      wf_group_none: 'Non classé',
      wf_group_move: 'Déplacer vers un groupe',
      wf_group_filter_hint: 'Filtrer la liste des workflows par groupe',
    },
  };
  for (const [fname, kv] of Object.entries(MAP)) {
    let s = fs.readFileSync(dir + fname, 'utf8');
    if (s.includes('wf_group_all')) { console.log('· ' + fname + ' 已存在'); continue; }
    const anchor = s.indexOf('  wf_search_ph:');
    if (anchor < 0) { console.log('✗ i18n 锚点缺失 ' + fname); process.exit(1); }
    const block = Object.entries(kv).map(([k, v]) => '  ' + k + ': ' + JSON.stringify(v) + ',').join('\n');
    s = s.slice(0, anchor) + block + '\n' + s.slice(anchor);
    fs.writeFileSync(dir + fname, s);
    console.log('✓ ' + fname);
  }
  done('i18n 五语：分组文案');
}

console.log('\n完成');
