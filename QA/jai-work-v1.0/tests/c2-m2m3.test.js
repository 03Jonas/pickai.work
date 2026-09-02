/**
 * JAI-work · C2 PRD 引擎 · M2+M3 验证脚本（QA）
 * 运行：node QA/c2-m2m3.test.js（无第三方依赖，Node 原生 assert）
 * 覆盖：M2 页面裁剪（勾选/依赖/回退）、数据模型裁剪（表生成条件/F10 字段映射/加密标记）、
 *       部署形态、风格裁剪、M3 复杂度（L1-L3）、安全等级（basic/encrypt/encrypt_audit）、auth 组装、
 *       以及"M2/M3 输出可拼成通过 M6 校验的完整 PRD"（集成闭环）
 * 用例数据：瑜伽馆预约（演练记录 #1）+ 小区闲置交换（演练记录 #2）+ 构造的 site/tool 边界样例
 */

const assert = require('assert');
const path = require('path');
const { m1, m2, m3, m6, prepareAnswerJson } = require(path.join(__dirname, '../../..', 'jai-work-v1.0', 'engines', 'c2-prd', 'src', 'index.js'));
const { yogaAnswer, swapAnswer, siteAnswer, toolNoLogin } = require(path.join(__dirname, 'fixtures', 'c2-answers.js'));

// ============ 测试框架 ============

let passed = 0;
let failed = 0;
const cases = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    cases.push({ name, ok: true });
  } catch (e) {
    failed++;
    cases.push({ name, ok: false, err: e.message });
  }
}

const pageIds = (n) => m2.crop(n).pages.map((p) => p.id);
const tableIds = (n) => m2.crop(n).dataModel.map((t) => t.table);

// ============ M2 页面裁剪 ============

test('M2.1 瑜伽馆：F3 勾选 → 只保留 P01/P02/P04/P05（course 映射 P05，未勾 P03 不生成）', () => {
  const n = m1.normalize(yogaAnswer);
  const pages = m2.crop(n).pages;
  assert.deepStrictEqual(pageIds(n), ['P01', 'P02', 'P04', 'P05']);
  const p05 = pages.find((p) => p.id === 'P05');
  assert.strictEqual(p05.name, '课程介绍');
  assert.strictEqual(p05.route, '/courses');
});

test('M2.2 闲置交换：5 个页面全保留（main/record/my/admin/detail）', () => {
  const n = m1.normalize(swapAnswer);
  assert.deepStrictEqual(pageIds(n), ['P01', 'P02', 'P03', 'P04', 'P05']);
});

test('M2.3 纯官网（site）：P10-P13 四页', () => {
  const n = m1.normalize(siteAnswer);
  assert.deepStrictEqual(pageIds(n), ['P10', 'P11', 'P12', 'P13']);
});

test('M2.4 依赖裁剪：F11=no + F12=user → P03/P04 剔除，仅剩 P01', () => {
  const n = m1.normalize(toolNoLogin);
  assert.deepStrictEqual(pageIds(n), ['P01']);
});

test('M2.5 页面回退：F3 只勾 my 但 F11=no → 回退默认清单 P01/P02', () => {
  const bad = JSON.parse(JSON.stringify(toolNoLogin));
  bad.func.F3 = { labels: ['my'], raw: '只勾我的页面' };
  const n = m1.normalize(bad);
  assert.deepStrictEqual(pageIds(n), ['P01', 'P02'], '回退默认清单且依赖检查仍生效');
});

test('M2.6 P04 管理页 blocks 动态组装：瑜伽馆（stats+self_update）含统计与内容编辑', () => {
  const n = m1.normalize(yogaAnswer);
  const p04 = m2.crop(n).pages.find((p) => p.id === 'P04');
  assert.deepStrictEqual(p04.blocks, ['全部记录', '统计', '内容编辑']);
});

// ============ M2 数据模型裁剪 ============

test('M2.7 瑜伽馆：sys_config/page_content/user/biz_record/stat_config/admin_account/audit_log 七表', () => {
  const n = m1.normalize(yogaAnswer);
  assert.deepStrictEqual(tableIds(n), ['sys_config', 'page_content', 'user', 'biz_record', 'stat_config', 'admin_account', 'audit_log']);
});

test('M2.8 瑜伽馆：biz_record 字段按 F10=reserve 映射（service/slot/date/contact_name/phone/status）', () => {
  const n = m1.normalize(yogaAnswer);
  const biz = m2.crop(n).dataModel.find((t) => t.table === 'biz_record');
  assert.deepStrictEqual(biz.fields.map((f) => f.name), ['service', 'slot', 'date', 'contact_name', 'phone', 'status']);
});

test('M2.9 加密标记：T2 含 contact → user/biz_record 的 encrypt=true', () => {
  const n = m1.normalize(yogaAnswer);
  const dm = m2.crop(n).dataModel;
  assert.strictEqual(dm.find((t) => t.table === 'user').encrypt, true);
  assert.strictEqual(dm.find((t) => t.table === 'biz_record').encrypt, true);
  assert.strictEqual(dm.find((t) => t.table === 'sys_config').encrypt, false);
});

test('M2.10 纯官网：仅 sys_config/site_config 两表（无表单无后台无账号）', () => {
  const n = m1.normalize(siteAnswer);
  assert.deepStrictEqual(tableIds(n), ['sys_config', 'site_config']);
});

test('M2.11 site 带表单（F6=yes）：追加 form_submit 表', () => {
  const withForm = JSON.parse(JSON.stringify(siteAnswer));
  withForm.func.F6 = { label: 'yes', raw: '要表单' };
  const n = m1.normalize(withForm);
  assert.deepStrictEqual(tableIds(n), ['sys_config', 'site_config', 'form_submit']);
});

test('M2.12 F4=provide_once → 无 page_content；self_update → 有（瑜伽馆）', () => {
  const n1 = m1.normalize(siteAnswer); // provide_once
  assert.ok(!tableIds(n1).includes('page_content'));
  const n2 = m1.normalize(yogaAnswer); // self_update
  assert.ok(tableIds(n2).includes('page_content'));
});

test('M2.13 T2 无敏感 → 无 audit_log；T2 含 health → 有 audit_log（瑜伽馆）', () => {
  const n1 = m1.normalize(siteAnswer); // none
  assert.ok(!tableIds(n1).includes('audit_log'));
  const n2 = m1.normalize(yogaAnswer); // contact+health
  assert.ok(tableIds(n2).includes('audit_log'));
});

// ============ M2 部署形态与风格 ============

test('M2.14 部署形态：site=static（无表单）/ site+表单=static-lite / tool=node-sqlite+docker', () => {
  assert.strictEqual(m2.crop(m1.normalize(siteAnswer)).deploy.form, 'static');
  const withForm = JSON.parse(JSON.stringify(siteAnswer));
  withForm.func.F6 = { label: 'yes', raw: '要表单' };
  assert.strictEqual(m2.crop(m1.normalize(withForm)).deploy.form, 'static-lite');
  const yoga = m2.crop(m1.normalize(yogaAnswer)).deploy;
  assert.strictEqual(yoga.form, 'node-sqlite');
  assert.strictEqual(yoga.docker, true);
  assert.deepStrictEqual(yoga.healthChecks, ['注册/登录闭环', '业务写读闭环', '管理页权限隔离']);
});

test('M2.15 风格：theme/primaryColor/mobileFirst/accessibility 按 U5/U4/U3 推导', () => {
  const yoga = m2.crop(m1.normalize(yogaAnswer)).style;
  assert.strictEqual(yoga.theme, 'vivid');
  assert.strictEqual(yoga.primaryColor, '#B388FF');
  assert.strictEqual(yoga.mobileFirst, true);
  assert.strictEqual(yoga.accessibility, true); // U3=beginner
  const site = m2.crop(m1.normalize(siteAnswer)).style;
  assert.strictEqual(site.accessibility, false); // U3=normal
});

// ============ M3 复杂度 ============

test('M3.1 复杂度：瑜伽馆（tool+注册+敏感+员工）→ L3 / 22 分钟', () => {
  const n = m1.normalize(yogaAnswer);
  const c = m3.compute(n, m2.crop(n));
  assert.strictEqual(c.complexity, 'L3');
  assert.strictEqual(c.estMinutes, 22);
  assert.strictEqual(c.score, 5); // 3+1+0.5+0.5
});

test('M3.2 复杂度：闲置交换（tool+注册+contact）→ L3（4.5 分）', () => {
  const n = m1.normalize(swapAnswer);
  const c = m3.compute(n, m2.crop(n));
  assert.strictEqual(c.complexity, 'L3');
  assert.strictEqual(c.score, 4.5);
});

test('M3.3 复杂度：纯官网 → L1 / 5 分钟；site 带表单 → L1（2 分）', () => {
  const n1 = m1.normalize(siteAnswer);
  assert.strictEqual(m3.compute(n1, m2.crop(n1)).complexity, 'L1');
  const withForm = JSON.parse(JSON.stringify(siteAnswer));
  withForm.func.F6 = { label: 'yes', raw: '要表单' };
  const n2 = m1.normalize(withForm);
  const c2 = m3.compute(n2, m2.crop(n2));
  assert.strictEqual(c2.complexity, 'L1');
  assert.strictEqual(c2.score, 2);
});

// ============ M3 安全等级 ============

test('M3.4 安全等级：仅 contact → encrypt；含 pay/health → encrypt_audit；无敏感 → basic', () => {
  const s1 = m3.computeSecurity({ T2: { labels: ['contact'] } });
  assert.deepStrictEqual(s1, { level: 'encrypt', encryptFields: ['phone'] });
  const s2 = m3.computeSecurity({ T2: { labels: ['contact', 'health'] } });
  assert.strictEqual(s2.level, 'encrypt_audit');
  const s3 = m3.computeSecurity({ T2: { labels: ['none'] } });
  assert.deepStrictEqual(s3, { level: 'basic', encryptFields: [] });
});

test('M3.5 降级联动：瑜伽馆 T2 的 pay 已被 M1 降级移除 → 安全等级由 health 决定（encrypt_audit）', () => {
  const n = m1.normalize(yogaAnswer);
  assert.deepStrictEqual(n.tech.T2.labels, ['contact', 'health']);
  const c = m3.compute(n, m2.crop(n));
  assert.strictEqual(c.security.level, 'encrypt_audit');
  assert.deepStrictEqual(c.security.encryptFields, ['phone']);
});

// ============ M3 auth 组装 ============

test('M3.6 auth：瑜伽馆（F11=yes + U1 含 staff）→ needLogin + roles[user,admin] + adminScope=分类可见', () => {
  const n = m1.normalize(yogaAnswer);
  const a = m3.compute(n, m2.crop(n)).auth;
  assert.strictEqual(a.needLogin, true);
  assert.deepStrictEqual(a.roles, ['user', 'admin']);
  assert.strictEqual(a.adminScope, '分类可见');
});

test('M3.7 auth：闲置交换（F12=both 隐含管理侧，微调规则）→ roles[user,admin]', () => {
  const n = m1.normalize(swapAnswer);
  const a = m3.compute(n, m2.crop(n)).auth;
  assert.strictEqual(a.needLogin, true);
  assert.deepStrictEqual(a.roles, ['user', 'admin']);
});

test('M3.8 auth：纯官网 → needLogin=false + roles=[] + adminScope=null', () => {
  const n = m1.normalize(siteAnswer);
  const a = m3.compute(n, m2.crop(n)).auth;
  assert.strictEqual(a.needLogin, false);
  assert.deepStrictEqual(a.roles, []);
  assert.strictEqual(a.adminScope, null);
});

// ============ 集成：M2/M3 输出可拼成通过 M6 的完整 PRD ============

test('M6 集成：瑜伽馆 crop+calc 拼装完整 PRD → 全量校验通过（M6 六项）', () => {
  const r = prepareAnswerJson(yogaAnswer);
  assert.strictEqual(r.ok, true);
  const { crop, calc } = r;

  const prd = {
    schemaVersion: '0.1',
    project: { name: '瑜伽馆预约', type: 'tool', templateId: 'store_reserve', complexity: calc.complexity, estMinutes: calc.estMinutes },
    features: [
      { id: 'F01', label: '注册登录', desc: '顾客注册账号登录后才能预约', module: 'tool.register', priority: 1 },
      { id: 'F02', label: '在线预约', desc: '选课选时间段提交预约', module: 'tool.reserve', priority: 1 },
      { id: 'F03', label: '我的预约', desc: '顾客查看自己的预约记录', module: 'tool.reserve', priority: 2 },
      { id: 'F04', label: '取消预约', desc: '顾客自助取消', module: 'tool.cancel', priority: 2 },
      { id: 'F05', label: '预约统计', desc: '管理后台看统计', module: 'tool.stats', priority: 2 },
      { id: 'F06', label: '课程介绍', desc: '展示课程老师价格', module: 'tool.content', priority: 3 },
    ],
    pages: crop.pages,
    dataModel: crop.dataModel,
    auth: calc.auth,
    style: crop.style,
    deploy: crop.deploy,
    security: calc.security,
    tests: [
      { featureId: 'F01', case: '注册→登录→退出闭环可用', level: '功能' },
      { featureId: 'F02', case: '提交预约成功有提示，记录在我的预约可见', level: '功能' },
      { featureId: 'F03', case: '我的预约列表可见且数据正确', level: '功能' },
      { featureId: 'F04', case: '取消预约后状态更新', level: '功能' },
      { featureId: 'F05', case: '管理页统计数字与记录数一致', level: '功能' },
      { featureId: 'F06', case: '课程介绍页可访问无404', level: '功能' },
      { featureId: 'F02', case: '联系方式字段加密存储', level: '质量' },
    ],
    defaults: yogaAnswer.defaults,
    meta: { from: { answerJsonVersion: '0.1', generatedAt: '2026-09-01T00:00:00.000Z' } },
  };

  const v = m6.validate(prd);
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
});

// ============ 幂等与组合入口 ============

test('组合入口：同一 answer 跑两次输出一致（幂等，含裁剪与计算）', () => {
  const a = prepareAnswerJson(yogaAnswer);
  const b = prepareAnswerJson(yogaAnswer);
  assert.deepStrictEqual(a.crop, b.crop);
  assert.deepStrictEqual(a.calc, b.calc);
});

test('组合入口：预检失败仍拦截（缺 F3 → required）', () => {
  const bad = JSON.parse(JSON.stringify(yogaAnswer));
  delete bad.func.F3;
  const r = prepareAnswerJson(bad);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.step, 'required');
  assert.deepStrictEqual(r.missing, ['func.F3']);
});

// ============ 结果输出 ============

console.log('\n========== C2 M2+M3 验证结果 ==========');
for (const c of cases) {
  console.log(`${c.ok ? '✅ PASS' : '❌ FAIL'}  ${c.name}${c.err ? '  → ' + c.err : ''}`);
}
console.log(`\n通过 ${passed} / ${passed + failed}${failed ? '，失败 ' + failed + ' 项' : ''}`);
process.exit(failed > 0 ? 1 : 0);
