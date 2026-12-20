#!/usr/bin/env node
/**
 * 套餐管理 · 端到端回归（可复跑）
 *
 * 覆盖（2026-10-14 用户定稿口径：菜单整体开关 + 单功能按钮 + 四类配额）：
 *   套餐 CRUD 与校验 → 改绑实例 → 重启取回下发 → 实例侧**菜单级**拦截 → **单功能**拦截
 *   → 四类配额拦截 → 未挂套餐（独立部署）放行 → 恢复内置「标准版」
 *
 * ⭐ 关键做法：脚本通过 `JAI_DATA_DIR` 指向**实例自己的数据目录**，直接复用 v1.0 的
 *    db.cjs / auth.cjs / perms.cjs —— 读同一库、同一 .secret，因此可用自签 token
 *    真实调用实例接口（绕过图形验证码），验证的是**真链路**而不是模拟。
 *
 * 用法：node QA/terminal/tests/package-verify.cjs [instanceId] [agentPort]
 *      默认 inst-0001 / 4301
 *
 * ⚠️ 会重启目标实例两次（改绑套餐后需重新取回配置），跑完自动恢复到「标准版」。
 */
const path = require('node:path');

// 终端管理员口令只从环境变量取（仓库内不再保留任何默认口令字面量）
const ADMIN_PASS = process.env.JAI_TERM_ADMIN_PASS;
if (!ADMIN_PASS) throw new Error('需设置 JAI_TERM_ADMIN_PASS（终端 admin 口令）后运行本测试');

const ROOT = path.resolve(__dirname, '../../..');
const TERM_DIR = path.join(ROOT, 'term-server');
const V1_DIR = path.join(ROOT);
const INSTANCE_ID = process.argv[2] || process.env.JAI_TEST_INSTANCE || 'inst-0001';
const AGENT_PORT = process.argv[3] || '4301';
const DATA_DIR = path.join(TERM_DIR, 'instances', INSTANCE_ID, 'data');

// ① 先把数据目录指向实例 → 之后 require 的 v1.0 模块都作用于实例库
process.env.JAI_DATA_DIR = DATA_DIR;
const idb = require(path.join(V1_DIR, 'server/db.cjs'));
const iauth = require(path.join(V1_DIR, 'server/auth.cjs'));
const perms = require(path.join(V1_DIR, 'server/perms.cjs'));

const TERM = 'http://localhost:3200/api/term';
const AGENT = `http://localhost:${AGENT_PORT}`;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failed += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let termToken = null;
async function termReq(method, p, body) {
  const r = await fetch(TERM + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(termToken ? { Authorization: 'Bearer ' + termToken } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

/** 实例 API（带自签 admin token） */
async function agentReq(method, p, body) {
  const admin = idb.listConsoleAccounts()[0];
  const token = iauth.createToken(admin);
  const r = await fetch(AGENT + p, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

/** 等实例端口就绪（重启后） */
async function waitAgent(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${AGENT}/api/license/status`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return true;
    } catch { /* 未就绪 */ }
    await sleep(1500);
  }
  return false;
}

async function restartInstance() {
  await termReq('POST', `/instances/${INSTANCE_ID}/lifecycle`, { action: 'restart' });
  return waitAgent();
}

(async () => {
  console.log(`【准备】目标实例 ${INSTANCE_ID}（agent :${AGENT_PORT}）`);
  const lg = await termReq('POST', '/auth/login', { username: 'admin', password: ADMIN_PASS });
  termToken = lg.body.token;
  if (!termToken) { console.log('  ✗ 终端登录失败：' + JSON.stringify(lg.body)); process.exit(1); }
  ok(true, '终端已登录');

  const USER_COUNT = idb.listEndUsers().length;
  const WF_COUNT = idb.listWorkflows().length;
  const ACC_COUNT = idb.listConsoleAccounts().length;
  const INV_COUNT = idb.listInvites().length;
  console.log(`     实例现状：用户 ${USER_COUNT} / 邀请码 ${INV_COUNT} / 工作流 ${WF_COUNT} / 中台账号 ${ACC_COUNT}`);

  const std = (await termReq('GET', '/packages')).body.packages.find((p) => p.isBuiltin);
  ok(!!std, '内置套餐存在：' + (std && std.name));

  // ---------------------------------------------------------------- ① 校验
  console.log('\n【① 套餐创建与校验】');
  const badName = await termReq('POST', '/packages', { name: '', menus: [] });
  ok(badName.status === 400, '空名称 → 400（' + badName.body.error + '）');
  const badMenu = await termReq('POST', '/packages', { name: 'QA-空菜单', menus: [] });
  ok(badMenu.status === 400 && /至少勾选一个菜单/.test(badMenu.body.error), '无菜单 → 400');
  const badQuota = await termReq('POST', '/packages', {
    name: 'QA-非法配额', menus: [{ key: 'stats' }], maxUsers: -5,
  });
  ok(badQuota.status === 400 && /整数/.test(badQuota.body.error), '负配额 → 400（' + badQuota.body.error + '）');

  // 受限套餐：部分菜单；只给 workflows 开 optimize（accounts 不给单功能，便于验证 FEATURE_FORBIDDEN）
  // 配额：用户/邀请码不限（避免真建数据），工作流/中台账号 = 现状（任何新增必超限）
  const created = await termReq('POST', '/packages', {
    name: 'QA-受限版',
    description: '自动化回归用，跑完删除',
    menus: [
      { key: 'stats' },
      { key: 'tasks' },
      { key: 'workflows', features: ['optimize', 'not-a-real-feature'] }, // 非法 feature 应被丢弃
      { key: 'accounts', features: [] },
    ],
    maxUsers: 0,
    maxInvites: 0,
    maxWorkflows: WF_COUNT,
    maxConsoleAccounts: ACC_COUNT,
  });
  const PID = created.body.package && created.body.package.id;
  ok(created.status === 200 && !!PID, '受限套餐已创建：' + PID);
  const menusGot = (created.body.package.menus || []).map((m) => m.key);
  ok(menusGot.join(',') === 'stats,tasks,workflows,accounts', '菜单按目录顺序规范化：' + menusGot.join(','));
  const wfFeat = (created.body.package.menus.find((m) => m.key === 'workflows') || {}).features || [];
  ok(wfFeat.join(',') === 'optimize', '非法单功能被丢弃，workflows 只留 optimize：' + wfFeat.join(','));

  // 默认值口径（用户口径：工作流默认 100，其余不限）
  const dftPkg = await termReq('POST', '/packages', { name: 'QA-默认值', menus: [{ key: 'stats' }] });
  const d = dftPkg.body.package;
  ok(d.maxWorkflows === 100 && d.maxUsers === 0 && d.maxInvites === 0 && d.maxConsoleAccounts === 0,
    `未传配额 → 出厂默认（工作流 ${d.maxWorkflows}，用户/邀请码/中台账号 ${d.maxUsers}/${d.maxInvites}/${d.maxConsoleAccounts}）`);
  await termReq('DELETE', '/packages/' + d.id);

  // ---------------------------------------------------------------- ② 改绑 + 下发
  console.log('\n【② 改绑套餐 → 下发到实例】');
  const bind = await termReq('POST', `/instances/${INSTANCE_ID}`, { packageId: PID });
  ok(bind.status === 200 && bind.body.instance.package_id === PID, '实例已改绑：' + PID);

  ok(await restartInstance(), '实例已重启并回到在线（Agent 注册时立即取回配置）');
  await sleep(2500);

  const kvMenus = JSON.parse(idb.kvGet('terminal:menu_keys') || '[]');
  const kvFeat = JSON.parse(idb.kvGet('terminal:menu_features') || '{}');
  const kvQuotas = JSON.parse(idb.kvGet('terminal:quotas') || '{}');
  ok(kvMenus.join(',') === 'stats,tasks,workflows,accounts', '实例落到 menu_keys：' + kvMenus.join(','));
  ok(kvFeat.workflows && kvFeat.workflows.join(',') === 'optimize', '实例落到 menu_features：' + JSON.stringify(kvFeat));
  ok(kvQuotas.maxWorkflows === WF_COUNT && kvQuotas.maxConsoleAccounts === ACC_COUNT,
    '实例落到 quotas（四类）：' + JSON.stringify(kvQuotas));
  ok(kvQuotas.maxUsers === 0 && kvQuotas.maxInvites === 0, '用户 / 邀请码配额 = 0（不限）');

  // ---------------------------------------------------------------- ③ 菜单级拦截
  console.log('\n【③ 菜单级（未开通的菜单，接口一律 403）】');
  const noSkills = await agentReq('POST', '/api/admin/skills', { name: 'x', content: 'y' });
  ok(noSkills.status === 403 && noSkills.body.code === 'MENU_FORBIDDEN',
    'Skill 仓库未开通 → 403 ' + noSkills.body.code);
  const noMail = await agentReq('POST', '/api/admin/mail', {});
  ok(noMail.status === 403 && noMail.body.code === 'MENU_FORBIDDEN', '邮件服务未开通 → 403 MENU_FORBIDDEN');
  const noKnowledge = await agentReq('POST', '/api/admin/knowledge', {});
  ok(noKnowledge.status === 403 && noKnowledge.body.code === 'MENU_FORBIDDEN', '知识库未开通 → 403 MENU_FORBIDDEN');
  const taskDelete = await agentReq('DELETE', '/api/admin/tasks/qa-none', {});
  ok(taskDelete.status !== 403, 'tasks 已开通 → 不被菜单拦（对照组；' + taskDelete.status + '）');

  // ---------------------------------------------------------------- ④ 单功能按钮
  console.log('\n【④ 单功能按钮（只有 3 个）】');
  const optOk = await agentReq('POST', '/api/admin/workflows/optimize', {});
  ok(!(optOk.status === 403 && optOk.body.code === 'FEATURE_FORBIDDEN'),
    '「AI 优化工作流」已开 → 不被拦（对照组；' + optOk.status + '）');
  const menuSet = await agentReq('POST', '/api/admin/menus', { items: [] });
  ok(menuSet.status === 403 && menuSet.body.code === 'FEATURE_FORBIDDEN',
    '「调整中台菜单」未开 → 403 ' + menuSet.body.code);
  const tkSet = await agentReq('POST', '/api/admin/tickets/settings', {});
  ok(tkSet.status === 403 && tkSet.body.code === 'FEATURE_FORBIDDEN',
    '「工单设置」未开 → 403 ' + tkSet.body.code);
  ok(perms.featureEnabled('workflows', 'optimize') === true, 'perms.featureEnabled(workflows, optimize) = true');
  ok(perms.featureEnabled('accounts', 'menu') === false, 'perms.featureEnabled(accounts, menu) = false');
  ok(perms.featureEnabled('mail', 'optimize') === false, '菜单未开通时单功能一律 false（mail/optimize）');

  // ---------------------------------------------------------------- ⑤ 四类配额
  console.log('\n【⑤ 四类配额（只拦新增，不追溯存量）】');
  const qWf = await agentReq('POST', '/api/admin/workflows', { type: 'chat', id: '' });
  ok(qWf.status === 403 && qWf.body.code === 'QUOTA_EXCEEDED',
    `工作流已达上限 ${WF_COUNT} → 403 ${qWf.body.code}`);
  const qAcc = await agentReq('POST', '/api/admin/console-accounts', { username: 'qa_acc', password: 'QaPass123' });
  ok(qAcc.status === 403 && qAcc.body.code === 'QUOTA_EXCEEDED',
    `中台账号已达上限 ${ACC_COUNT} → 403 ${qAcc.body.code}`);
  ok(/最多/.test(perms.checkQuota('consoleAccounts').error || ''), '配额错误文案：' + perms.checkQuota('consoleAccounts').error);
  ok(perms.limitOf('workflows') === WF_COUNT && perms.usageOf('workflows') === WF_COUNT,
    'limit / usage 可读（' + perms.limitOf('workflows') + ' / ' + perms.usageOf('workflows') + '）');
  ok(perms.limitOf('invites') === 0 && perms.checkQuota('invites').ok === true, '邀请码上限 0 = 不限 → 放行');
  ok(Object.keys(perms.QUOTA_KINDS).join(',') === 'users,invites,workflows,consoleAccounts',
    '配额恰为 4 类：' + Object.keys(perms.QUOTA_KINDS).join(','));

  // ---------------------------------------------------------------- ⑥ 恢复标准版
  console.log('\n【⑥ 恢复「标准版」→ 限制解除】');
  await termReq('POST', `/instances/${INSTANCE_ID}`, { packageId: std.id });
  ok(await restartInstance(), '实例已重启并回到在线');
  await sleep(2500);
  const backMenus = JSON.parse(idb.kvGet('terminal:menu_keys') || '[]');
  ok(backMenus.length > 4, '菜单已恢复为套餐全量（' + backMenus.length + ' 个）');
  const skillsBack = await agentReq('POST', '/api/admin/skills', {});
  ok(!(skillsBack.status === 403 && skillsBack.body.code === 'MENU_FORBIDDEN'),
    'Skill 仓库不再被菜单拦（对照组；' + skillsBack.status + '）');
  const menuBack = await agentReq('POST', '/api/admin/menus', { items: [] });
  ok(!(menuBack.status === 403 && menuBack.body.code === 'FEATURE_FORBIDDEN'),
    '「调整中台菜单」恢复可用（对照组；' + menuBack.status + '）');
  ok(perms.limitOf('workflows') === 100, '工作流配额恢复为 100（内置标准版默认值）');

  // ---------------------------------------------------------------- ⑦ 未挂套餐
  console.log('\n【⑦ 未挂套餐 = 一律放行（独立部署零影响）】');
  const bak = {
    menus: idb.kvGet('terminal:menu_keys'), feat: idb.kvGet('terminal:menu_features'),
    quotas: idb.kvGet('terminal:quotas'), pkg: idb.kvGet('terminal:package_id'),
  };
  try {
    idb.kvDel('terminal:menu_keys'); idb.kvDel('terminal:menu_features');
    idb.kvDel('terminal:quotas'); idb.kvDel('terminal:package_id');
    ok(perms.managed() === false, 'managed() = false');
    ok(perms.menuEnabled('skills') === true, '未挂套餐 → 任意菜单放行');
    ok(perms.featureEnabled('accounts', 'menu') === true, '未挂套餐 → 任意单功能放行');
    ok(perms.checkQuota('workflows').ok === true, '未挂套餐 → 配额不限');
    const mockRes = { code: 0, writeHead(c) { this.code = c; }, end(s) { this.body = s; } };
    ok(perms.guardWrite({ method: 'POST', url: '/api/admin/skills' }, mockRes, '/admin/skills') === true,
      'guardWrite 未挂套餐 → 直接放行（不写响应）');
  } finally {
    if (bak.menus) idb.kvSet('terminal:menu_keys', bak.menus);
    if (bak.feat) idb.kvSet('terminal:menu_features', bak.feat);
    if (bak.quotas) idb.kvSet('terminal:quotas', bak.quotas);
    if (bak.pkg) idb.kvSet('terminal:package_id', bak.pkg);
    ok(perms.managed() === true, '已恢复实例 kv');
  }

  // ---------------------------------------------------------------- ⑧ 清理
  console.log('\n【⑧ 清理测试数据】');
  ok((await termReq('DELETE', '/packages/' + PID)).status === 200, '测试套餐已删除');
  const left = (await termReq('GET', '/packages')).body.packages;
  ok(left.length === 1 && left[0].isBuiltin, '仅剩内置套餐：' + left.map((p) => p.name).join(','));
  ok(idb.listEndUsers().length === USER_COUNT, `用户数未被污染（${idb.listEndUsers().length}）`);
  ok(idb.listInvites().length === INV_COUNT, `邀请码数未被污染（${idb.listInvites().length}）`);
  ok(idb.listWorkflows().length === WF_COUNT, `工作流数未被污染（${idb.listWorkflows().length}）`);
  ok(idb.listConsoleAccounts().length === ACC_COUNT, `中台账号数未被污染（${idb.listConsoleAccounts().length}）`);

  console.log('');
  console.log(failed ? `❌ 失败 ${failed} 项` : '✅ 套餐模块端到端全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(1);
});
