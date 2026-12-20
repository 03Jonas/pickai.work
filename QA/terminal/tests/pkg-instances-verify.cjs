/**
 * 终端 · 套餐「占用实例」侧拉 + 停用守卫 · 回归脚本（2026-10-14）
 *
 * 覆盖两条需求：
 *   ① 「占用实例」列的数字可点击 → 侧拉列出对应实例（接口 GET /api/term/packages/:id/instances）
 *   ② **有实例占用的套餐不允许停用**（后端 409 强拦，前端按钮同步置灰）
 *
 * 特点：纯终端侧（不重启实例、不写实例数据），秒级可复跑；跑完清理自建套餐。
 * 用法：node QA/terminal/tests/pkg-instances-verify.cjs
 */

const BASE = 'http://localhost:3200/api/term';

// 终端管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');

let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail += 1; };

async function req(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json };
}

(async () => {
  console.log('【登录】');
  const lg = await req('POST', '/auth/login', { username: 'admin', password: ADMIN_PASS });
  const tk = lg.body.token;
  ok(!!tk, '登录取到 token');
  if (!tk) process.exit(1);

  // ---------------------------------------------------------------- ① 占用实例清单
  console.log('\n【① 占用实例清单（侧拉数据源）】');
  const list = await req('GET', '/packages', null, tk);
  const pkgs = list.body.packages || [];
  ok(pkgs.length > 0, `套餐列表 ${pkgs.length} 个`);

  const used = pkgs.filter((p) => p.instanceCount > 0);
  ok(used.length > 0, `存在有占用的套餐 ${used.length} 个：${used.map((p) => p.name).join('、')}`);

  const target = used[0];
  const r1 = await req('GET', `/packages/${target.id}/instances`, null, tk);
  ok(r1.status === 200 && r1.body.ok === true, `接口可用 → ${r1.status}`);
  ok(r1.body.packageId === target.id && r1.body.packageName === target.name,
    `带套餐标识：${r1.body.packageName}`);
  const insts = r1.body.instances || [];
  ok(insts.length === target.instanceCount,
    `条数与列表「占用实例」一致：${insts.length} = ${target.instanceCount}`);
  ok(insts.every((i) => i.id && i.name && i.status),
    `每行含 名称/状态：${insts.map((i) => `${i.name}[${i.status}]`).join('、')}`);
  ok(insts.every((i) => i.appPort && i.consolePort && i.serverPort),
    `每行含 三端口：${insts.map((i) => `${i.appPort}/${i.consolePort}/${i.serverPort}`).join('、')}`);
  ok(insts.every((i) => i.status !== 'deleted'), '不含已删除实例');

  // 不存在 / 已删除套餐占用 → 空数组而非报错
  const empty = pkgs.find((p) => p.instanceCount === 0);
  if (empty) {
    const r2 = await req('GET', `/packages/${empty.id}/instances`, null, tk);
    ok(r2.status === 200 && (r2.body.instances || []).length === 0,
      `无占用的套餐返回空清单（${empty.name}）`);
  }
  const r404 = await req('GET', '/packages/pkg-nope/instances', null, tk);
  ok(r404.status === 404 && /套餐不存在/.test(r404.body.error || ''),
    `不存在的套餐 → 404：${r404.body.error}`);

  // ---------------------------------------------------------------- ② 停用守卫
  console.log('\n【② 停用守卫：有占用不允许停用】');
  const blocked = await req('POST', `/packages/${target.id}/status`, { status: 'disabled' }, tk);
  ok(blocked.status === 409, `有占用的套餐停用 → 409（实际 ${blocked.status}）`);
  ok(/已被 \d+ 套实例占用/.test(blocked.body.error || ''), `错误文案明确：${blocked.body.error}`);
  const after = await req('GET', `/packages/${target.id}`, null, tk);
  ok(after.body.package.status === 'active', '状态未被改动（仍为正常）');

  // 无占用套餐：可正常停用 / 启用
  console.log('\n【②b 无占用套餐可正常启停】');
  const tmp = await req('POST', '/packages', {
    name: 'QA-启停校验',
    description: '自动化回归用，跑完删除',
    menus: [{ key: 'stats', features: [] }],
    maxUsers: 0, maxInvites: 0, maxWorkflows: 100, maxConsoleAccounts: 0,
  }, tk);
  const tmpId = tmp.body.package && tmp.body.package.id;
  ok(tmp.status === 200 && !!tmpId, `临时套餐已创建：${tmpId}`);

  // 新套餐必然无占用 → 侧拉接口应返回空清单（而非报错）
  const tmpInst = await req('GET', `/packages/${tmpId}/instances`, null, tk);
  ok(tmpInst.status === 200 && Array.isArray(tmpInst.body.instances) && tmpInst.body.instances.length === 0,
    '无占用套餐 → 侧拉返回空清单（count=0）');

  const off = await req('POST', `/packages/${tmpId}/status`, { status: 'disabled' }, tk);
  ok(off.status === 200 && off.body.package.status === 'disabled', '无占用 → 停用成功');
  const sel = await req('GET', '/packages/selectable', null, tk);
  ok(!(sel.body.packages || []).some((p) => p.id === tmpId), '停用后不出现在「可选套餐」列表');
  const on = await req('POST', `/packages/${tmpId}/status`, { status: 'active' }, tk);
  ok(on.status === 200 && on.body.package.status === 'active', '可重新启用');

  // 内置套餐同样受守卫约束（曾用它验证过占用）
  const builtin = pkgs.find((p) => p.isBuiltin);
  if (builtin && builtin.instanceCount > 0) {
    const b = await req('POST', `/packages/${builtin.id}/status`, { status: 'disabled' }, tk);
    ok(b.status === 409, `内置套餐（有占用）同样拒绝停用 → ${b.status}`);
  }

  // ---------------------------------------------------------------- 清理
  console.log('\n【清理】');
  const del = await req('DELETE', `/packages/${tmpId}`, null, tk);
  ok(del.status === 200, '临时套餐已删除');
  const finalList = await req('GET', '/packages', null, tk);
  ok((finalList.body.packages || []).length === pkgs.length,
    `套餐数复原为 ${(finalList.body.packages || []).length}`);
  ok((finalList.body.packages || []).every((p) => p.status === 'active'), '所有套餐均为正常状态（无残留停用）');

  console.log('');
  console.log(fail ? `❌ 失败 ${fail} 项` : '✅ 占用实例侧拉 + 停用守卫 全部通过');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(1);
});
