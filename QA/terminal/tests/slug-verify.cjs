/**
 * 终端 · 对外地址码（slug）+ nginx 映射 · 回归脚本（2026-10-14）
 *
 * 覆盖设计说明 §4（slug 规则）/ §6（nginx map）/ §7（终端职责）：
 *   ① slug 模块：字符集 / 长度 / 保留字 / 自定义规则 / 随机不重复
 *   ② 存量补齐幂等：重启不改变已有 slug，只补缺失
 *   ③ 接口层：创建实例带自定义 slug、改 slug（合法 / 保留字 / 撞名 / 留空重随机）
 *   ④ nginx map 渲染：host→端口、未知 host default 0、deleted 排除、排序稳定
 *   ⑤ addressMap 接口结构（域名未配置时给出明确原因）
 *
 * 特点：本机可复跑；测试实例跑完即删，不改动已有实例的 slug。
 * 用法：node QA/terminal/tests/slug-verify.cjs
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

async function req(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  return { status: res.status, body: json };
}

(async () => {
  const slug = require(path.join(TERM_DIR, 'slug.cjs'));
  const nginxMap = require(path.join(TERM_DIR, 'nginx-map.cjs'));
  const termApi = require(path.join(TERM_DIR, 'term-api.cjs'));
  const db = require(path.join(TERM_DIR, 'db.cjs'));

  // 本机 QA 需 term-server 带 JAI_CAPTCHA_DEV=1 启动（captcha 接口下发 devText）
  const cap = await req('GET', '/auth/captcha');
  const lg = await req('POST', '/auth/login', {
    username: 'admin', password: ADMIN_PASS, captchaId: cap.body.id, captcha: cap.body.devText,
  });
  const tk = lg.body.token;
  ok(!!tk, `登录取到 token${tk ? '' : '（error: ' + (lg.body.error || '）')}`);
  if (!tk) process.exit(1);

  // ---------------------------------------------------------------- ① slug 模块
  console.log('\n【① slug 模块（设计说明 §4）】');
  ok(slug.ALPHABET.length === 31, `字符集 31 个（实测 ${slug.ALPHABET.length}）`);
  ok(!/[01ilo]/.test(slug.ALPHABET), '已排除 0/1/i/l/o');
  ok(Math.pow(31, 8) > 8.5e11, `31⁸ = ${Math.pow(31, 8).toLocaleString('en-US')} ≈ 8529 亿`);
  const s1 = slug.randomSlug();
  ok(s1.length === 8 && new RegExp(`^[${slug.ALPHABET}]{8}$`).test(s1), `随机 8 位：${s1}`);
  const set = new Set();
  for (let i = 0; i < 3000; i += 1) set.add(slug.randomSlug());
  ok(set.size === 3000, '3000 次生成零重复');
  ok(!slug.normalizeCustom('super').ok && !slug.normalizeCustom('api').ok, '保留字拦截（super / api）');
  ok(slug.normalizeCustom('ACME-Health').slug === 'acme-health', '自定义转小写并通过');
  ok(!slug.normalizeCustom('x-y').ok, '长度 3 < 4 → 拒绝');
  ok(!slug.normalizeCustom('ab_cd').ok, '下划线 → 拒绝');
  ok(!slug.normalizeCustom('-abc').ok && !slug.normalizeCustom('abc-').ok, '连字符首尾 → 拒绝');

  // ---------------------------------------------------------------- ② 存量补齐幂等
  console.log('\n【② 存量补齐幂等】');
  const before = new Map(db.listInstances().map((i) => [i.id, i.slug]));
  const r2 = termApi.ensureInstanceSlugs();
  ok(r2.ok && r2.filled === 0, `二次执行 filled=0（已有 slug 不被改写）：${r2.filled}`);
  const after = db.listInstances();
  ok(after.every((i) => before.get(i.id) === i.slug), '所有实例 slug 保持不变');

  // ---------------------------------------------------------------- ③ 接口层
  console.log('\n【③ 创建 / 修改地址码（接口）】');
  const pkg = (await req('GET', '/packages', null, tk)).body.packages.find((p) => p.isBuiltin)
    || (await req('GET', '/packages', null, tk)).body.packages[0];
  ok(!!pkg, `使用套餐：${pkg && pkg.name}`);

  const mk = async (extra) => req('POST', '/instances', {
    name: 'QA-slug 测试',
    adminUsername: 'admin',
    adminPassword: 'QaSlug123',
    packageId: pkg.id,
    ...extra,
  }, tk);

  // 自定义合法 slug（创建成功 = HTTP 201 Created）
  const custom = `qa${slug.randomSlug().slice(0, 5)}`;
  const c1 = await mk({ slug: custom });
  ok(c1.status === 201 && c1.body.instance.slug === custom, `创建时指定自定义 slug → ${c1.body.instance && c1.body.instance.slug}`);
  const testId = c1.body.instance.id;

  // 非法 / 撞名
  const bad1 = await mk({ slug: 'super' });
  ok(bad1.status === 400 && /保留字/.test(bad1.body.error), '创建用保留字 → 400：' + bad1.body.error);
  const bad2 = await mk({ slug: custom });
  ok(bad2.status === 400 && /已被实例/.test(bad2.body.error), '创建用已占用 slug → 400：' + bad2.body.error);
  const bad3 = await mk({ slug: 'a' });
  ok(bad3.status === 400 && /长度/.test(bad3.body.error), '创建用过短 slug → 400：' + bad3.body.error);

  // 自动生成（不传 slug）
  const c2 = await mk({});
  ok(c2.status === 201 && c2.body.instance.slug.length === 8, `不传 slug → 自动生成：${c2.body.instance && c2.body.instance.slug}`);
  const autoId = c2.body.instance.id;

  // 改 slug
  const newSlug = `qa${slug.randomSlug().slice(0, 5)}`;
  const u1 = await req('POST', `/instances/${testId}`, { slug: newSlug }, tk);
  ok(u1.status === 200 && u1.body.instance.slug === newSlug, `改 slug 生效：${u1.body.instance && u1.body.instance.slug}`);
  const u2 = await req('POST', `/instances/${testId}`, { slug: newSlug }, tk);
  ok(u2.status === 200, '改成同一个值不报错（幂等）');
  const u3 = await req('POST', `/instances/${testId}`, { slug: 'term' }, tk);
  ok(u3.status === 400 && /保留字/.test(u3.body.error), '改成保留字 → 400：' + u3.body.error);
  const u4 = await req('POST', `/instances/${testId}`, { slug: c2.body.instance.slug }, tk);
  ok(u4.status === 400 && /已被实例/.test(u4.body.error), '改成他人已占用 → 400：' + u4.body.error);
  const u5 = await req('POST', `/instances/${testId}`, { slug: '' }, tk);
  ok(u5.status === 200 && u5.body.instance.slug.length === 8 && u5.body.instance.slug !== newSlug,
    `清空 → 重新随机生成：${u5.body.instance && u5.body.instance.slug}`);

  // 专用接口（与 updateInstance 等价，保留给前端单独调用）
  const u6 = await req('POST', `/instances/${testId}/slug`, { slug: newSlug }, tk);
  ok(u6.status === 200 && u6.body.instance.slug === newSlug, '专用 slug 接口同样生效');

  // ---------------------------------------------------------------- ④ nginx map 渲染
  console.log('\n【④ nginx map 渲染（设计说明 §6）】');
  const rows = [
    { id: 'i1', slug: 'k7m3x9bq', status: 'running', app_port: 4101, console_port: 4201 },
    { id: 'i2', slug: 'a4h2n8vt', status: 'stopped', app_port: 4102, console_port: 4202 },
    { id: 'i3', slug: 'zzzz', status: 'deleted', app_port: 4103, console_port: 4203 },
  ];
  const m1 = nginxMap.renderMap(rows, 'example.com');
  ok(m1.ok && m1.hosts === 2, `已删除实例不计入（hosts=${m1.hosts}）`);
  ok(/default\s+0;/.test(m1.text), '未知 host → default 0');
  ok(!/zzzz\.example\.com/.test(m1.text), '已删除实例的 host 不出现在映射里');
  ok(m1.text.indexOf('a4h2n8vt') < m1.text.indexOf('k7m3x9bq'), '按 host 排序（diff 稳定）');
  ok(/map \$host \$inst_app_port/.test(m1.text) && /map \$host \$inst_console_port/.test(m1.text), '两张 map（app + console）');
  const m2 = nginxMap.renderMap(rows, '');
  ok(!m2.ok && /JAI_PUBLIC_DOMAIN/.test(m2.error), '域名未配置 → 明确报错');

  console.log('\n【⑤ addressMap 接口】');
  const am = await req('GET', '/nginx-map', null, tk);
  ok(am.status === 200 && am.body.ok === true, '接口可用');
  ok(am.body.domain === null, '本机未配置域名 → domain=null');
  ok(!!am.body.renderError, '渲染原因可见：' + am.body.renderError);
  ok(am.body.linuxSupported === false, `平台 ${am.body.platform} → 不写线上配置`);

  // ---------------------------------------------------------------- 清理
  console.log('\n【清理】');
  await req('DELETE', `/instances/${testId}`, null, tk);
  await req('DELETE', `/instances/${autoId}`, null, tk);
  const rest = (await req('GET', '/instances', null, tk)).body.instances || [];
  ok(rest.length === 2, `测试实例已清理（剩 ${rest.length} 套原有实例）`);
  ok(rest.every((i) => before.has(i.id) && before.get(i.id) === i.slug), '原有实例 slug 未被改动');

  console.log('');
  console.log(fail ? `❌ 失败 ${fail} 项` : '✅ slug + nginx 映射 全部通过');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(1);
});
