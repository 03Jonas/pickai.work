/**
 * pickai.work V2.0 · 「默认配置固化」回归脚本 —— 可复跑
 *
 * 场景（用户 2026-10-14 要求）：把终端「品牌信息」页**当前保存的信息**作为默认配置。
 * 实现：`term-api.freezeBrandDefault()` —— 把**当前生效的整套品牌**（23 字段）全量写入 kv 快照
 *      （`brand:default_snapshot`），使「新建实例的初始品牌」与「各区块恢复默认」都以这套为准。
 *
 * 覆盖：
 *   · 固化动作 + meta 标记（frozen / frozenAt / frozenCount）
 *   · ★ 关键断言：**清掉本地存档后仍回落到固化值**（而不是代码里的出厂默认）→ 证明快照真的生效
 *   · 对照：清除固化 → 回落出厂默认；再固化回来
 *   · 新建实例的期望配置确实取自固化值
 *
 * 运行：node QA/terminal/tests/brand-default-verify.cjs
 * ⚠️ 脚本结束时**保持「已固化」状态**（这正是用户要的结果），并复原被临时改动的存档项。
 */
const path = require('node:path');

// 终端管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const BASE = process.env.JAI_TERM_URL || 'http://127.0.0.1:3200';
const API = BASE + '/api/term';

const db = require(path.join(TERM_DIR, 'db.cjs'));
const termApi = require(path.join(TERM_DIR, 'term-api.cjs'));

let pass = 0; const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}

async function main() {
  const lg = await (await fetch(API + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASS }),
  })).json();
  if (!lg.token) { console.error('终端登录失败：' + JSON.stringify(lg)); process.exit(1); }
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + lg.token };
  const get = async (p) => (await fetch(API + p, { headers: H })).json();
  const post = async (p, b) => (await fetch(API + p, { method: 'POST', headers: H, body: JSON.stringify(b || {}) })).json();

  const PROBE = 'console_page_title';           // 有存档值、且出厂默认与之不同 → 适合当探针
  const savedBefore = db.getBrandDefault();
  const probeSaved = savedBefore[PROBE];

  // ---------- ① 初始状态 ----------
  console.log('\n【初始状态】');
  const b0 = await get('/brand');
  ok(b0.ok === true && b0.meta && typeof b0.meta.frozen === 'boolean',
    'GET /brand 返回 meta（frozen=' + (b0.meta && b0.meta.frozen) + '）');
  ok(Object.keys(b0.brand || {}).length === 23, '品牌全量 23 字段（16 实例 + 7 终端）');

  // ---------- ② 固化 ----------
  console.log('\n【设为默认（固化当前值）】');
  const fz = await post('/brand/freeze-default');
  ok(fz.ok === true && fz.frozen === true, '固化成功');
  ok(fz.count === 23, '全量固化 ' + fz.count + ' 项');
  ok(!!fz.savedAt, '记录固化时间：' + fz.savedAt);
  const b1 = await get('/brand');
  ok(b1.meta.frozen === true && b1.meta.frozenCount === 23, 'meta 标记为已固化（' + b1.meta.frozenAt + '）');

  // ---------- ③ ★ 关键断言：清掉存档 → 仍回落固化值 ----------
  console.log('\n【★ 固化值真的接管了「默认」】');
  console.log('  探针字段：' + PROBE + '（存档值 "' + probeSaved + '"；出厂默认 "' + termApi.BRAND_DEFAULTS[PROBE] + '"）');
  try {
    db.setBrandDefault(PROBE, '');                 // 清空存档（= 删除该 key）
    const afterClear = termApi.getBrand();
    ok(afterClear[PROBE] === probeSaved,
      '清空存档后回落到**固化值**「' + afterClear[PROBE] + '」（而非出厂默认「' + termApi.BRAND_DEFAULTS[PROBE] + '」）');
    ok(afterClear[PROBE] !== termApi.BRAND_DEFAULTS[PROBE] || probeSaved === termApi.BRAND_DEFAULTS[PROBE],
      '固化值 ≠ 出厂默认 → 快照确实生效');
  } finally {
    db.setBrandDefault(PROBE, probeSaved);          // 复原
  }
  const restored = termApi.getBrand();
  ok(restored[PROBE] === probeSaved, '探针字段存档已复原（' + restored[PROBE] + '）');

  // ---------- ④ 对照：清除固化 → 回落出厂默认 ----------
  console.log('\n【对照：清除固化 → 出厂默认】');
  await post('/brand/clear-default');
  const b2 = await get('/brand');
  ok(b2.meta.frozen === false, 'meta 标记为未固化');
  try {
    db.setBrandDefault(PROBE, '');
    const noSnap = termApi.getBrand();
    ok(noSnap[PROBE] === termApi.BRAND_DEFAULTS[PROBE],
      '未固化时清空存档 → 回落到**出厂默认**「' + noSnap[PROBE] + '」');
  } finally {
    db.setBrandDefault(PROBE, probeSaved);
  }

  // ---------- ⑤ 新建实例的期望配置取自固化值 ----------
  console.log('\n【新建实例的初始品牌】');
  const fz2 = await post('/brand/freeze-default');   // 重新固化（脚本结束时保持已固化）
  ok(fz2.ok === true, '已重新固化（脚本结束保持「已固化」状态）');
  const payload = termApi.buildConfigPayload({ id: 'probe', menu_keys: '[]', grace_days: 7, admin_username: 'admin', admin_email: null });
  const eff = termApi.getBrand();
  const same = Object.keys(payload.brand).every((k) => payload.brand[k] === eff[k]);
  ok(same, '新建实例的期望配置 brand 组与生效品牌逐字段一致（' + Object.keys(payload.brand).length + ' 项）');
  ok(!Object.keys(payload.brand).some((k) => k.startsWith('terminal_')),
    '终端自用字段仍不下发实例（隔离保持）');

  console.log('\n' + (fails.length ? '\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项' : '\u2705 全部通过（' + pass + ' 项）'));
  if (fails.length) for (const f of fails) console.log('   - ' + f);
  try { db.db.close(); } catch { /* 忽略 */ }
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
