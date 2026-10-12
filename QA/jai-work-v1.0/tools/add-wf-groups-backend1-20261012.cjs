/** 工作流分组（2026-10-12）· ① db 层 + ② 归一化 */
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

// ---------- ① db.cjs：表 + prepared + 函数 + 迁移 + 导出 ----------
patch('server/db.cjs', [
  // 1a) 建表（紧随 user_groups 之后）
  [
    '  CREATE TABLE IF NOT EXISTS brand_settings (',
    [
      '  -- 工作流分组（2026-10-12）：中台两栏管理 + 用户端标签；**仅组织维度，不参与授权**',
      '  CREATE TABLE IF NOT EXISTS workflow_groups (',
      '    id         TEXT PRIMARY KEY,',
      '    name       TEXT NOT NULL UNIQUE,      -- 分组名（唯一；系统组「未分组」由 system 标记）',
      '    sort       INTEGER NOT NULL DEFAULT 10,',
      '    system     INTEGER NOT NULL DEFAULT 0, -- 1=系统兜底组（不可删/不可改名）',
      '    created_at TEXT NOT NULL',
      '  );',
      '  CREATE TABLE IF NOT EXISTS brand_settings (',
    ].join('\n'),
    '建表 workflow_groups',
  ],
  // 1b) prepared + 函数（插在敏感词分组实现之前）
  [
    '// ---- 敏感词分组（word_groups）----',
    [
      '// ---- 工作流分组（workflow_groups，2026-10-12）----',
      '// 归属存在 workflows.data.groupId（工作流表无独立列）；分组仅作组织维度，权限仍由各工作流 audience 决定',
      "const UNGROUPED_WF_GROUP_ID = 'wg_uncategorized';",
      'const insWfGroup = db.prepare(\'INSERT INTO workflow_groups (id, name, sort, system, created_at) VALUES (?, ?, ?, ?, ?)\');',
      'const getWfGroup = db.prepare(\'SELECT * FROM workflow_groups WHERE id = ?\');',
      'const getWfGroupByName = db.prepare(\'SELECT * FROM workflow_groups WHERE name = ?\');',
      'const allWfGroups = db.prepare(\'SELECT * FROM workflow_groups ORDER BY system DESC, sort, created_at\');',
      'const maxWfGroupSort = db.prepare(\'SELECT COALESCE(MAX(sort), 0) AS m FROM workflow_groups\');',
      'const updWfGroup = db.prepare(\'UPDATE workflow_groups SET name = ?, sort = ? WHERE id = ?\');',
      'const delWfGroup = db.prepare(\'DELETE FROM workflow_groups WHERE id = ?\');',
      '',
      'function listWorkflowGroups() { return allWfGroups.all(); }',
      'function findWorkflowGroupById(id) { return getWfGroup.get(String(id || \'\')) || null; }',
      'function findWorkflowGroupByName(name) { return getWfGroupByName.get(String(name || \'\')) || null; }',
      '/** 按名取组 id：存在即复用，否则新建（导入/批量场景用） */',
      'function ensureWorkflowGroupByName(name) {',
      "  const nm = String(name || '').trim().slice(0, 40);",
      '  if (!nm) return UNGROUPED_WF_GROUP_ID;',
      '  const hit = findWorkflowGroupByName(nm);',
      '  if (hit) return hit.id;',
      '  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;',
      '  insWfGroup.run(id, nm, (maxWfGroupSort.get().m || 0) + 10, 0, now());',
      '  return id;',
      '}',
      'function saveWorkflowGroup(name) {',
      "  const nm = String(name || '').trim().slice(0, 40);",
      "  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };",
      '  if (findWorkflowGroupByName(nm)) return { ok: false, status: 409, error: \'分组名已存在\' };',
      '  const id = `wg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;',
      '  insWfGroup.run(id, nm, (maxWfGroupSort.get().m || 0) + 10, 0, now());',
      '  return { ok: true, group: findWorkflowGroupById(id) };',
      '}',
      'function updateWorkflowGroup(id, patch) {',
      '  const g = findWorkflowGroupById(id);',
      '  if (!g) return { ok: false, status: 404, error: \'分组不存在\' };',
      '  if (g.system) return { ok: false, status: 400, error: \'系统分组不可修改\' };',
      '  let nm = g.name;',
      '  if (patch && patch.name !== undefined) {',
      "    nm = String(patch.name || '').trim().slice(0, 40);",
      "    if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };",
      '    const dup = findWorkflowGroupByName(nm);',
      "    if (dup && dup.id !== g.id) return { ok: false, status: 409, error: '分组名已存在' };",
      '  }',
      '  const sort = (patch && Number.isFinite(Number(patch.sort))) ? Number(patch.sort) : g.sort;',
      '  updWfGroup.run(nm, sort, g.id);',
      '  return { ok: true, group: findWorkflowGroupById(g.id) };',
      '}',
      '/** 删组：仅删组行（组内工作流的 groupId 由调用方清空 → 自动回到「未分组」） */',
      'function deleteWorkflowGroup(id) {',
      '  const g = findWorkflowGroupById(id);',
      '  if (!g) return { ok: false, status: 404, error: \'分组不存在\' };',
      '  if (g.system) return { ok: false, status: 400, error: \'系统分组不可删除\' };',
      '  delWfGroup.run(g.id);',
      '  return { ok: true };',
      '}',
      '/** 启动幂等：确保系统兜底组存在 */',
      'function migrateWorkflowGroups() {',
      '  if (!getWfGroup.get(UNGROUPED_WF_GROUP_ID)) insWfGroup.run(UNGROUPED_WF_GROUP_ID, \'未分组\', 0, 1, now());',
      '}',
      '',
      '// ---- 敏感词分组（word_groups）----',
    ].join('\n'),
    'workflow_groups 实现',
  ],
  // 1c) 启动调用（与 seedBuiltinSkills 同段）
  [
    'seedBuiltinSkills();',
    'seedBuiltinSkills();\nmigrateWorkflowGroups(); // 工作流分组：确保系统兜底组「未分组」存在（幂等）',
    '启动迁移调用',
  ],
  // 1d) 导出
  [
    '  listKnowledgeBases, findKnowledgeBase, saveKnowledgeBase, deleteKnowledgeBase, countKnowledgeBases,',
    [
      '  listWorkflowGroups, findWorkflowGroupById, findWorkflowGroupByName, ensureWorkflowGroupByName,',
      '  saveWorkflowGroup, updateWorkflowGroup, deleteWorkflowGroup, migrateWorkflowGroups, UNGROUPED_WF_GROUP_ID,',
      '  listKnowledgeBases, findKnowledgeBase, saveKnowledgeBase, deleteKnowledgeBase, countKnowledgeBases,',
    ].join('\n'),
    'db 导出',
  ],
]);
done('server/db.cjs：表 + 函数 + 迁移 + 导出');

// ---------- ② build-orchestrator：归一化加 groupId（config 顶层，audience 附近） ----------
patch('server/build-orchestrator.cjs', [
  [
    "  // 存量 scope='role' 已废弃 → 归一化为 public（role 只有两值，实际无人配置过）",
    [
      "  // 工作流分组归属（2026-10-12）：config.groupId（空 = 未分组，下发/展示时归入系统兜底组）",
      "  if (input.groupId !== undefined) {",
      "    const gid = String(input.groupId || '').trim().slice(0, 40);",
      '    if (gid) cfg.groupId = gid;',
      '  }',
      "  // 存量 scope='role' 已废弃 → 归一化为 public（role 只有两值，实际无人配置过）",
    ].join('\n'),
    '归一化 groupId',
  ],
]);
done('server/build-orchestrator.cjs：归一化 groupId');

console.log('\n第一部分完成');
