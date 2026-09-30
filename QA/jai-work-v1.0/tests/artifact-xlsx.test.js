/**
 * QA · 产出物框架 · Excel（Ⅱ 渲染型）
 * 运行：node QA/jai-work-v1.0/tests/artifact-xlsx.test.js（模块级，用 mock LLM）
 *
 * 验证 Ⅱ 类产出物机制：**LLM 只出结构化 JSON，后端渲染成真 .xlsx**（设计文档 §7.3）。
 *
 * 覆盖：
 *  1. 生成：JSON → xlsx buffer（可被 SheetJS 读回、表头/数据/列宽/公式/合并）
 *  2. 结构围栏：列数与表头不一致 / 超行数 / 超列数 / 缺 sheets → errors 进修复循环
 *  3. 校验器：文件可打开 / 表头非空 / 含数据行 / 公式无错误值
 *  4. 表名合法化（超 31 字符、非法字符、重名）
 *  5. 端到端：工作流 outputs=['xlsx'] → 任务 artifact=xlsx → 单文件交付（不打包）
 */
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');

process.env.JAI_DEMO_DELAY = '0';
const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const artifacts = require(path.join(ROOT, 'engines', 'artifacts', 'index.js'));
require(path.join(ROOT, 'engines', 'artifacts', 'builtin.js')).install();
const xlsxGen = require(path.join(ROOT, 'engines', 'artifacts', 'generators', 'xlsx.js'));
const xlsxVal = require(path.join(ROOT, 'engines', 'artifacts', 'validators', 'xlsx.js'));
const XLSX = xlsxGen.loadDep('xlsx');
const build = require(path.join(ROOT, 'server', 'build-orchestrator.cjs'));
const db = require(path.join(ROOT, 'server', 'db.cjs'));

let passed = 0;
async function ok(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

const PRD = { project: { name: '考勤表', type: 'doc', summary: '整理成规范考勤表' } };
const mkCaller = (out) => async () => out;

const GOOD = JSON.stringify({
  sheets: [{
    name: '考勤表',
    columns: [{ title: '姓名', width: 12 }, { title: '日期', width: 12 }, { title: '工时', width: 8 }],
    rows: [['张三', '2026-10-01', 8], ['李四', '2026-10-01', 7.5]],
    formulas: [{ cell: 'C4', expr: 'SUM(C2:C3)' }],
    merges: ['A1:C1'],
  }],
});

async function waitTerminal(taskId, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const t = build.getTask(taskId);
    if (!t) throw new Error('任务丢失');
    if (['READY_FOR_REVIEW', 'FAILED', 'STOPPED', 'DELIVERED'].includes(t.status)) return t;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('等待任务终态超时');
}

(async () => {
  console.log('— 产出物框架 · Excel —');

  await ok('生成：JSON → xlsx，可被读回且表头/数据/列宽/公式/合并都在', async () => {
    const r = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(GOOD) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].path, '考勤表.xlsx');
    assert.ok(Buffer.isBuffer(r.files[0].buffer), '应是二进制 buffer');

    // 列宽需要 cellStyles:true 才会被解析出来（SheetJS 默认不读样式）
    const wb = XLSX.read(r.files[0].buffer, { type: 'buffer', cellStyles: true });
    assert.deepEqual(wb.SheetNames, ['考勤表']);
    const ws = wb.Sheets['考勤表'];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
    assert.deepEqual(aoa[0], ['姓名', '日期', '工时'], '表头应写入');
    assert.deepEqual(aoa[1], ['张三', '2026-10-01', 8], '数据行应写入');
    assert.equal(aoa.length, 4, '2 行数据 + 表头 + 公式行');
    assert.equal(ws['C4'].f, 'SUM(C2:C3)', '公式应写入');
    assert.ok(ws['!cols'] && ws['!cols'][0].wch === 12, '列宽应写入');
    assert.ok(ws['!merges'] && ws['!merges'].length === 1, '合并应写入');
  });

  await ok('结构围栏：行内列数与表头不一致 → 返回 errors（进修复循环）', async () => {
    const bad = JSON.stringify({ sheets: [{ name: 'S', columns: [{ title: 'A' }, { title: 'B' }], rows: [['only-one']] }] });
    const r = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(bad) });
    assert.equal(r.ok, false);
    assert.equal(r.stage, 'validate');
    assert.match(r.error, /列数/);
    assert.ok(Array.isArray(r.errors) && r.errors.length);
  });

  await ok('结构围栏：缺少 sheets / 超列数上限 → 拒绝', async () => {
    const noSheets = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller('{"foo":1}') });
    assert.equal(noSheets.ok, false);

    const manyCols = JSON.stringify({
      sheets: [{ name: 'S', columns: Array.from({ length: 61 }, (_, i) => ({ title: `c${i}` })), rows: [] }],
    });
    const r = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(manyCols) });
    assert.equal(r.ok, false);
    assert.match(r.error, /列数超过/);
  });

  await ok('表名合法化：超长 / 非法字符 / 重名都能安全落表', async () => {
    const dup = JSON.stringify({
      sheets: [
        { name: '同名/表*名'.repeat(8), columns: [{ title: 'A' }], rows: [['1']] },
        { name: '同名/表*名'.repeat(8), columns: [{ title: 'A' }], rows: [['2']] },
      ],
    });
    const r = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(dup) });
    assert.equal(r.ok, true, r.error);
    const wb = XLSX.read(r.files[0].buffer, { type: 'buffer' });
    assert.equal(wb.SheetNames.length, 2, '两张表都应在');
    assert.notEqual(wb.SheetNames[0], wb.SheetNames[1], '重名应被改名');
    for (const n of wb.SheetNames) {
      assert.ok(n.length <= 31, `表名应 ≤31 字符：${n}`);
      assert.ok(!/[:\\/?*[\]]/.test(n), `表名不应含非法字符：${n}`);
    }
  });

  await ok('校验器：合法表全过', async () => {
    const g = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(GOOD) });
    const checks = xlsxVal.xlsx({ files: g.files });
    assert.ok(checks.every((c) => c.ok), `应全过：${JSON.stringify(checks)}`);
    assert.ok(checks.some((c) => c.name === '文件可打开'));
    assert.ok(checks.some((c) => c.name === '公式无错误值'));
  });

  await ok('校验器：只有表头没数据 → 不通过', async () => {
    const headerOnly = JSON.stringify({ sheets: [{ name: 'S', columns: [{ title: 'A' }], rows: [] }] });
    const g = await xlsxGen.generate({ artifact: artifacts.get('xlsx'), prd: PRD, caller: mkCaller(headerOnly) });
    const checks = xlsxVal.xlsx({ files: g.files });
    assert.equal(checks.find((c) => c.name === '含数据行').ok, false);
  });

  await ok('校验器：非 xlsx 产物 → 直接报产物缺失', async () => {
    const checks = xlsxVal.xlsx({ files: [{ path: 'a.md', content: 'x' }] });
    assert.equal(checks[0].ok, false);
  });

  // ---- 端到端 ----
  const snap = require('./helpers/db-snapshot.cjs');
  const wfSnap = snap.snapshot(db.db, 'workflows');
  const createdTaskIds = [];
  const createdModes = [];
  try {
    const key = `tdemo-xlsx-${Date.now().toString(36)}`;
    createdModes.push(key);
    db.saveWorkflow(key, build.normalizeWorkflowConfig(key, {
      v: 3, baseMode: 'site', status: 'active', outputs: ['xlsx'],
      input: { kind: 'material', accept: ['.xlsx'] }, meta: { name: '考勤表制作' },
    }));

    build.__setLlmCallerResolver(() => {
      const fn = async () => GOOD;
      fn.config = { source: 'mock', model: 'mock-1' };
      return fn;
    });

    const prd = {
      project: { name: '考勤表', desc: 't', type: key, complexity: 'L1' },
      pages: [], features: [], dataModel: [], auth: { login: false, admin: false },
      security: { level: 'basic' }, tests: [], defaults: [],
      meta: { from: { projectId: 'p_art_xlsx' }, version: 'v1.0.test', locked: true },
    };
    const r = await build.startBuild({ prd, answerJson: { meta: { type: key }, func: {}, user: {}, tech: {} } });
    assert.ok(r.ok, r.error);
    createdTaskIds.push(r.taskId);
    const t = await waitTerminal(r.taskId);

    await ok('端到端：xlsx 工作流 → 单文件 .xlsx 直给（不打包）+ 结构校验通过', async () => {
      assert.equal(t.artifact, 'xlsx');
      assert.equal(t.status, 'READY_FOR_REVIEW', `实际 ${t.status}（${t.error || ''}）`);
      assert.equal(t.packageName, '考勤表.xlsx', `应直给 .xlsx，实际 ${t.packageName}`);
      assert.ok(!/\.zip$/i.test(t.packageName || ''), '单文件不应打包');
      assert.ok(fs.existsSync(t.packagePath), '交付文件应存在');
      const names = (t.testReport || []).map((x) => x.name);
      assert.ok(names.includes('文件可打开'), `缺少 xlsx 校验项：${names.join(',')}`);
      assert.ok((t.testReport || []).every((x) => x.ok), '应全部通过');
    });
  } finally {
    build.__setLlmCallerResolver(null);
    for (const id of createdTaskIds) {
      try { db.db.prepare('DELETE FROM tasks WHERE task_id = ?').run(id); } catch { /* ignore */ }
      try { build.tasks.delete(id); } catch { /* ignore */ }
    }
    for (const k of createdModes) { try { db.deleteWorkflow(k); } catch { /* ignore */ } }
    snap.restore(db.db, 'workflows', wfSnap);
  }

  console.log(`\n🎉 Excel 产出物测试 ${passed} 项全绿`);
})();
