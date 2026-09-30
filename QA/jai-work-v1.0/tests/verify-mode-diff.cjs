#!/usr/bin/env node
/**
 * 一次性实证脚本：不同工作模式的 LLM 产物是否真的不同（本次「模式差异化」改造的最终验收）。
 * 走中台试跑通道（平台兜底模型），只跑生成节点，不落库 / 不起沙箱 / 不写盘。
 *
 * 用法：MODES=site,doc node QA/jai-work-v1.0/tests/verify-mode-diff.cjs
 * 判定：各模式 fileList（页面清单）应按 MODE_PAGES 分化 —— site 5 页 / doc 3 页(home,list,detail)
 *
 * ⚠️ 非自动回归：每次真实调用平台兜底模型，单模式 1~3 分钟，人工按需触发。
 * 结果（2026-09-30）：site ✅ 7 文件(home/about/service/contact/activity) ；doc ✅ 5 文件(home/list/detail)。
 * 注意 LLM 有偶发输出不合规（首次 doc 曾 validate 失败），端到端由修复循环 ≤3 次兜住，试跑通道单次不循环会直接暴露。
 */
const admin = require('../../../jai-work-v1.0/server/admin-api.cjs');

const MODES = (process.env.MODES || 'site,doc').split(',').map((s) => s.trim()).filter(Boolean);

(async () => {
  const out = [];
  for (const m of MODES) {
    process.stdout.write(`\n[${m}] 试跑中…\n`);
    let r;
    try {
      r = await admin.testWorkflow(m, {});
    } catch (e) {
      r = { ok: false, error: `异常：${e.message}` };
    }
    out.push({
      mode: m, ok: !!r.ok, ms: r.ms, model: r.model, keySource: r.keySource,
      skills: r.skills, files: r.files, fileList: r.fileList || [], error: r.error || null,
      errors: r.errors || [], attemptsLog: r.attemptsLog || [],
    });
    console.log(`[${m}] ok=${r.ok} 文件数=${r.files ?? '-'} 耗时=${r.ms ?? '-'}ms 模型=${r.model || '-'}`);
    if (r.skills?.length) console.log(`     挂载 Skill：${r.skills.join(' / ')}`);
    if (r.fileList?.length) console.log(`     产物：${r.fileList.join(', ')}`);
    if (r.attemptsLog?.length) console.log(`     调用轨迹：${r.attemptsLog.join(' → ')}`);
    if (!r.ok) console.log(`     错误：${r.error}`);
    if (r.errors?.length) {
      console.log(`     校验明细（${r.errors.length} 条）：`);
      for (const e of r.errors) console.log(`       - [${e.type}] ${e.file}: ${e.message}`);
    }
  }

  console.log('\n=== 汇总（JSON） ===');
  console.log(JSON.stringify(out, null, 2));

  // 差异断言：页面清单（.html 件）按模式分化
  const html = (x) => x.fileList.filter((f) => f.endsWith('.html')).sort().join('|');
  const sets = out.filter((x) => x.ok).map((x) => ({ mode: x.mode, html: html(x) }));
  const distinct = new Set(sets.map((s) => s.html));
  console.log('\n=== 判定 ===');
  sets.forEach((s) => console.log(`  ${s.mode}: ${s.html || '(空)'}`));
  if (sets.length < 2) console.log('  ⚠️ 成功模式不足 2 个，无法比对');
  else console.log(distinct.size > 1 ? '  ✅ 各模式页面清单不同 —— 模式差异化生效' : '  ❌ 各模式产物完全一致 —— 差异化未生效');

  process.exit(0);
})();
