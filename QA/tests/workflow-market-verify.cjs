#!/usr/bin/env node
/**
 * 实例侧工作流市场回归（V2.2 · 2026-10-17）
 *
 * 实例侧这两个函数是**纯透传 + 归一化**（数据源在终端，不落库不缓存），
 * 所以断言面集中在：
 *   [1] 归一化：终端返回的字段被裁成 { id, name, desc, flow, updatedAt, downloaded }
 *   [2] 透传失败 → 502（不静默降级成空列表 ——「终端不可达」和「市场确实空」必须可区分）
 *   [3] 下载：空 id → 400，不发出站请求
 *   [4] 下载：下发失败 → 502；成功 → { ok, already, contentId }
 *   [5] 路由层守卫：GET 必须挂 405 守卫之前 / POST 在其之后（源码级断言，防回归）
 *
 * 用 mock 接管 `server/agent.cjs`（不发出站 HTTP），隔离数据目录避免碰真实库。
 *
 * 用法：node QA/tests/workflow-market-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离数据目录（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-wfm-'));
process.env.JAI_DATA_DIR = TMP;

const ROOT = path.join(__dirname, '..', '..');
const AGENT_PATH = require.resolve(path.join(ROOT, 'server', 'agent.cjs'));

// ---- mock 掉 agent.cjs（必须在 admin-api 之前）----
const calls = { market: 0, download: [] };
let marketResp = { ok: true, items: [] };
let downloadResp = { ok: true, already: false, downloadId: 'wf-a' };
require.cache[AGENT_PATH] = {
  id: AGENT_PATH, filename: AGENT_PATH, loaded: true, exports: {
    marketWorkflows: async () => { calls.market += 1; return marketResp; },
    downloadMarketWorkflow: async (id) => { calls.download.push(id); return downloadResp; },
  },
};

const admin = require(path.join(ROOT, 'server', 'admin-api.cjs'));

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

console.log(`\n实例侧工作流市场回归（数据目录：${TMP}）\n`);

// ---------------------------------------------------------------------------
(async () => {
  console.log('[1] 归一化 · 只透传白名单字段');
  marketResp = {
    ok: true,
    items: [
      {
        id: 'wf-a', name: '客服质检', desc: '质检客服会话', flow: 'full',
        updatedAt: '2026-10-17 10:00:00', downloaded: false,
        // 以下为终端内部字段 —— 不应泄漏到中台
        sourceInstanceId: 'inst-0001', marketVisible: true, contentHash: 'abc', _internal: 'x',
      },
    ],
  };
  let r = await admin.listWorkflowMarket();
  check('ok=true 且 total=1', () => { assert.equal(r.ok, true); assert.equal(r.total, 1); });
  check('字段被裁成 6 个白名单键', () => {
    assert.deepEqual(
      Object.keys(r.items[0]).sort(),
      ['desc', 'downloaded', 'flow', 'id', 'name', 'updatedAt'],
    );
  });
  check('内部字段未泄漏', () => {
    assert.equal(r.items[0].sourceInstanceId, undefined);
    assert.equal(r.items[0].marketVisible, undefined);
    assert.equal(r.items[0]._internal, undefined);
  });
  check('downloaded 归一为布尔', () => {
    marketResp = { ok: true, items: [{ id: 'x', name: 'n', downloaded: 1 }] };
    return admin.listWorkflowMarket().then((rr) => assert.equal(rr.items[0].downloaded, true));
  });

  // -------------------------------------------------------------------------
  console.log('[2] 透传失败 · 502（不静默降级成空列表）');
  marketResp = { ok: false, error: '终端不可达' };
  r = await admin.listWorkflowMarket();
  check('ok=false / status=502', () => { assert.equal(r.ok, false); assert.equal(r.status, 502); });
  check('错误文案透出', () => assert.match(r.error || '', /终端不可达/));
  check('未返回 items（不伪装成空市场）', () => assert.equal(r.items, undefined));

  // -------------------------------------------------------------------------
  console.log('[3] 下载 · 入参守卫');
  calls.download.length = 0;
  r = await admin.downloadFromMarket('');
  check('空 id → 400', () => assert.equal(r.status, 400));
  check('空 id 不发出站请求', () => assert.equal(calls.download.length, 0));
  r = await admin.downloadFromMarket('   ');
  check('纯空白 id → 400', () => assert.equal(r.status, 400));
  check('纯空白同样不发出站', () => assert.equal(calls.download.length, 0));

  // -------------------------------------------------------------------------
  console.log('[4] 下载 · 成功 / 失败');
  calls.download.length = 0;
  downloadResp = { ok: true, already: false, downloadId: 'wf-a' };
  r = await admin.downloadFromMarket('wf-a');
  check('成功 → ok + contentId', () => {
    assert.equal(r.ok, true);
    assert.equal(r.contentId, 'wf-a');
    assert.equal(r.already, false);
  });
  check('id 原样透传出站', () => assert.deepEqual(calls.download, ['wf-a']));
  downloadResp = { ok: true, already: true, downloadId: 'wf-a' };
  r = await admin.downloadFromMarket('wf-a');
  check('幂等下载 already=true', () => assert.equal(r.already, true));
  downloadResp = { ok: false, error: '该工作流已下架，无法下载' };
  r = await admin.downloadFromMarket('wf-a');
  check('终端拒绝 → 502 且文案透出', () => {
    assert.equal(r.ok, false);
    assert.equal(r.status, 502);
    assert.match(r.error || '', /已下架/);
  });

  // -------------------------------------------------------------------------
  console.log('[5] 路由层 · 405 守卫位置（源码级断言，防回归）');
  const idxSrc = fs.readFileSync(path.join(ROOT, 'server', 'index.cjs'), 'utf8');
  const guardAt = idxSrc.indexOf("if (req.method !== 'POST') return sendJson(res, { error: `不支持的请求方法");
  const getAt = idxSrc.indexOf("if (p === '/admin/workflow-market' && req.method === 'GET')");
  const postAt = idxSrc.indexOf("const mkDl = /^\\/admin\\/workflow-market\\/([^/]+)\\/download$/.exec(p);");
  check('405 守卫存在', () => assert.ok(guardAt > 0, '未找到全局 405 守卫'));
  check('GET 市场列表挂在 405 守卫之前', () => {
    assert.ok(getAt > 0, '未找到 GET 市场路由');
    assert.ok(getAt < guardAt, 'GET 路由必须在 405 守卫之前（项目硬规范）');
  });
  check('POST 市场下载挂在 405 守卫之后', () => {
    assert.ok(postAt > 0, '未找到 POST 下载路由');
    assert.ok(postAt > guardAt, 'POST 路由应在 405 守卫之后');
  });

  // -------------------------------------------------------------------------
  console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
  process.exit(failed ? 1 : 0);
})();
