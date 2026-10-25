#!/usr/bin/env node
/**
 * 实例侧「空菜单清单」防线回归（2026-10-25）
 *
 * 背景 bug：终端对「未挂套餐 + 实例未配 menu_keys」的实例下发 `menus: []`，
 * 实例侧原样写入 `terminal:menu_keys` → `effectiveConsoleMenus()` = 白名单 ∩ ∅ = ∅
 * → 中台**所有** `requireMenu` 全部 403（「该功能未在终端平台启用（workflows）」、
 *   工作流列表空白 → 连带「市场下载的工作流在工作流里看不到」）。
 *
 * 断言：
 *   [1] 无接管标记时 effectiveMenuKeys() = null（中台回落全量）
 *   [2] menus: [] → 视为「未接管」：不写 kv、configSource 为 null、effectiveMenuKeys() = null
 *   [3] menus: null（终端显式不管菜单）→ 同上
 *   [4] menus: [非空] → 正常接管（回归：正常收窄能力未受影响）
 *   [5] 接管后再收到 [] → 清标记回落全量（不把中台锁死）
 *   [6] 源码级：applyConfig 对空数组有显式分支（防有人把兜底改掉）
 *
 * 用法：node QA/tests/menu-empty-guard-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离数据目录（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-menu-guard-'));
process.env.JAI_DATA_DIR = TMP;
process.env.JAI_AGENT_DISABLE = '1'; // 不发起任何出站心跳

const ROOT = path.join(__dirname, '..', '..');
const agent = require(path.join(ROOT, 'server', 'agent.cjs'));
const { applyConfig } = agent.__internals;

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

console.log(`\n实例侧「空菜单清单」防线回归（数据目录：${TMP}）\n`);

console.log('[1] 初始态 · 未接管');
check('effectiveMenuKeys() = null（中台按全量展示）', () => {
  assert.equal(agent.effectiveMenuKeys(), null);
});
check('configSource() = null', () => assert.equal(agent.configSource(), null));

console.log('[2] menus: [] → 视为未接管（核心修复）');
applyConfig({ menus: [] }, 1);
check('effectiveMenuKeys() 仍为 null（不是空数组）', () => {
  assert.equal(agent.effectiveMenuKeys(), null, '空清单被当成「启用 0 个菜单」→ 中台会全 403');
});
check('configSource() = null（不标记「由终端管理」）', () => assert.equal(agent.configSource(), null));

console.log('[3] menus: null → 显式「终端不管菜单」');
applyConfig({ menus: null }, 2);
check('effectiveMenuKeys() = null', () => assert.equal(agent.effectiveMenuKeys(), null));

console.log('[4] menus: [非空] → 正常接管（收窄能力未受影响）');
applyConfig({ menus: ['stats', 'workflows'] }, 3);
check('effectiveMenuKeys() = 下发清单', () => {
  assert.deepEqual(agent.effectiveMenuKeys(), ['stats', 'workflows']);
});
check('configSource() = terminal', () => assert.equal(agent.configSource(), 'terminal'));

console.log('[5] 接管后再收到 [] → 清标记回落全量');
applyConfig({ menus: [] }, 4);
check('effectiveMenuKeys() 回到 null', () => assert.equal(agent.effectiveMenuKeys(), null));
check('configSource() 被清除', () => assert.equal(agent.configSource(), null));

console.log('[6] 源码级 · 空数组显式分支存在（防回退）');
const src = fs.readFileSync(path.join(ROOT, 'server', 'agent.cjs'), 'utf8');
check('applyConfig 里对空清单有「按未接管处理」分支', () => {
  assert.match(src, /空菜单清单 → 按「未接管」处理/);
});
check('显式 null 也清标记', () => {
  assert.match(src, /payload\.menus === null[\s\S]{0,240}kvDel\(K_MENU_KEYS\)/);
});

console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
process.exit(failed ? 1 : 0);
