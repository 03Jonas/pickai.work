/**
 * 工作流封面图（2026-10-05）
 * 中台「编辑文案」新增图片上传 → 用户端「新工作」卡片封面；无图回退黄色文件夹默认占位。
 * 尺寸约定：展示区 68×56 CSS px（与文件夹图标同位同尺寸，UI 风格不变）；
 * 推荐上传 480×400（6:5，≈7 倍余量）；非标比例 objectFit:'cover' 等比缩放居中裁剪，绝不拉伸。
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = p(rel);
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- 1) 归一化：meta 白名单加 cover ----------
patch('server/build-orchestrator.cjs', [
  [
    "    for (const k of ['name', 'desc', 'type_name']) {\n      if (typeof input.meta[k] === 'string' && input.meta[k].trim()) meta[k] = input.meta[k].trim().slice(0, 200);\n    }",
    [
      "    for (const k of ['name', 'desc', 'type_name']) {",
      "      if (typeof input.meta[k] === 'string' && input.meta[k].trim()) meta[k] = input.meta[k].trim().slice(0, 200);",
      '    }',
      "    // 封面（2026-10-05）：仅接受站内 uploads 相对 URL（防外链注入）；空/非法不写入 → 用户端回退默认文件夹图",
      "    const cv = String(input.meta.cover || '').trim();",
      "    if (/^\\/api\\/uploads\\/[a-z0-9_-]+\\.(png|jpg|jpeg|gif|webp)$/i.test(cv)) meta.cover = cv.slice(0, 200);",
    ].join('\n'),
    'meta 白名单加 cover',
  ],
]);
done('server/build-orchestrator.cjs：meta 白名单 + cover');

// ---------- 2) admin-api：modeMeta / appTypesWithOverrides 下发 cover + setWorkflowCover ----------
patch('server/admin-api.cjs', [
  [
    "    desc: ov.desc || base.desc || '',\n    overridden: Object.keys(ov).length > 0, // 是否被中台改过（与内置文案有差异）",
    "    desc: ov.desc || base.desc || '',\n    cover: ov.cover || null, // 封面图（用户端「新工作」卡片；无 → 默认文件夹占位）\n    overridden: Object.keys(ov).length > 0, // 是否被中台改过（与内置文案有差异）",
    'modeMeta 加 cover',
  ],
  [
    "        // v4：工作形态（截断位）—— 用户端按它决定走哪套外壳（full 项目型 / result 单次任务型 / answer 问答型）\n        flow: build.flowOf(mode),",
    "        // v4：工作形态（截断位）—— 用户端按它决定走哪套外壳（full 项目型 / result 单次任务型 / answer 问答型）\n        flow: build.flowOf(mode),\n        cover: ov.cover || null, // 封面图（无 → 默认文件夹占位）",
    'appTypesWithOverrides 下发 cover',
  ],
  // 新函数：插在 listArtifacts 之前
  [
    "/** 产出物注册表（中台「工作流 → 产出物形态」勾选框数据源；deferred 的暂缓项不下发） */function listArtifacts() {",
    [
      '/**',
      ' * 设置/清除工作流封面（中台「编辑文案」弹窗）：图片落 uploads（前缀 wfcover-），URL 存 meta.cover。',
      ' * body { dataUrl } = 上传并设置；body { cover: \'\' } = 清除（回退默认文件夹图）。锁定的工作流照常可编辑（锁定只防删）。',
      ' */',
      'function setWorkflowCover(mode, body) {',
      "  const m = String(mode || '');",
      "  if (!build.isBuiltinMode(m) && !build.isValidModeKey(m)) return { ok: false, status: 400, error: '未知工作流' };",
      "  if (!db.loadWorkflow(m)) return { ok: false, status: 404, error: '工作流不存在' };",
      "  if (String(body && body.cover || '').trim() === '' && !body?.dataUrl) {",
      '    const cfg = build.getWorkflowConfig(m);',
      '    if (cfg.meta && cfg.meta.cover) delete cfg.meta.cover;',
      '    db.saveWorkflow(m, cfg);',
      "    return { ok: true, cover: null };",
      '  }',
      "  const up = uploadBrandImage(body && body.dataUrl, 'wfcover');",
      '  if (!up.ok) return up;',
      '  const cfg = build.getWorkflowConfig(m);',
      '  cfg.meta = { ...(cfg.meta || {}), cover: up.url };',
      '  db.saveWorkflow(m, cfg);',
      '  return { ok: true, cover: up.url };',
      '}',
      '',
      "/** 产出物注册表（中台「工作流 → 产出物形态」勾选框数据源；deferred 的暂缓项不下发） */function listArtifacts() {",
    ].join('\n'),
    'setWorkflowCover 函数',
  ],
]);
done('server/admin-api.cjs：下发 cover + setWorkflowCover');

// 导出清单
{
  const f = p('server/admin-api.cjs');
  let s = fs.readFileSync(f, 'utf8');
  const m = s.match(/  copyMode, setModeLocked,/);
  if (m) {
    s = s.replace(m[0], '  copyMode, setModeLocked, setWorkflowCover,');
  } else if (!/setWorkflowCover,/.test(s.split('module.exports')[1] || '')) {
    // 兜底：找 module.exports 里任意已知导出（saveMode,）
    const anchor = '  saveMode,';
    if (!s.includes(anchor)) { console.log('  ✗ 导出锚点缺失'); process.exit(1); }
    s = s.replace(anchor, '  saveMode, setWorkflowCover,');
  }
  fs.writeFileSync(f, s);
}
done('server/admin-api.cjs：导出 setWorkflowCover');

// ---------- 3) index.cjs 路由（copy 相邻，POST 区） ----------
patch('server/index.cjs', [
  [
    "    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）",
    [
      "    // POST /api/admin/modes/:mode/cover 设置/清除封面图 { dataUrl } 或 { cover:'' }（中台「编辑文案」）",
      "    if (p.startsWith('/admin/modes/') && p.endsWith('/cover') && req.method === 'POST') {",
      "      const a = guard(req, res, 'menu:workflows');",
      '      if (!a.ok) return;',
      "      const mode = decodeURIComponent(p.slice('/admin/modes/'.length, -'/cover'.length));",
      '      const r = admin.setWorkflowCover(mode, body);',
      '      return sendJson(res, r, r.ok ? 200 : r.status || 400);',
      '    }',
      '',
      "    // POST /api/admin/modes/:mode/move 排序 {dir:'up'|'down'}（直接决定用户端向导卡片顺序）",
    ].join('\n'),
    'cover 路由',
  ],
]);
done('server/index.cjs：POST /admin/modes/:mode/cover');

// ---------- 4) console api.js ----------
patch('console/src/api.js', [
  [
    "  copyMode(mode) { return post(`/admin/modes/${encodeURIComponent(mode)}/copy`, {}); },",
    [
      "  copyMode(mode) { return post(`/admin/modes/${encodeURIComponent(mode)}/copy`, {}); },",
      "  setWorkflowCover(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/cover`, payload); }, // 封面：{dataUrl} 上传 / {cover:''} 清除",
    ].join('\n'),
    'api.setWorkflowCover',
  ],
]);
done('console/src/api.js：setWorkflowCover');

console.log('\n后端与 API 完成');
