/**
 * 新增「复制工作流」功能（2026-10-05）
 *
 * 设计：
 * · 入口：列表行操作列「改文案」之后加一颗复制图标按钮（与现有 5 颗图标同风格）
 * · 命名：源名称 + 递增编号「原名(1)」「原名(2)」… 取**最小可用**编号，与全部现存名称比对保证不重复
 * · 状态：副本固定 status='draft'（草稿标签由现有状态列天然展示，黄色 Chip）
 * · 内容：提示词 / Skill / 知识库 / 输入方式 / 产出物 / 运行时 / 可见范围 / 修复上限 / 探测检查 原样克隆
 * · 排序：紧跟源工作流之后
 *
 * 落地：admin-api.copyMode + 导出；index.cjs 路由 POST /admin/modes/:mode/copy；
 *       api.copyMode；WorkflowsPage 按钮 + 提示；i18n 五语 wf_copy / wf_copy_ok
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const write = (rel, s) => fs.writeFileSync(path.join(root, rel), s);

function must(cond, msg) { if (!cond) { console.error('✗ ' + msg); process.exit(1); } }
const lines = (s) => s.split('\n');
const lineAt = (s, needle) => lines(s).findIndex((l) => l.includes(needle));

/* ---------------- 1) admin-api.cjs：copyMode ---------------- */
const COPY_FN = `/**
 * 复制工作流（2026-10-05）：把源工作流整份配置克隆成一个**新的自定义工作流**。
 * · 名称：源名称后追加递增编号「原名(1)」「原名(2)」…… 取**最小可用**编号，与全部现存名称比对保证不重复
 * · 内容：提示词 / Skill 挂载 / 知识库挂载 / 输入方式 / 产出物 / 运行时 / 可见范围 / 修复上限 / 探测检查 —— 原样克隆
 * · 初始状态固定 status='draft'（草稿）：不发布、不启用，用户端向导不展示；管理员确认无误后再「启用」
 * · 不克隆的：key（新生成）、locked（副本不锁定，方便立刻编辑）
 * · 排序：紧随源工作流之后（其后工作流整体后移一位），列表里一眼能看到副本
 * · 内置工作流也可复制（副本是普通自定义工作流，可继续编辑 / 删除）
 * @param {string} mode 源工作流标识
 */
function copyMode(mode) {
  const src = String(mode || '').trim();
  if (!db.loadWorkflow(src)) return { ok: false, status: 404, error: '源工作流不存在' };
  const srcCfg = build.getWorkflowConfig(src); // 源工作流当前生效配置（已归一化，不含 locked）

  const key = genModeKey();
  if (!key) return { ok: false, status: 500, error: '自动生成模式标识失败，请重试' };

  // 名称递增：原名(1)、(2)…… 取最小可用编号（与全部现存工作流的显示名比对）
  const baseName = String((srcCfg.meta && srcCfg.meta.name) || src).trim().slice(0, 30);
  const used = new Set(build.allModes().map((m) => String((build.getWorkflowConfig(m.mode).meta || {}).name || '')));
  let name = '';
  for (let i = 1; i <= 999; i += 1) {
    const cand = baseName + '(' + i + ')';
    if (!used.has(cand)) { name = cand; break; }
  }
  if (!name) return { ok: false, status: 500, error: '无法生成不重复的名称，请先清理同名工作流' };

  // 排序：紧跟源工作流之后（其后工作流整体后移一位）
  const ordered = build.allModes();
  const at = ordered.findIndex((m) => m.mode === src);
  const srcOrder = at >= 0 ? ordered[at].sortOrder : build.nextSortOrder();
  const newOrder = srcOrder + 1;
  for (const m of ordered) {
    if (m.mode !== src && m.sortOrder >= newOrder) {
      const c = db.loadWorkflow(m.mode);
      if (c) db.saveWorkflow(m.mode, { ...c, sortOrder: m.sortOrder + 1 });
    }
  }

  // 克隆配置：status 强制 draft；meta.name / type_name 换新名；locked 不带过来
  const cfg = build.normalizeWorkflowConfig(key, {
    ...srcCfg,
    sortOrder: newOrder,
    status: 'draft',
    meta: { ...(srcCfg.meta || {}), name, type_name: name },
  });
  db.saveWorkflow(key, cfg);
  const s = db.listWorkflows().find((w) => w.type === key);
  return {
    ok: true, mode: key, name, source: src, builtin: false, status: 'draft',
    meta: modeMeta(key), config: build.getWorkflowConfig(key), updatedAt: s?.updatedAt || null,
  };
}

`;

{
  let s = read('server/admin-api.cjs');
  const arr = lines(s);
  const i = arr.findIndex((l) => l.startsWith('function deleteMode(mode) {'));
  must(i > 0, 'admin-api.cjs 未找到 deleteMode');
  // 函数上方的单行 JSDoc 也要留在 deleteMode 上，故插到注释行之前
  const ins = (arr[i - 1] || '').trim().startsWith('/**') ? i - 1 : i;
  arr.splice(ins, 0, ...COPY_FN.split('\n'));
  s = arr.join('\n');
  const exp = '  listModes, saveMode, createMode, deleteMode, moveMode, appTypesWithOverrides,';
  must(s.includes(exp), 'admin-api.cjs 导出锚点缺失');
  s = s.replace(exp, '  listModes, saveMode, createMode, copyMode, deleteMode, moveMode, appTypesWithOverrides,');
  write('server/admin-api.cjs', s);
  console.log('✓ admin-api.cjs：copyMode 已插入（L' + (ins + 1) + '）+ 已导出');
}

/* ---------------- 2) index.cjs：路由 ---------------- */
{
  let s = read('server/index.cjs');
  const arr = lines(s);
  const i = lineAt(s, '// POST /api/admin/modes/:mode/move 排序');
  must(i > 0, 'index.cjs 未找到 move 路由锚点');
  const RT = [
    '    // POST /api/admin/modes/:mode/copy 复制工作流（副本为新自定义工作流，初始 status=draft：草稿态、不发布、用户端不可见）',
    '    const copyModeM = /^\\/admin\\/modes\\/([^/]+)\\/copy$/.exec(p);',
    "    if (copyModeM && req.method === 'POST') {",
    "      const a = guard(req, res, 'menu:workflows');",
    '      if (!a.ok) return;',
    '      const r = admin.copyMode(decodeURIComponent(copyModeM[1]));',
    '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
    '    }',
  ];
  arr.splice(i, 0, ...RT);
  write('server/index.cjs', arr.join('\n'));
  console.log('✓ index.cjs：复制路由已插入（L' + (i + 1) + '）');
}

/* ---------------- 3) api.js ---------------- */
{
  let s = read('console/src/api.js');
  const arr = lines(s);
  const i = arr.findIndex((l) => l.includes('moveMode(mode, dir)'));
  must(i > 0, 'api.js 未找到 moveMode');
  arr.splice(i + 1, 0, "  copyMode(mode) { return post(`/admin/modes/${encodeURIComponent(mode)}/copy`, {}); }, // 复制工作流（副本初始为草稿）");
  write('console/src/api.js', arr.join('\n'));
  console.log('✓ api.js：copyMode 已加');
}

/* ---------------- 4) WorkflowsPage.jsx ---------------- */
{
  let s = read('console/src/pages/WorkflowsPage.jsx');

  // 4.1 图标 import
  const impAnchor = "import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';";
  must(s.includes(impAnchor), 'WorkflowsPage 图标 import 锚点缺失');
  s = s.replace(impAnchor, impAnchor + "\nimport ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';");

  // 4.2 state
  const stAnchor = '  const [unlockTarget, setUnlockTarget] = useState(null); // 解锁双重验证的目标模式';
  must(s.includes(stAnchor), 'WorkflowsPage state 锚点缺失');
  s = s.replace(stAnchor, stAnchor + '\n  const [copying, setCopying] = useState(null);      // 正在复制的工作流（防重复点击）');

  // 4.3 doCopy 函数（插在 doLock 注释前）
  const fnAnchor = '  /** 锁定 = 自由操作；解锁走 UnlockDialog 双重验证（密码 + 管理员邮箱验证码） */';
  must(s.includes(fnAnchor), 'WorkflowsPage doLock 锚点缺失');
  const DO_COPY = [
    '  /**',
    '   * 复制工作流：副本命名「原名(1)」「原名(2)」递增且不与现存名称重复；',
    "   * 内容（提示词 / Skill / 知识库 / 输入方式 / 产出物 / 可见范围）与原工作流完全一致，",
    "   * 初始状态为草稿（不发布、不启用，用户端向导不展示），确认无误后在列表里点「启用」即可发布。",
    '   */',
    '  const doCopy = async (row) => {',
    '    setCopying(row.mode);',
    '    setCreateMsg(null);',
    '    try {',
    '      const r = await api.copyMode(row.mode);',
    "      setCreateMsg({ type: 'success', text: t('wf_copy_ok', { name: r.name }) });",
    '      crud.load(); // 顺序被重排 + 新增一行，直接重拉保证与服务端一致',
    '    } catch (e) {',
    "      setCreateMsg({ type: 'error', text: e.message });",
    '    } finally {',
    '      setCopying(null);',
    '    }',
    '  };',
    '',
  ].join('\n');
  s = s.replace(fnAnchor, DO_COPY + fnAnchor);

  // 4.4 行操作列按钮（改文案之后）
  const btnAnchor = [
    "                  <Tooltip title={t('wf_edit_meta')}>",
    '                    <IconButton size="small" onClick={() => setMetaEdit({ mode: row.mode, meta: { ...row.meta } })}>',
    '                      <EditOutlinedIcon fontSize="small" />',
    '                    </IconButton>',
    '                  </Tooltip>',
  ].join('\n');
  must(s.includes(btnAnchor), 'WorkflowsPage 改文案按钮锚点缺失');
  const COPY_BTN = [
    "                  <Tooltip title={t('wf_copy')}>",
    '                    <span>',
    '                      <IconButton size="small" disabled={copying === row.mode} onClick={() => doCopy(row)}>',
    '                        <ContentCopyOutlinedIcon fontSize="small" />',
    '                      </IconButton>',
    '                    </span>',
    '                  </Tooltip>',
  ].join('\n');
  s = s.replace(btnAnchor, btnAnchor + '\n' + COPY_BTN);

  write('console/src/pages/WorkflowsPage.jsx', s);
  console.log('✓ WorkflowsPage.jsx：复制按钮 + doCopy 已加');
}

/* ---------------- 5) i18n 五语 ---------------- */
{
  const MAP = {
    zh: ["  wf_copy: '复制工作流',", "  wf_copy_ok: '已复制为「{name}」（草稿状态：未发布，用户端不可见；确认无误后点「启用」即可发布）',"],
    en: ["  wf_copy: 'Duplicate',", "  wf_copy_ok: 'Duplicated as \"{name}\" (draft: not published, hidden from end users — click Enable to publish)',"],
    th: ["  wf_copy: 'ทำสำเนาเวิร์กโฟลว์',", "  wf_copy_ok: 'ทำสำเนาเป็น \"{name}\" (ฉบับร่าง: ยังไม่เผยแพร่ ผู้ใช้ปลายทางมองไม่เห็น — กด เปิดใช้ เพื่อเผยแพร่)',"],
    ms: ["  wf_copy: 'Salin aliran kerja',", "  wf_copy_ok: 'Disalin sebagai \"{name}\" (draf: belum diterbitkan, tersembunyi daripada pengguna — klik Aktifkan untuk terbitkan)',"],
    fr: ["  wf_copy: 'Dupliquer le flux',", "  wf_copy_ok: 'Dupliqué en « {name} » (brouillon : non publié, invisible pour les utilisateurs — cliquez sur Activer pour publier)',"],
  };
  for (const [lang, add] of Object.entries(MAP)) {
    const rel = 'console/src/i18n/' + lang + '.js';
    let s = read(rel);
    const arr = lines(s);
    const i = arr.findIndex((l) => l.trim().startsWith('wf_ai_ok:'));
    must(i > 0, rel + ' 未找到 wf_ai_ok 锚点');
    arr.splice(i + 1, 0, ...add);
    write(rel, arr.join('\n'));
    console.log('✓ i18n ' + lang + '：wf_copy / wf_copy_ok 已加');
  }
}

console.log('\n全部补丁应用完成');
