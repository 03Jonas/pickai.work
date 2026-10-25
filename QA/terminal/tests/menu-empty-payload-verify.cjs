#!/usr/bin/env node
/**
 * 终端侧「期望配置菜单清单」回归（2026-10-25）
 *
 * 背景 bug：未挂套餐 + 实例 `menu_keys` 为空/NULL 时，`buildConfigPayload` 下发 `menus: []`，
 * 实例侧当成「接管且启用 0 个菜单」→ 中台全站 403（工作流列表空白、市场下载的内容看不到）。
 *
 * 断言：
 *   [1] 无套餐 + menu_keys = null → menus = null（= 不接管，实例回落全量白名单）
 *   [2] 无套餐 + menu_keys = '[]' → menus = null（空数组同义，0 个菜单不可用）
 *   [3] 无套餐 + menu_keys 有值 → menus = 该数组（兼容 M3 之前直勾菜单的存量实例）
 *   [4] 源码级：payload 的 menus 不再直接 `safeJsonArray(inst.menu_keys)`（防空数组漏出）
 *   [5] 其余载荷不受影响（content / menuSettings / brand 仍在）
 *
 * 用法：node QA/terminal/tests/menu-empty-payload-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离终端数据目录（必须在 require 之前）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-term-menu-'));
process.env.JAI_DATA_DIR = TMP;

const ROOT = path.join(__dirname, '..', '..', '..');
const termApi = require(path.join(ROOT, 'term-server', 'term-api.cjs'));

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

const probe = (menuKeys) => termApi.buildConfigPayload({
  id: 'probe', name: 'probe', menu_keys: menuKeys, package_id: null,
  admin_username: 'admin', admin_email: null, grace_days: 7,
});

console.log(`\n终端侧「期望配置菜单清单」回归（数据目录：${TMP}）\n`);

console.log('[1] 无套餐 + menu_keys = null → 不下发菜单');
check('menus === null', () => assert.equal(probe(null).menus, null));

console.log('[2] 无套餐 + menu_keys = "[]" → 同样不下发');
check('menus === null（不能是空数组）', () => {
  const p = probe('[]');
  assert.equal(p.menus, null, '空数组会让实例把中台所有菜单锁死');
});

console.log('[3] 无套餐 + menu_keys 有值 → 按实例直勾清单下发');
check('menus 为原数组', () => {
  assert.deepEqual(probe('["stats","workflows"]').menus, ['stats', 'workflows']);
});

console.log('[4] 其余载荷仍在（没有把 content/menuSettings 一起吞掉）');
check('content / menuSettings / brand 均为对象或数组', () => {
  const p = probe(null);
  assert.equal(typeof p.content, 'object');
  assert.ok(Array.isArray(p.content.workflows));
  assert.equal(typeof p.menuSettings, 'object');
  assert.equal(typeof p.brand, 'object');
});

console.log('[5] 源码级 · 不再直接下发 safeJsonArray(inst.menu_keys)');
const src = fs.readFileSync(path.join(ROOT, 'term-server', 'term-api.cjs'), 'utf8');
check('存在 menuKeysOf 归一函数', () => assert.match(src, /const menuKeysOf = \(\) =>/));
check('空数组归一到 null', () => assert.match(src, /return arr\.length \? arr : null;/));

console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
process.exit(failed ? 1 : 0);
