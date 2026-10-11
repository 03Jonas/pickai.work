#!/usr/bin/env node
/**
 * 回归验证：工作流按分组授权（P2-13 · T15 补用例）
 * 运行：node QA/jai-work-v1.0/tests/workflow-auth-verify.cjs
 *
 * 背景：T15 引入「工作流按分组授权」，可见性口径有两条穿透规则，易被后续改动破坏：
 *   · 授权向下穿透（勾父组 = 其全部子组成员可见）→ expandGroupsWithDescendants
 *   · 可见向上穿透（成员所在组 + 全部祖先组都算命中）→ userGroupChain
 *   此前只有一次性脚本，无可复跑回归。本脚本把它们与 workflowVisible 全分支固化为断言。
 *
 * 覆盖：
 *  A. 授权向下穿透 expandGroupsWithDescendants（父→含全部后代 / 子→含自身后代 / 空 / 未知 id）
 *  B. 可见向上穿透 userGroupChain（子→含全部祖先 / 顶组→仅自身 / null→空）
 *  C. workflowVisible 全分支：非 active 一律不可见；public 未登录可见；role 存量归一化；group 需登录+命中或向下穿透；admin 看全部；陌生组 false；user 命中/未命中
 *  D. audience 归一化（build.normalizeWorkflowConfig）：role→public、groupIds/userIds 清洗、非法 scope 不动
 *
 * 手法：同进程直调 db / admin / build（纯逻辑断言，无网络、无模型、无需端口）。
 * 收尾：本次造的临时用户分组按统一前缀删除，零残留。
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const admin = require(path.join(ROOT, 'server/admin-api.cjs'));
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));

const TS = Date.now().toString(36);
const PREFIX = `T-WFA-${TS}`;

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

function cleanup() {
  try { db.db.prepare('DELETE FROM user_groups WHERE name LIKE ?').run(`${PREFIX}%`); } catch { /* ignore */ }
}

const gid = (r) => (r && r.group ? r.group.id : null);
const same = (a, b) => a.size === b.length && b.every((x) => a.has(x));

// 构造三层树 P → C1 → C2，另加兄弟 Q
const P = gid(db.saveUserGroup({ name: `${PREFIX}-P` }));
const C1 = gid(db.saveUserGroup({ name: `${PREFIX}-C1`, parent_id: P }));
const C2 = gid(db.saveUserGroup({ name: `${PREFIX}-C2`, parent_id: C1 }));
const Q = gid(db.saveUserGroup({ name: `${PREFIX}-Q` }));

const uIn = (group) => ({ id: `u_${TS}`, role: 'user', group_id: group });
const cfg = (audience, status = 'active') => ({ status, audience });

(async () => {
  check('前置：测试分组树建好', !!P && !!C1 && !!C2 && !!Q);
  if (!P || !C1 || !C2 || !Q) { cleanup(); console.log(`\n工作流授权验证：${pass} 通过 / ${fail} 失败`); process.exit(1); }

  // ================= A. 授权向下穿透 =================
  console.log('== A. 授权向下穿透（expandGroupsWithDescendants）==');
  check('A1 勾父组 → 含全部后代', same(db.expandGroupsWithDescendants([P]), [P, C1, C2]));
  check('A2 勾中间组 → 含自身与后代', same(db.expandGroupsWithDescendants([C1]), [C1, C2]));
  check('A3 勾叶子组 → 仅自身', same(db.expandGroupsWithDescendants([C2]), [C2]));
  check('A4 空输入 → 空集合', db.expandGroupsWithDescendants([]).size === 0);
  check('A5 未知 id → 原样保留（无后代可扩散）', same(db.expandGroupsWithDescendants(['g_nope']), ['g_nope']));

  // ================= B. 可见向上穿透 =================
  console.log('== B. 可见向上穿透（userGroupChain）==');
  check('B1 子组 → 含全部祖先链', same(db.userGroupChain(C2), [C2, C1, P]));
  check('B2 顶层组 → 仅自身', same(db.userGroupChain(P), [P]));
  check('B3 兄弟组 → 不含无关组', same(db.userGroupChain(Q), [Q]));
  check('B4 null → 空集合', db.userGroupChain(null).size === 0);

  // ================= C. workflowVisible 全分支 =================
  console.log('== C. workflowVisible 全分支 ==');
  check('C1 draft 不可见（未登录也 false）', admin.workflowVisible(cfg({ scope: 'public' }, 'draft'), null) === false);
  check('C2 disabled 不可见', admin.workflowVisible(cfg({ scope: 'public' }, 'disabled'), null) === false);
  check('C3 public + 未登录 → 可见', admin.workflowVisible(cfg({ scope: 'public' }), null) === true);
  check('C4 role（存量废弃）→ 视同公开', admin.workflowVisible(cfg({ scope: 'role' }), null) === true);
  check('C5 无 audience 字段 → 默认公开', admin.workflowVisible({ status: 'active' }, null) === true);

  const gCfg = cfg({ scope: 'group', groupIds: [P] });
  check('C6 group + 未登录 → 不可见（需身份）', admin.workflowVisible(gCfg, null) === false);
  check('C7 group + admin → 可见（管理员看全部）', admin.workflowVisible(gCfg, { role: 'admin', id: `a_${TS}` }) === true);
  check('C8 group + 用户在授权组本身 → 可见', admin.workflowVisible(gCfg, uIn(P)) === true);
  check('C9 group + 用户在授权组的后代（向下穿透）→ 可见', admin.workflowVisible(gCfg, uIn(C2)) === true);
  check('C10 group + 用户在陌生组 → 不可见', admin.workflowVisible(gCfg, uIn(Q)) === false);
  check('C11 group + 用户在其祖先组（授权不向上）→ 不可见', (() => {
    // 授权 = C1，用户在 C1 的父 P：P 不属于 C1 的后代 → 不命中
    const c = cfg({ scope: 'group', groupIds: [C1] });
    return admin.workflowVisible(c, uIn(P)) === false;
  })());
  check('C12 group + groupIds 为空 → 非管理员不可见', admin.workflowVisible(cfg({ scope: 'group', groupIds: [] }), uIn(P)) === false);

  const uCfg = cfg({ scope: 'user', userIds: [`u_hit_${TS}`] });
  check('C13 user + 命中 userIds → 可见', admin.workflowVisible(uCfg, { id: `u_hit_${TS}`, role: 'user', group_id: Q }) === true);
  check('C14 user + 未命中 → 不可见', admin.workflowVisible(uCfg, { id: `u_miss_${TS}`, role: 'user', group_id: Q }) === false);
  check('C15 user + 未登录 → 不可见', admin.workflowVisible(uCfg, null) === false);

  // ================= D. audience 归一化 =================
  console.log('== D. audience 归一化（normalizeWorkflowConfig）==');
  const nRole = build.normalizeWorkflowConfig('site', { audience: { scope: 'role', groupIds: [P] } });
  check('D1 scope=role → 归一化为 public', nRole.audience.scope === 'public', nRole.audience.scope);

  const nGroup = build.normalizeWorkflowConfig('site', { audience: { scope: 'group', groupIds: [P, '', '  ', C1, null] } });
  check('D2 groupIds 清洗空值/空白 → 去空', JSON.stringify(nGroup.audience.groupIds) === JSON.stringify([P, C1]),
    JSON.stringify(nGroup.audience.groupIds));

  const nUser = build.normalizeWorkflowConfig('site', { audience: { scope: 'user', userIds: [`u_${TS}`, '', null] } });
  check('D3 userIds 按字符串归一化（不因非整数被清空）', JSON.stringify(nUser.audience.userIds) === JSON.stringify([`u_${TS}`]),
    JSON.stringify(nUser.audience.userIds));

  const nBad = build.normalizeWorkflowConfig('site', { audience: { scope: 'weird', groupIds: [P] } });
  check('D4 非法 scope → 不动（保持默认 public）', nBad.audience.scope === 'public', nBad.audience.scope);

  const nNone = build.normalizeWorkflowConfig('site', {});
  check('D5 不传 audience → 默认 public 且 groupIds/userIds 为空数组',
    nNone.audience.scope === 'public' && Array.isArray(nNone.audience.groupIds) && Array.isArray(nNone.audience.userIds));

  cleanup();
  console.log(`\n工作流按分组授权验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
