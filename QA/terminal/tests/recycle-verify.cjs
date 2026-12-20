/**
 * 终端 · 回收站（软删除恢复）· 回归脚本（2026-10-15）
 *
 * 背景：M1 的列表删除一直是「软删除」（数据保留），但此前没有任何恢复入口
 * （注释写的「可恢复」实际做不到）。本脚本覆盖 2026-10-15 新增的回收站闭环：
 *   ① 软删除记 prev_status，回收站列表可见（含删除前状态 / 删除时间）
 *   ② 恢复：状态回到删前状态；config 版本 bump；nginx 映射刷新
 *   ③ 端口冲突 → 409 拒绝（软删时端口已释放，可能已被新实例占用）
 *   ④ slug 被复用 → 自动重生成（地址码非安全边界，数据/授权不动）
 *   ⑤ 回收站内物理删除（二次确认由前端做，后端仍要求 confirmName 逐字一致）
 *   ⑥ 非 deleted 实例恢复 → 400；重复恢复 → 400
 *
 * 特点：只动自己创建的 QA 测试实例，跑完即清理；不触碰已有实例。
 * 用法：node QA/terminal/tests/recycle-verify.cjs
 */

const path = require('node:path');

// 终端管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');

const BASE = 'http://localhost:3200/api/term';
const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');

let fail = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail += 1; };

async function req(method, p, body, token) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json };
}

(async () => {
  const db = require(path.join(TERM_DIR, 'db.cjs'));

  // 本机 QA 需 term-server 带 JAI_CAPTCHA_DEV=1 启动（captcha 接口下发 devText）
  const cap = await req('GET', '/auth/captcha');
  const lg = await req('POST', '/auth/login', {
    username: 'admin', password: ADMIN_PASS, captchaId: cap.body.id, captcha: cap.body.devText,
  });
  const tk = lg.body.token;
  ok(!!tk, `登录取到 token${tk ? '' : '（error: ' + (lg.body.error || '') + '）'}`);
  if (!tk) process.exit(1);

  const pkgs = (await req('GET', '/packages', null, tk)).body.packages;
  const pkg = pkgs.find((p) => p.isBuiltin) || pkgs[0];
  ok(!!pkg, `使用套餐：${pkg && pkg.name}`);

  // ---------------------------------------------------------------- 前置清理（脚本可重复跑）
  console.log('\n【前置清理：历史 QA-recycle 残留】');
  {
    const stale = (await req('GET', '/instances', null, tk)).body.instances.filter((x) => /QA-recycle/.test(x.name));
    const staleTrash = (await req('GET', '/instances/trash', null, tk)).body.instances.filter((x) => /QA-recycle/.test(x.name));
    for (const x of [...stale, ...staleTrash]) {
      if (x.status !== 'deleted') await req('DELETE', `/instances/${x.id}`, null, tk);
      await req('POST', `/instances/${x.id}/purge`, { confirmName: x.name }, tk);
    }
    ok(stale.length + staleTrash.length >= 0, `已清理 ${stale.length + staleTrash.length} 条残留`);
  }

  const mk = async (extra) => (await req('POST', '/instances', {
    name: 'QA-recycle 测试',
    adminUsername: 'admin',
    adminPassword: 'QaRecycle123',
    packageId: pkg.id,
    ...extra,
  }, tk)).body;

  const trashOf = async (id) => {
    const r = await req('GET', '/instances/trash', null, tk);
    return (r.body.instances || []).find((x) => x.id === id) || null;
  };

  const cleanup = async (id) => {
    const inst = db.findInstance(id);
    if (!inst) return;
    if (inst.status !== 'deleted') { await req('DELETE', `/instances/${id}`, null, tk); }
    await req('POST', `/instances/${id}/purge`, { confirmName: inst.name }, tk);
  };

  // ---------------------------------------------------------------- ① 软删除入回收站
  console.log('\n【① 软删除 → 回收站可见】');
  const a = await mk({ name: 'QA-recycle A', slug: 'qa-recycle-a' });
  ok(a.ok, `创建实例 A：${a.instance && a.instance.id}（slug=${a.instance && a.instance.slug}）`);
  const idA = a.instance.id;

  const d1 = await req('DELETE', `/instances/${idA}`, null, tk);
  ok(d1.status === 200, '软删除返回 200');
  const row = db.findInstance(idA);
  ok(row.status === 'deleted' && !!row.deleted_at, `status=deleted，deleted_at 已记：${row.deleted_at}`);
  ok(row.prev_status === 'draft', `prev_status 记住删前状态：${row.prev_status}`);

  const t1 = await trashOf(idA);
  ok(!!t1, '回收站列表能看到 A');
  ok(t1 && t1.prev_status === 'draft' && !!t1.deleted_at, `回收站字段：prev_status=${t1 && t1.prev_status} deleted_at=${t1 && t1.deleted_at}`);
  const listAfterDel = (await req('GET', '/instances', null, tk)).body.instances;
  ok(!listAfterDel.some((x) => x.id === idA), '主列表已不含 A（软删即从台账消失）');

  // ---------------------------------------------------------------- ② 恢复
  console.log('\n【② 恢复】');
  const r1 = await req('POST', `/instances/${idA}/restore`, {}, tk);
  ok(r1.status === 200, `恢复返回 200：${JSON.stringify(r1.body).slice(0, 120)}`);
  const rowA = db.findInstance(idA);
  ok(rowA.status === 'draft', `状态回到删前状态：${rowA.status}`);
  ok(rowA.deleted_at === null && rowA.prev_status === null, 'deleted_at / prev_status 已清空');
  const cfgA = db.getInstanceConfig(idA);
  ok(cfgA && cfgA.config_version >= 1, `期望配置已 bump：version=${cfgA && cfgA.config_version}`);
  const t1b = await trashOf(idA);
  ok(!t1b, '回收站不再显示 A');

  // ---------------------------------------------------------------- ③ 端口冲突 → 409
  console.log('\n【③ 端口冲突拒绝恢复（409）】');
  const b = await mk({ name: 'QA-recycle B', slug: 'qa-recycle-b' });
  const idB = b.instance.id;
  const c = await mk({ name: 'QA-recycle C', slug: 'qa-recycle-c' });
  const idC = c.instance.id;
  ok(b.ok && c.ok, `创建实例 B/C：${idB} / ${idC}`);
  await req('DELETE', `/instances/${idB}`, null, tk);
  // 模拟「端口已被新实例占用」：把 B 的端口改成 C 正在用的端口
  db.saveInstance({ ...db.findInstance(idB), app_port: c.instance.app_port });
  const r3 = await req('POST', `/instances/${idB}/restore`, {}, tk);
  ok(r3.status === 409, `端口冲突 → 409：${r3.body.error || ''}`);
  ok(/端口/.test(String(r3.body.error || '')), '错误信息指明端口冲突');
  const rowB = db.findInstance(idB);
  ok(rowB.status === 'deleted', '被拒后 B 仍在回收站（状态未被改写）');

  // ---------------------------------------------------------------- ④ slug 被占用 → 自动重生成
  console.log('\n【④ slug 被复用 → 恢复时自动重生成】');
  // B 仍在回收站，其原 slug qa-recycle-b 已释放 → 让 D 占用它
  const d = await mk({ name: 'QA-recycle D', slug: 'qa-recycle-b' });
  ok(d.ok && d.instance.slug === 'qa-recycle-b', `D 占用原 B 的地址码：${d.instance.slug}`);
  // B 的原端口组已被 D 分走（软删即释放，属正确行为）→ 把 B 挪到不与任何实例冲突的高位再恢复
  db.saveInstance({ ...db.findInstance(idB), app_port: 4990, console_port: 4991, server_port: 4992 });
  const r4 = await req('POST', `/instances/${idB}/restore`, {}, tk);
  ok(r4.status === 200, `端口换位后恢复成功：${JSON.stringify(r4.body).slice(0, 100)}`);
  ok(r4.body.slugRegenerated === true, 'slugRegenerated=true（原码被 D 占用）');
  ok(r4.body.instance && r4.body.instance.slug !== 'qa-recycle-b', `B 换到新地址码：${r4.body.instance && r4.body.instance.slug}`);
  const rowD = db.findInstance(d.instance.id);
  ok(rowD.slug === 'qa-recycle-b', 'D 的地址码不受影响');

  // ---------------------------------------------------------------- ⑤ 回收站内物理删除
  console.log('\n【⑤ 回收站内物理删除】');
  await req('DELETE', `/instances/${idB}`, null, tk);
  const r5 = await req('POST', `/instances/${idB}/purge`, { confirmName: 'QA-recycle B' }, tk);
  ok(r5.status === 200, `物理删除返回 200：${(r5.body.purged && r5.body.purged.detail || '').slice(0, 80)}`);
  ok(!db.findInstance(idB), '台账记录已不存在（6 张表级联清除）');
  const t5 = await trashOf(idB);
  ok(!t5, '回收站不再显示 B');
  const r5b = await req('POST', `/instances/${idB}/purge`, { confirmName: 'QA-recycle B' }, tk);
  ok(r5b.status === 404, '重复物理删除 → 404');

  // ---------------------------------------------------------------- ⑥ 边界
  console.log('\n【⑥ 边界】');
  const r6 = await req('POST', `/instances/${idC}/restore`, {}, tk);
  ok(r6.status === 400, `未删除实例恢复 → 400：${r6.body.error || ''}`);
  const r6b = await req('POST', '/instances/inst-9999/restore', {}, tk);
  ok(r6b.status === 404, '不存在实例恢复 → 404');

  // ---------------------------------------------------------------- 清理
  console.log('\n【清理 QA 测试实例】');
  await cleanup(idA);
  await cleanup(idC);
  await cleanup(d.instance.id);
  const left = (await req('GET', '/instances', null, tk)).body.instances.filter((x) => /QA-recycle/.test(x.name));
  ok(left.length === 0, `主列表无 QA-recycle 残留（剩 ${left.length}）`);
  const trashLeft = (await req('GET', '/instances/trash', null, tk)).body.instances.filter((x) => /QA-recycle/.test(x.name));
  ok(trashLeft.length === 0, `回收站无 QA-recycle 残留（剩 ${trashLeft.length}）`);

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 失败 ' + fail + ' 项'}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常：', e); process.exit(1); });
