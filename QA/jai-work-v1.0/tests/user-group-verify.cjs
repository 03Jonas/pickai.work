#!/usr/bin/env node
/**
 * 回归验证：用户分组（B15）+ 敏感词分组（B12）（P2-13 · T15/T16 补用例）
 * 运行：node QA/jai-work-v1.0/tests/user-group-verify.cjs
 *
 * 背景：T15「用户分组 + 授权 + AI 辅助配置」落地时只有一次性验证脚本，无可复跑回归。
 *       本脚本补齐「分组实体」这一层（授权判定见 workflow-auth-verify.cjs）。
 *
 * 覆盖：
 *  A. 用户分组（db 层）
 *     ① 系统组就位（未分组 / 内测组 / AI 测试组，且 AI 测试组为内测组子级）
 *     ② 新建校验：名称必填 400 / 重名 409 / 上级不存在 400
 *     ③ 更新校验：不存在 404 / 系统组拒改 400 / 改名冲突 409 / 父级=自己 400 / 父级=自己后代 400（防成环）
 *     ④ 删除校验：系统组 400 / 有子组 400 / 不存在 404
 *     ⑤ 删除时组内用户自动移入「未分组」（moved 计数正确、不删用户）
 *  B. 敏感词分组（db 层）
 *     ⑥ 新建校验：空 400 / 重名 409；系统组不可改名 400 / 不可删除 400
 *     ⑦ 删除时组内词条自动移入「未分组」（moved 计数正确、不删词条）
 *     ⑧ 列表带组内词条计数 count
 *  C. HTTP 接口（临时端口起新代码实例）
 *     ⑨ GET/POST /admin/user-groups 与 /admin/word-groups 正常 + 重名 409
 *
 * 手法：同进程直调 db（快、可断言副作用）+ 临时端口（默认 3203，与常驻 3101 隔离）测接口。
 * 收尾：本次造的组 / 用户 / 词条按统一前缀删除，零残留。
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const PORT = Number(process.env.VERIFY_PORT || 3203);
const API = `http://127.0.0.1:${PORT}/api`;
const TS = Date.now().toString(36);
const PREFIX = `T-UG-${TS}`;       // 本次所有临时实体统一前缀（清理只认它）
const WORD_ID = `T-UGW-${TS}`;     // 临时词条 id 前缀
const UNGROUPED = 'ug_uncategorized';
const UNGROUPED_WORD = 'wg_uncategorized';
const ADMIN = `t_ugrp_admin_${TS}`;
const PWD = 'Passw0rd123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc = null; let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

function cleanup() {
  try { if (proc) proc.kill(); } catch { /* 已退出 */ }
  try { db.db.prepare('DELETE FROM users WHERE username LIKE ?').run(`${PREFIX}%`); } catch { /* ignore */ }
  try { db.db.prepare('DELETE FROM sensitive_words WHERE id LIKE ?').run(`${WORD_ID}%`); } catch { /* ignore */ }
  try { db.db.prepare('DELETE FROM user_groups WHERE name LIKE ?').run(`${PREFIX}%`); } catch { /* ignore */ }
  try { db.db.prepare('DELETE FROM word_groups WHERE name LIKE ?').run(`${PREFIX}%`); } catch { /* ignore */ }
  try { db.db.prepare('DELETE FROM console_accounts WHERE username = ?').run(ADMIN); } catch { /* ignore */ }
}

const gid = (r) => (r && r.group ? r.group.id : null);

(async () => {
  // ================= A. 用户分组 =================
  console.log('== A. 用户分组（B15）==');

  // ① 系统组就位（⚠️ 内测组是「同名升级为系统组、保留原 id」，故按**名称**查、不按硬编码 id）
  const sys = db.listUserGroups();
  const ids = new Set(sys.map((g) => g.id));
  check('① 系统组「未分组」存在', ids.has(UNGROUPED));
  const beta = sys.find((g) => g.name === '内测组');
  check('① 系统组「内测组」存在且 system=1', !!beta && beta.system === 1, beta && `system=${beta.system}`);
  check('① 系统组「AI 测试组」存在', ids.has('ug_ai_test'));
  const aiG = db.findUserGroupById('ug_ai_test');
  check('① AI 测试组是内测组的子级', !!aiG && !!beta && aiG.parent_id === beta.id,
    `parent=${aiG && aiG.parent_id} beta=${beta && beta.id}`);

  // ② 新建校验
  check('② 名称必填 → 400', db.saveUserGroup({ name: '  ' }).status === 400);
  check('② 重名 → 409', db.saveUserGroup({ name: '未分组' }).status === 409);
  check('② 上级不存在 → 400', db.saveUserGroup({ name: `${PREFIX}-X`, parent_id: 'ug_nope' }).status === 400);

  // 建三层树 P → C1 → C2，另加兄弟 Q
  const P = gid(db.saveUserGroup({ name: `${PREFIX}-P` }));
  const C1 = gid(db.saveUserGroup({ name: `${PREFIX}-C1`, parent_id: P }));
  const C2 = gid(db.saveUserGroup({ name: `${PREFIX}-C2`, parent_id: C1 }));
  const Q = gid(db.saveUserGroup({ name: `${PREFIX}-Q` }));
  check('② 正常新建父-子-孙三级', !!P && !!C1 && !!C2 && !!Q);
  check('② 子组 parent_id 正确落库', db.findUserGroupById(C2).parent_id === C1);

  // ③ 更新校验
  check('③ 更新不存在的组 → 404', db.updateUserGroup('ug_nope', { name: 'x' }).status === 404);
  check('③ 系统组拒改 → 400', (() => {
    const r = db.updateUserGroup(UNGROUPED, { name: 'x' });
    return r.status === 400 && /系统分组/.test(r.error || '');
  })());
  check('③ 改名与已有组冲突 → 409', db.updateUserGroup(C1, { name: `${PREFIX}-P` }).status === 409);
  check('③ 父级不能是自己 → 400', db.updateUserGroup(P, { parent_id: P }).status === 400);
  check('③ 父级不能是自己的后代（防成环）→ 400', (() => {
    const r = db.updateUserGroup(P, { parent_id: C2 });
    return r.status === 400 && /子分组/.test(r.error || '');
  })());
  check('③ 合法改父 → 200 且生效', (() => {
    const ok = db.updateUserGroup(C2, { parent_id: P });
    return ok.ok && db.findUserGroupById(C2).parent_id === P;
  })());

  // ④ 删除校验
  check('④ 删除系统组 → 400', db.deleteUserGroup(UNGROUPED).status === 400);
  check('④ 有子分组时拒删 → 400', (() => {
    const r = db.deleteUserGroup(P); // P 下有 C2
    return r.status === 400 && /子分组/.test(r.error || '');
  })());
  check('④ 删除不存在的组 → 404', db.deleteUserGroup('ug_nope').status === 404);

  // ⑤ 删除时组内用户移入「未分组」
  const u1 = `u_ugrp1_${TS}`; const u2 = `u_ugrp2_${TS}`;
  for (const [id, name] of [[u1, `${PREFIX}-u1`], [u2, `${PREFIX}-u2`]]) {
    db.saveUser({
      id, username: name, email: `${name}@test.local`, password_hash: auth.hashPassword(PWD),
      role: 'user', status: 'active', created_at: new Date().toISOString(), group_id: Q,
    });
  }
  const del = db.deleteUserGroup(Q);
  check('⑤ 删除组：moved 计数 = 组内用户数', del.ok && del.moved === 2, `moved=${del && del.moved}`);
  check('⑤ 组已被删除', db.findUserGroupById(Q) === null);
  check('⑤ 组内用户自动移入「未分组」（用户未被删）', (() => {
    const a = db.findUserByUsername(`${PREFIX}-u1`); const b = db.findUserByUsername(`${PREFIX}-u2`);
    return !!a && !!b && a.group_id === UNGROUPED && b.group_id === UNGROUPED;
  })());

  // ================= B. 敏感词分组 =================
  console.log('== B. 敏感词分组（B12）==');
  check('⑥ 名称必填 → 400', db.saveWordGroup('').status === 400);
  check('⑥ 重名 → 409', db.saveWordGroup('未分组').status === 409);
  const WG = gid(db.saveWordGroup(`${PREFIX}-W`));
  check('⑥ 正常新建 → 落库', !!WG && !!db.findWordGroupById(WG));
  check('⑥ 系统组不可改名 → 400', db.updateWordGroup(UNGROUPED_WORD, { name: 'x' }).status === 400);
  check('⑥ 系统组不可删除 → 400', db.deleteWordGroup(UNGROUPED_WORD).status === 400);

  // ⑦ 删除时组内词条移入「未分组」
  db.saveWord({ id: `${WORD_ID}-1`, level: 'warn', word: `测试词-${TS}`, group_id: WG });
  const wdel = db.deleteWordGroup(WG);
  check('⑦ 删除组：moved 计数 = 组内词条数', wdel.ok && wdel.moved === 1, `moved=${wdel && wdel.moved}`);
  check('⑦ 词条自动移入「未分组」（词条未被删）', (() => {
    const w = db.findWordById(`${WORD_ID}-1`);
    return !!w && w.group_id === UNGROUPED_WORD;
  })());

  // ⑧ 列表带 count
  const wgroups = db.listWordGroups();
  check('⑧ listWordGroups 含 count 字段', wgroups.length > 0 && typeof wgroups[0].count === 'number');
  check('⑧ 系统组「未分组」置顶（system DESC）', wgroups[0].id === UNGROUPED_WORD, wgroups[0] && wgroups[0].id);

  // ================= C. HTTP 接口 =================
  console.log('== C. HTTP 接口 ==');
  db.saveConsoleAccount({
    id: `c_ugrp_${TS}`, username: ADMIN, nickname: ADMIN, email: `${ADMIN}@test.local`,
    password_hash: auth.hashPassword(PWD), status: 'active', created_at: new Date().toISOString(),
  });
  proc = spawn(process.execPath, [path.join(ROOT, 'server/index.cjs')], {
    env: { ...process.env, JAI_SERVER_PORT: String(PORT), JAI_CAPTCHA_DEV: '1', JAI_ARTIFACT_TTL_HOURS: '100000' },
    stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${API}/meta`); if (r.ok) { up = true; break; } } catch { /* 未就绪 */ }
    await sleep(300);
  }
  check('⑨ 临时服务已就绪', up);

  const adminUser = db.listConsoleAccounts().find((x) => x.username === ADMIN);
  if (up && adminUser) {
    const token = auth.createToken(adminUser);
    const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const post = async (p, body) => {
      const res = await fetch(`${API}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body || {}) });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const get = async (p) => {
      const res = await fetch(`${API}${p}`, { headers: H });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };

    const g1 = await get('/admin/user-groups');
    check('⑨ GET /admin/user-groups → 200 且含系统组', g1.status === 200
      && Array.isArray(g1.data.groups) && g1.data.groups.some((x) => x.id === UNGROUPED));

    const c1 = await post('/admin/user-groups', { name: `${PREFIX}-H` });
    check('⑨ POST 新建用户分组 → 200', c1.status === 200 && !!c1.data.group, `${c1.status}`);
    const c1dup = await post('/admin/user-groups', { name: `${PREFIX}-H` });
    check('⑨ POST 重名用户分组 → 409', c1dup.status === 409, `${c1dup.status}`);

    const w1 = await post('/admin/word-groups', { name: `${PREFIX}-HW` });
    check('⑨ POST 新建词库分组 → 200', w1.status === 200 && !!w1.data.group, `${w1.status}`);
    const g2 = await get('/admin/word-groups');
    check('⑨ GET /admin/word-groups → 200 且带 count', g2.status === 200
      && Array.isArray(g2.data.groups) && typeof (g2.data.groups[0] || {}).count === 'number');
  } else {
    check('⑨ 临时服务/账号可用', false, up ? '取不到测试管理员账号' : '服务未就绪');
  }

  cleanup();
  console.log(`\n用户分组 / 词库分组验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); cleanup(); process.exit(1); });
