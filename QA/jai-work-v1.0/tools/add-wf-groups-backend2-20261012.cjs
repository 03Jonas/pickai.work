/** 工作流分组（2026-10-12）· ② admin-api 接口 + 下发；③ index.cjs 路由 */
const fs = require('fs');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = root + rel;
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- ② admin-api ----------
patch('server/admin-api.cjs', [
  // 2a) listModes 行加 groupId/groupName
  [
    '        meta: modeMeta(m.mode),\n        config: build.getWorkflowConfig(m.mode),',
    [
      '        meta: modeMeta(m.mode),',
      '        // 分组（2026-10-12）：groupId 空 = 未分组；groupName 供表格直接展示',
      "        groupId: build.getWorkflowConfig(m.mode).groupId || null,",
      "        groupName: groupNameOf(build.getWorkflowConfig(m.mode).groupId),",
      '        config: build.getWorkflowConfig(m.mode),',
    ].join('\n'),
    'listModes 加分组',
  ],
  // 2b) appTypesWithOverrides 下发分组
  [
    '        cover: ov.cover || null, // 封面图（无 → 默认文件夹占位）',
    [
      '        cover: ov.cover || null, // 封面图（无 → 默认文件夹占位）',
      '        // 分组标签（2026-10-12）：用户端按 groupName 聚合出标签行；未分组 → null（用户端归入「其他」）',
      '        groupId: cfg.groupId || null,',
      '        groupName: groupNameOf(cfg.groupId),',
    ].join('\n'),
    'appTypesWithOverrides 下发分组',
  ],
  // 2c) 分组函数集（插在 modeMeta 定义之前）
  [
    '/** 模式列表：5 个工作模式全量（文案 + 生效配置 + 更新时间） */',
    [
      '/** 工作流分组的显示名（空/未知 → null = 未分组） */',
      'function groupNameOf(groupId) {',
      "  const gid = String(groupId || '').trim();",
      '  if (!gid) return null;',
      '  const g = db.findWorkflowGroupById(gid);',
      '  return g ? g.name : null;',
      '}',
      '',
      '/**',
      ' * 工作流分组列表（2026-10-12）：含各组工作流数。',
      ' * 分组是**组织维度**（中台两栏管理 + 用户端标签），**不参与授权** ——',
      ' * 可见性仍逐条由工作流的 audience（公开/分组/个人）决定。',
      ' */',
      'function listWorkflowGroups() {',
      '  const counts = new Map();',
      '  for (const { mode } of build.allModes()) {',
      "    const gid = build.getWorkflowConfig(mode).groupId || '';",
      '    counts.set(gid, (counts.get(gid) || 0) + 1);',
      '  }',
      "  const ungrouped = counts.get('') || 0;",
      '  const groups = db.listWorkflowGroups().map((g) => ({',
      '    ...g,',
      '    count: (counts.get(g.id) || 0) + (g.id === db.UNGROUPED_WF_GROUP_ID ? ungrouped : 0),',
      '  }));',
      '  return { ok: true, groups, total: build.allModes().length };',
      '}',
      '',
      '/** 新建（无 id）/ 改名（带 id）工作流分组 */',
      'function saveWorkflowGroup(body) {',
      '  const id = String((body && body.id) || \'\').trim();',
      '  if (id) return db.updateWorkflowGroup(id, { name: body && body.name });',
      '  return db.saveWorkflowGroup(body && body.name);',
      '}',
      '',
      '/** 删除分组：组内工作流自动回到「未分组」（清空 config.groupId），再删组行 */',
      'function deleteWorkflowGroupApi(id) {',
      '  const g = db.findWorkflowGroupById(id);',
      "  if (!g) return { ok: false, status: 404, error: '分组不存在' };",
      "  if (g.system) return { ok: false, status: 400, error: '系统分组不可删除' };",
      '  let moved = 0;',
      '  for (const { mode } of build.allModes()) {',
      '    const cfg = build.getWorkflowConfig(mode);',
      '    if ((cfg.groupId || \'\') === g.id) {',
      '      delete cfg.groupId;',
      '      db.saveWorkflow(mode, cfg);',
      '      moved += 1;',
      '    }',
      '  }',
      '  const r = db.deleteWorkflowGroup(g.id);',
      '  return r.ok ? { ok: true, moved } : r;',
      '}',
      '',
      '/** 把某个工作流移动到分组（groupId 空/系统兜底组 → 归未分组） */',
      'function moveWorkflowToGroup(mode, groupId) {',
      "  const m = String(mode || '').trim();",
      '  if (!build.allModes().some((x) => x.mode === m)) return { ok: false, status: 404, error: \'工作流不存在\' };',
      "  const gid = String(groupId || '').trim();",
      '  if (gid && gid !== db.UNGROUPED_WF_GROUP_ID && !db.findWorkflowGroupById(gid)) {',
      "    return { ok: false, status: 400, error: '目标分组不存在' };",
      '  }',
      '  const cfg = build.getWorkflowConfig(m);',
      '  if (!gid || gid === db.UNGROUPED_WF_GROUP_ID) delete cfg.groupId;',
      '  else cfg.groupId = gid;',
      '  db.saveWorkflow(m, cfg);',
      "  return { ok: true, mode: m, groupId: cfg.groupId || null, groupName: groupNameOf(cfg.groupId) };",
      '}',
      '',
      '/** 模式列表：5 个工作模式全量（文案 + 生效配置 + 更新时间） */',
    ].join('\n'),
    '分组函数集',
  ],
]);
done('server/admin-api.cjs：分组接口 + 下发');

// 导出
{
  const f = root + 'server/admin-api.cjs';
  let s = fs.readFileSync(f, 'utf8');
  const a = '  listModes, saveMode, createMode, copyMode, deleteMode, moveMode, appTypesWithOverrides, setWorkflowCover,';
  if (s.includes(a)) {
    s = s.replace(a, '  listModes, saveMode, createMode, copyMode, deleteMode, moveMode, appTypesWithOverrides, setWorkflowCover,\n  listWorkflowGroups, saveWorkflowGroup, deleteWorkflowGroupApi, moveWorkflowToGroup,');
  } else {
    const b = '  listModes, saveMode, createMode, copyMode, deleteMode, moveMode, appTypesWithOverrides,';
    if (!s.includes(b)) { console.log('✗ admin-api 导出锚点缺失'); process.exit(1); }
    s = s.replace(b, b + '\n  listWorkflowGroups, saveWorkflowGroup, deleteWorkflowGroupApi, moveWorkflowToGroup,');
  }
  fs.writeFileSync(f, s);
  done('admin-api 导出分组接口');
}

// ---------- ③ index.cjs 路由 ----------
patch('server/index.cjs', [
  // GET（405 守卫之前，与 words 同区）
  [
    "    // GET /api/admin/word-groups 分组列表（含组内词条计数）",
    [
      '    // GET /api/admin/workflow-groups 工作流分组列表（含各组工作流数）——须在 405 守卫之前',
      "    if (p === '/admin/workflow-groups' && req.method === 'GET') {",
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      '      return sendJson(res, admin.listWorkflowGroups());',
      '    }',
      '',
      '    // GET /api/admin/word-groups 分组列表（含组内词条计数）',
    ].join('\n'),
    'GET 分组列表路由',
  ],
  // POST 区（在 modes/:mode/move 附近）
  [
    "    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）",
    [
      '    // POST /api/admin/workflow-groups 新建 / 改名（带 id）工作流分组 {id?, name}',
      "    if (p === '/admin/workflow-groups') {",
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      '      const r = admin.saveWorkflowGroup(body);',
      '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
      '    }',
      "    // POST /api/admin/workflow-groups/:id/delete 删除分组（组内工作流回「未分组」；系统组拒绝）",
      "    const wgDel = /^\\/admin\\/workflow-groups\\/([^/]+)\\/delete$/.exec(p);",
      '    if (wgDel) {',
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      '      const r = admin.deleteWorkflowGroupApi(decodeURIComponent(wgDel[1]));',
      '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
      '    }',
      '    // POST /api/admin/modes/:mode/group 把工作流移动到分组 {groupId}（空 = 未分组）',
      "    const modeGroup = /^\\/admin\\/modes\\/([^/]+)\\/group$/.exec(p);",
      '    if (modeGroup && req.method === \'POST\') {',
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      '      const r = admin.moveWorkflowToGroup(decodeURIComponent(modeGroup[1]), body && body.groupId);',
      '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
      '    }',
      '',
      "    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）",
    ].join('\n'),
    'POST 分组路由',
  ],
]);
done('server/index.cjs：分组 CRUD + 移动路由');

console.log('\n第二部分完成');
