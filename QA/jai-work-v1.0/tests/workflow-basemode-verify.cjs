/**
 * QA 冒烟 · 自定义工作流的「基础形态（baseMode）」判定与落库（2026-10-07）
 *
 * 背景：中台创建工作流的三条链路（AI 单草稿 / AI 批量 / 手动）此前都不传 baseMode，
 *       一律回退 site → 所有工作流都挂「模板 · 官网/落地页」，页面清单也按官网生成。
 * 本脚本覆盖修复后的行为，**不触发真实模型调用**：
 *   ① 提示词：buildDraftPrompt 要求 AI 判断 baseMode 并把它写进输出 JSON
 *   ② 归一化：normBaseMode / optBaseMode（合法 / 大小写 / 空白 / 非法 / 空）
 *   ③ 落库：createModesBatch({baseMode:'tool'}) → 建出的工作流 baseMode=tool、generate 挂
 *      builtin-tpl-tool（**建完立即删除，不污染真实数据**）
 *   ④ 回归：不传 baseMode → 仍兜底 site（旧行为不变）；参数校验未被破坏
 * 运行：node QA/jai-work-v1.0/tests/workflow-basemode-verify.cjs
 */
const path = require('node:path');
const admin = require(path.resolve(__dirname, '../../../jai-work-v1.0/server/admin-api.cjs'));
const db = require(path.resolve(__dirname, '../../../jai-work-v1.0/server/db.cjs'));

let pass = 0;
let fail = 0;
const ok = (c, label) => {
  if (c) { pass += 1; console.log(`  ✓ ${label}`); } else { fail += 1; console.log(`  ✗ ${label}`); }
};

(async () => {
  console.log('\n① 提示词（buildDraftPrompt）');
  const p = admin.buildDraftPrompt('给纺织厂做一个财务月结小工具', true);
  ok(p.includes('基础形态（baseMode'), '含「基础形态」判断段');
  for (const m of ['site', 'portal', 'tool', 'doc', 'chat']) ok(p.includes(`- ${m}：`), `列出形态 ${m}`);
  ok(p.includes('"baseMode":"site|portal|tool|doc|chat"'), '输出 JSON 含 baseMode 字段');

  console.log('\n② 归一化（normBaseMode / optBaseMode）');
  ok(admin.normBaseMode('tool') === 'tool', "normBaseMode('tool') → tool");
  ok(admin.normBaseMode('  DOC ') === 'doc', '大小写 / 空白容错 → doc');
  ok(admin.normBaseMode('website') === 'site', '非法值 → 兜底 site');
  ok(admin.normBaseMode(undefined) === 'site', '缺失 → 兜底 site');
  ok(admin.optBaseMode('chat') === 'chat', "optBaseMode('chat') → chat");
  ok(admin.optBaseMode('nope') === undefined, 'optBaseMode 非法 → undefined（交下游兜底）');

  console.log('\n③ 批量创建落库（createModesBatch，建完即删）');
  const aud = { scope: 'group', groupIds: ['__probe_group__'] };

  const r1 = await admin.createModesBatch({
    items: [{ name: '__basemode_probe_tool__', desc: '临时探针：验证 baseMode 透传', baseMode: 'tool', flow: 'result' }],
    audience: aud, status: 'draft',
  });
  ok(r1.ok && r1.created.length === 1, '带 baseMode 的条目创建成功');
  const key1 = r1.created[0] && r1.created[0].mode;
  const cfg1 = key1 ? db.loadWorkflow(key1) : null;
  ok(!!cfg1, '能从库里读回新建的工作流');
  ok(cfg1 && cfg1.baseMode === 'tool', 'baseMode 落库为 tool（不再是 site）');
  const gen1 = (cfg1 && cfg1.nodeSkills && cfg1.nodeSkills.generate) || [];
  ok(gen1.includes('builtin-tpl-tool'), 'generate 默认挂 builtin-tpl-tool（模板 · 简单业务工具）');
  ok(!gen1.includes('builtin-tpl-site'), '不再挂 builtin-tpl-site（模板 · 官网/落地页）');

  const r2 = await admin.createModesBatch({
    items: [{ name: '__basemode_probe_legacy__', desc: '临时探针：缺省兜底', flow: 'full' }],
    audience: aud, status: 'draft',
  });
  const key2 = r2.created[0] && r2.created[0].mode;
  const cfg2 = key2 ? db.loadWorkflow(key2) : null;
  ok(cfg2 && cfg2.baseMode === 'site', '不传 baseMode → 仍兜底 site（旧行为不变）');

  if (key1) db.deleteWorkflow(key1);
  if (key2) db.deleteWorkflow(key2);
  ok(!db.loadWorkflow(key1) && !db.loadWorkflow(key2), '临时工作流已清理（不污染真实数据）');

  console.log('\n④ 参数校验回归（createModesBatch）');
  const rEmpty = await admin.createModesBatch({ items: [], audience: aud });
  ok(!rEmpty.ok && rEmpty.status === 400, '空清单 → 400');
  const rNoAud = await admin.createModesBatch({
    items: [{ name: 'x' }], audience: { scope: 'group', groupIds: [] },
  });
  ok(!rNoAud.ok && rNoAud.status === 400, '未选分组 → 400');

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e); process.exit(1); });
