#!/usr/bin/env node
/**
 * 工作流市场回归（V2.2 · 2026-10-17）
 *
 * 覆盖「上传默认隐藏 → 显式上架 → 市场可见 → 下载落地 → 下架不影响已下载」全链路。
 * 直接用 `JAI_DATA_DIR` 指向**临时目录**（不启 HTTP、不碰真实 term.db），可反复执行、零副作用。
 *
 * 断言面：
 *   [1] 结构 · market_visible 列存在且默认 0（**上传即隐藏**是本功能的根口径）
 *   [2] 上架 · 单条 setContentMarketVisible / 批量 batchSetContentMarketVisible
 *   [3] 改名不冲掉上架态（saveContentWorkflow 未显式传 marketVisible 时保留库中原值）
 *   [4] listMarketWorkflows：只出上架项 + downloaded 标记 + 截断上限
 *   [5] downloadFromMarket：幂等 / 下架后拒下载 / 未注册实例 404
 *   [6] 动作取值 = `download`（不是 `assign`）；下载记录**可撤回**（守卫已放宽）
 *   [7] 下架**不影响**已下载实例的期望态（contentOfInstance 不按 market_visible 过滤）
 *   [8] 守卫 · 非 workflow 类型不支持市场操作
 *
 * 用法：node QA/terminal/tests/market-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离数据目录（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-market-'));
process.env.JAI_DATA_DIR = TMP;

const db = require('../../../term-server/db.cjs');
const content = require('../../../term-server/content.cjs');

let pass = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${e.message}`);
  }
}
function ok(r, msg) {
  assert.equal(r && r.ok, true, `${msg}（实际：${JSON.stringify(r)}）`);
  return r;
}

console.log(`\n工作流市场回归（数据目录：${TMP}）\n`);

// ---------------------------------------------------------------------------
console.log('[1] 结构 · market_visible 默认隐藏');
const wfPayload = (id, name, desc) => ({
  workflow: { id, name, mode: id, data: { meta: { desc }, maxFix: 3 } },
  skills: [], knowledgeBases: [],
});
ok(content.ingest('inst-0001', wfPayload('wf-a', '客服质检', '质检客服会话')), '上传 wf-a');
ok(content.ingest('inst-0001', wfPayload('wf-b', '周报生成', '自动汇总周报')), '上传 wf-b');

check('上传后 marketVisible = false（默认隐藏）', () => {
  assert.equal(db.findContentWorkflow('wf-a').marketVisible, false);
});
check('默认状态下市场列表为空', () => {
  assert.equal(content.listMarketWorkflows('inst-0002').items.length, 0);
});

// ---------------------------------------------------------------------------
console.log('[2] 上架 · 单条 / 批量');
check('单条上架 → true', () => {
  const r = ok(content.setContentMarketVisible('workflow', 'wf-a', true), '上架 wf-a');
  assert.equal(r.item.marketVisible, true);
  assert.equal(db.findContentWorkflow('wf-a').marketVisible, true);
});
check('未上架的仍在市场外', () => {
  const ids = content.listMarketWorkflows('inst-0002').items.map((x) => x.id);
  assert.deepEqual(ids, ['wf-a']);
});
check('批量上架 wf-b', () => {
  const r = ok(content.batchSetContentMarketVisible('workflow', ['wf-b'], true), '批量上架');
  assert.equal(r.changed, 1);
});
check('市场列表含两条', () => {
  assert.equal(content.listMarketWorkflows('inst-0002').items.length, 2);
});
check('批量下架 wf-b', () => {
  const r = ok(content.batchSetContentMarketVisible('workflow', ['wf-b'], false), '批量下架');
  assert.equal(r.changed, 1);
  assert.equal(content.listMarketWorkflows('inst-0002').items.length, 1);
});

// ---------------------------------------------------------------------------
console.log('[3] 改名不冲掉上架态');
check('改信息后 marketVisible 保留 true', () => {
  ok(content.updateContent('workflow', 'wf-a', { name: '客服质检（改名）' }), '改信息');
  assert.equal(db.findContentWorkflow('wf-a').marketVisible, true, '上架态被冲掉了');
  assert.equal(db.findContentWorkflow('wf-a').name, '客服质检（改名）');
});
check('显式传 marketVisible 可下架（走同一条保存路径）', () => {
  const wf = db.findContentWorkflow('wf-a');
  const saved = db.saveContentWorkflow({
    id: wf.id, name: wf.name, mode: wf.mode, data: wf.data, groupId: wf.groupId || '', marketVisible: false,
  });
  assert.equal(saved.marketVisible, false);
  assert.equal(db.findContentWorkflow('wf-a').marketVisible, false);
  ok(content.setContentMarketVisible('workflow', 'wf-a', true), '再上架回来');
});

// ---------------------------------------------------------------------------
console.log('[4] listMarketWorkflows · 字段与标记');
check('返回字段齐全', () => {
  const it = content.listMarketWorkflows('inst-0002').items[0];
  assert.equal(it.id, 'wf-a');
  assert.equal(it.name, '客服质检（改名）');
  assert.equal(it.desc, '质检客服会话', 'desc 应取 data.meta.desc');
  assert.equal(it.downloaded, false);
  assert.ok(it.updatedAt, '应有 updatedAt');
});
check('未下载时 downloaded = false', () => {
  assert.equal(content.listMarketWorkflows('inst-0002').items[0].downloaded, false);
});

// ---------------------------------------------------------------------------
console.log('[5] downloadFromMarket · 幂等 / 下架拒下载 / 实例校验');
check('未注册实例 → 404', () => {
  const r = content.downloadFromMarket('inst-nope', 'wf-a');
  assert.equal(r.status, 404);
  assert.equal(r.ok, false);
});
// 造一个已注册实例（需补全 NOT NULL 的 status —— 走 db.saveInstance 正规入口）
db.saveInstance({
  id: 'inst-0002', name: '测试实例', status: 'running',
  app_port: 4102, console_port: 4192, server_port: 3102,
  created_at: new Date().toISOString(),
});
check('首次下载 → already=false', () => {
  const r = ok(content.downloadFromMarket('inst-0002', 'wf-a'), '下载');
  assert.equal(r.already, false);
});
check('重复下载 → already=true（幂等）', () => {
  const r = ok(content.downloadFromMarket('inst-0002', 'wf-a'), '重复下载');
  assert.equal(r.already, true);
});
check('下载后 downloaded = true', () => {
  assert.equal(content.listMarketWorkflows('inst-0002').items[0].downloaded, true);
});
check('下载不存在的 id → 404（实例校验通过后查内容）', () => {
  assert.equal(content.downloadFromMarket('inst-0002', 'wf-nope').status, 404);
});
check('已下架的工作流无法下载', () => {
  ok(content.setContentMarketVisible('workflow', 'wf-a', false), '先下架');
  const r = content.downloadFromMarket('inst-0002', 'wf-a');
  assert.equal(r.status, 400, `实际：${JSON.stringify(r)}`);
  assert.match(r.error || '', /下架/);
  ok(content.setContentMarketVisible('workflow', 'wf-a', true), '恢复上架');
});

// ---------------------------------------------------------------------------
console.log('[6] 动作取值 · download（不是 assign）');
check('日志动作是 download', () => {
  const log = content.listDispatchLogs().items.find((x) => x.contentId === 'wf-a');
  assert.ok(log, '应有下载记录');
  assert.equal(log.action, 'download');
});
check('下载记录可撤回（守卫已放宽）', () => {
  const log = content.listDispatchLogs().items.find((x) => x.contentId === 'wf-a');
  const r = ok(content.revokeDispatchLog(log.id), '撤回下载记录');
  assert.equal(r.removed, 1);
  // 撤回本身也写一条 `revoke` 流水
  assert.ok(content.listDispatchLogs().items.some((x) => x.action === 'revoke'));
});
check('撤回产生的记录不可再撤', () => {
  const rev = content.listDispatchLogs().items.find((x) => x.action === 'revoke');
  assert.equal(content.revokeDispatchLog(rev.id).status, 400);
});

// ---------------------------------------------------------------------------
console.log('[7] 下架不影响已下载实例');
check('下架后 contentOfInstance 仍含该工作流', () => {
  ok(content.setContentMarketVisible('workflow', 'wf-a', false), '下架');
  // 重新下载一次（前面那条已撤回），确保实例有 assignment
  ok(content.setContentMarketVisible('workflow', 'wf-a', true), '上架');
  ok(content.downloadFromMarket('inst-0002', 'wf-a'), '下载');
  ok(content.setContentMarketVisible('workflow', 'wf-a', false), '再次下架');
  const wfs = content.contentOfInstance('inst-0002').workflows || [];
  assert.ok(wfs.some((w) => w.id === 'wf-a'), '下架把已下载实例的内容一并摘掉了');
});

// ---------------------------------------------------------------------------
console.log('[8] 守卫 · 非 workflow 类型');
check('Skill 不支持市场操作 → 400', () => {
  const r = content.setContentMarketVisible('skill', 'sk-x', true);
  assert.equal(r.status, 400);
  assert.match(r.error || '', /工作流/);
});
check('批量市场操作同样拦非 workflow', () => {
  const r = content.batchSetContentMarketVisible('knowledge', ['kb-x'], true);
  assert.equal(r.status, 400);
});

// ---------------------------------------------------------------------------
console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
process.exit(failed ? 1 : 0);
